import { describe, expect, it } from 'vitest'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tool-registry-native'
import { failoverHarness, MockAdapter, textResponse, failure, prompt, endings } from './helpers/failover-harness.ts'

describe('failed-turn provider recovery', () => {
  it('ends A honestly and prepares a new B turn without duplicating human input', async () => {
    const h = await failoverHarness()
    const a = new MockAdapter([failure()]); const b = new MockAdapter([textResponse('Recovered on B')])
    h.host.llm.registerAdapter(['primary'], a); h.host.llm.registerAdapter(['fallback'], b)
    h.host.systemPrompt.section({ name: 'model-rules', order: 10, text: c => `RULES-FOR-${c.modelSelection?.provider}` })
    const providerTools = new NativeToolRegistry()
    for (const provider of ['primary', 'fallback']) providerTools.register(defineContentToolFixture({ name: `${provider}_only`, description: provider, parameters: {}, execute: async () => [{ type: 'text', text: 'unused' }] }))
    const agent = await h.create()
    const included = h.host.tools.include({
      get: (name, scope) => scope === agent && name !== `${agent.model.current()?.provider}_only` ? undefined : providerTools.get(name, scope),
      getAll: scope => scope === agent ? providerTools.getAll(scope).filter(tool => tool.name === `${agent.model.current()?.provider}_only`) : providerTools.getAll(scope),
    })
    try {
      await prompt(agent)
      expect(endings(agent)).toEqual(['error', 'completed'])
      expect(a.requests[0]!.tools?.map(tool => tool.name)).toEqual(['primary_only'])
      expect(b.requests).toHaveLength(1)
      expect(b.requests[0]!.tools?.map(tool => tool.name)).toEqual(['fallback_only'])
      expect(JSON.stringify(b.requests[0]!.messages)).toContain('RULES-FOR-fallback')
      const events = agent.session.snapshotEvents()
      expect(events.filter(e => e.type === 'user/message' && e.data.source.kind === 'user')).toHaveLength(1)
      expect(events.flatMap(e => e.type === 'user/message' && e.data.source.kind === 'retry' ? [e.data.content] : [])).toEqual([[]])
      expect(events.filter(e => e.type === 'assistant/message').at(-1)?.data.message.source.provider).toBe('fallback')
    } finally { included(); await h.dispose() }
  })
  it('recovers account-quota failures rather than waiting for manual empty-prompt eligibility', async () => {
    const h = await failoverHarness()
    h.host.llm.registerAdapter(['primary'], new MockAdapter([failure('ACCOUNT_QUOTA')]))
    const b = new MockAdapter([textResponse('Credit available on B')]); h.host.llm.registerAdapter(['fallback'], b)
    const agent = await h.create()
    try { await prompt(agent); expect(endings(agent)).toEqual(['error', 'completed']); expect(b.requests).toHaveLength(1) }
    finally { await h.dispose() }
  })
})

import type { ModelSelection } from '@deepseek-ai/dsh-agent'
import { createUserMessage, LlmError, resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import * as NativeRetry from '@deepseek-ai/dsh-llm-retry'
import { primary, toolCallResponse } from './helpers/failover-harness.ts'

class ValidationGate extends MockAdapter {
  entered = Promise.withResolvers<void>()
  release = Promise.withResolvers<void>()
  override async resolveModel(provider: string, model: string, signal?: AbortSignal) {
    this.entered.resolve()
    await Promise.race([this.release.promise, new Promise<never>((_resolve, reject) => {
      if (signal?.aborted) reject(signal.reason)
      else signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
    })])
    return super.resolveModel(provider, model)
  }
}

describe('recovery ownership and bounds', () => {
  it('restores the primary after success and starts a fresh bounded chain for new human work', async () => {
    const h = await failoverHarness(); const a = new MockAdapter([failure(), failure()]); const b = new MockAdapter([textResponse('B1'), textResponse('B2')])
    h.host.llm.registerAdapter(['primary'], a); h.host.llm.registerAdapter(['fallback'], b); const agent = await h.create()
    try { await prompt(agent); expect(agent.model.current()).toEqual(primary); await prompt(agent, 'another task'); expect(endings(agent)).toEqual(['error','completed','error','completed']); expect([a.requests.length,b.requests.length]).toEqual([2,2]) } finally { await h.dispose() }
  })
  it('keeps the fallback for its tool continuation steps', async () => {
    const h = await failoverHarness(); h.host.llm.registerAdapter(['primary'], new MockAdapter([failure()])); const b = new MockAdapter([toolCallResponse('work-1','read_work',{}),textResponse('B finished')]); h.host.llm.registerAdapter(['fallback'], b)
    h.host.tools.register(defineContentToolFixture({name:'read_work',description:'read',parameters:{},execute:async()=>[{type:'text',text:'read result'}]})); const agent = await h.create()
    try { await prompt(agent); expect(endings(agent)).toEqual(['error','completed']); expect(b.requests).toHaveLength(2); expect(b.requests.every(r=>r.provider==='fallback')).toBe(true); expect(agent.model.current()).toEqual(primary) } finally { await h.dispose() }
  })
  it('walks two fallbacks once, then stops and restores the primary', async () => {
    const h = await failoverHarness({fallback1:'fallback/one',fallback2:'third/two'}); const a=new MockAdapter([failure()]),b=new MockAdapter([failure()]),c=new MockAdapter([failure()]); h.host.llm.registerAdapter(['primary'],a);h.host.llm.registerAdapter(['fallback'],b);h.host.llm.registerAdapter(['third'],c);const agent=await h.create()
    try {await prompt(agent);expect(endings(agent)).toEqual(['error','error','error']);expect([a.requests.length,b.requests.length,c.requests.length]).toEqual([1,1,1]);expect((agent.inbox.nextTurn.length + agent.inbox.nextStep.length > 0)).toBe(false);expect(agent.model.current()).toEqual(primary)}finally{await h.dispose()}
  })
  it('skips an unavailable fallback instead of losing the second slot', async () => {
    const h=await failoverHarness({fallback1:'missing/one',fallback2:'third/two'});h.host.llm.registerAdapter(['primary'],new MockAdapter([failure()]));const c=new MockAdapter([textResponse('C')]);h.host.llm.registerAdapter(['third'],c);const agent=await h.create()
    try{await prompt(agent);expect(endings(agent)).toEqual(['error','completed']);expect(c.requests).toHaveLength(1)}finally{await h.dispose()}
  })
  it('does not override a newer manual choice while validating fallback',async()=>{
    const h=await failoverHarness();h.host.llm.registerAdapter(['primary'],new MockAdapter([failure()]));const b=new ValidationGate([textResponse('B')]);h.host.llm.registerAdapter(['fallback'],b);const agent=await h.create()
    try{agent.followup(createUserMessage({content:[{type:'text',text:'task'}],source:{kind:'user'}}));await b.entered.promise;agent.model.select({provider:'manual',model:'chosen'});await agent.whenIdle();expect(agent.model.current()).toEqual({provider:'manual',model:'chosen'});expect(b.requests).toHaveLength(0)}finally{b.release.resolve();await h.dispose()}
  })
  it('yields recovery to human work queued during validation',async()=>{
    const h=await failoverHarness();const a=new MockAdapter([failure(),textResponse('human followup')]);const b=new ValidationGate([textResponse('B')]);h.host.llm.registerAdapter(['primary'],a);h.host.llm.registerAdapter(['fallback'],b);const agent=await h.create()
    try{agent.followup(createUserMessage({content:[{type:'text',text:'first'}],source:{kind:'user'}}));await b.entered.promise;agent.followup(createUserMessage({content:[{type:'text',text:'new human work'}],source:{kind:'user'}}));b.release.resolve();await agent.whenIdle();expect(b.requests).toHaveLength(0);expect(a.requests).toHaveLength(2);expect(endings(agent)).toEqual(['error','completed'])}finally{b.release.resolve();await h.dispose()}
  })
  it('plugin unload aborts a pending validation without starting B',async()=>{
    const h=await failoverHarness();h.host.llm.registerAdapter(['primary'],new MockAdapter([failure()]));const b=new ValidationGate([textResponse('B')]);h.host.llm.registerAdapter(['fallback'],b);const agent=await h.create()
    try{agent.followup(createUserMessage({content:[{type:'text',text:'task'}],source:{kind:'user'}}));await b.entered.promise;await h.disable();await agent.whenIdle();expect(b.requests).toHaveLength(0);expect((agent.inbox.nextTurn.length + agent.inbox.nextStep.length > 0)).toBe(false);expect(agent.model.current()).toEqual(primary)}finally{b.release.resolve();await h.dispose()}
  })
  it('cancellation from a notice observer cannot restart a new turn',async()=>{
    const h=await failoverHarness();h.host.llm.registerAdapter(['primary'],new MockAdapter([failure()]));const b=new MockAdapter([textResponse('B')]);h.host.llm.registerAdapter(['fallback'],b)
    const stop=h.ctx.on('agent/inbox/inserted',({agent,message})=>{if(message.source.kind==='dashr-failover')agent.cancel({kind:'user'})});const agent=await h.create()
    try{await prompt(agent);expect(b.requests).toHaveLength(0);expect(endings(agent)).toEqual(['error']);expect((agent.inbox.nextTurn.length + agent.inbox.nextStep.length > 0)).toBe(false);expect(agent.model.current()).toEqual(primary)}finally{stop();await h.dispose()}
  })
  it('restores primary when fallback fails with a non-recoverable model error',async()=>{
    const h=await failoverHarness();h.host.llm.registerAdapter(['primary'],new MockAdapter([failure()]));h.host.llm.registerAdapter(['fallback'],new MockAdapter([failure('INVALID_REQUEST')]));const agent=await h.create()
    try{await prompt(agent);expect(endings(agent)).toEqual(['error','error']);expect(agent.model.current()).toEqual(primary)}finally{await h.dispose()}
  })
})

class NativeRetryAdapter extends MockAdapter {
  override providerRetryPolicy() { return resolveRetryPolicy({mode:'normal',maxRetries:2,backoff:{initialDelayMs:1,maxDelayMs:1,jitterRatio:0}},'test.primary.retryPolicy') }
}
describe('native retry and user task boundaries',()=>{
 it('allows transient native retries to exhaust before opening the recovery turn',async()=>{
  const h=await failoverHarness();const retry=await h.ctx.plugin(NativeRetry,{});const a=new NativeRetryAdapter([failure('SERVER'),failure('SERVER'),failure('SERVER')]);const b=new MockAdapter([textResponse('B')]);h.host.llm.registerAdapter(['primary'],a);h.host.llm.registerAdapter(['fallback'],b);const agent=await h.create()
  try{await prompt(agent);expect([a.requests.length,b.requests.length]).toEqual([3,1]);expect(endings(agent)).toEqual(['error','completed']);expect(agent.session.snapshotEvents().filter(e=>e.type==='llm/retry')).toHaveLength(2)}finally{await retry.dispose();await h.dispose()}
 })
 it('restores primary before a queued human task is claimed without an idle gap',async()=>{
  const h=await failoverHarness();const a=new MockAdapter([failure(),textResponse('next human task')]);const b=new MockAdapter([textResponse('B')]);h.host.llm.registerAdapter(['primary'],a);h.host.llm.registerAdapter(['fallback'],b)
  let queued=false;const stop=h.ctx.on('agent/pre-step',({agent,modelSelection},next)=>{if(modelSelection.provider==='fallback'&&!queued){queued=true;agent.followup(createUserMessage({content:[{type:'text',text:'second human task'}],source:{kind:'user'}}))}return next()});const agent=await h.create()
  try{await prompt(agent);expect([a.requests.length,b.requests.length]).toEqual([2,1]);expect(endings(agent)).toEqual(['error','completed','completed']);expect(JSON.stringify(a.requests[1]!.messages)).toContain('second human task')}finally{stop();await h.dispose()}
 })
 it('preserves a manual model choice made during the fallback turn',async()=>{
  const h=await failoverHarness();h.host.llm.registerAdapter(['primary'],new MockAdapter([failure()]));const b=new MockAdapter([textResponse('B')]);h.host.llm.registerAdapter(['fallback'],b)
  const stop=h.ctx.on('agent/pre-step',({agent,modelSelection},next)=>{if(modelSelection.provider==='fallback')agent.model.select({provider:'manual',model:'chosen'});return next()});const agent=await h.create()
  try{await prompt(agent);expect(b.requests).toHaveLength(1);expect(agent.model.current()).toEqual({provider:'manual',model:'chosen'})}finally{stop();await h.dispose()}
 })
 it('skips duplicate and primary-equal routes rather than cycling',async()=>{
  for(const config of [{fallback1:'primary/original',fallback2:'fallback/one'},{fallback1:'fallback/one',fallback2:'fallback/one'}]){
   const h=await failoverHarness(config);const a=new MockAdapter([failure()]);const b=new MockAdapter([failure()]);h.host.llm.registerAdapter(['primary'],a);h.host.llm.registerAdapter(['fallback'],b);const agent=await h.create()
   try{await prompt(agent);expect([a.requests.length,b.requests.length]).toEqual([1,1]);expect(endings(agent)).toEqual(['error','error'])}finally{await h.dispose()}
  }
 })
})

describe('review regressions',()=>{
 it('yields recovery when another maintenance owner holds the idle boundary',async()=>{
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();let held=false
  const h=await failoverHarness(undefined,ctx=>ctx.on('agent/status',({agent,status})=>{if(status==='idle'&&!held){held=true;void agent.runMaintenance(async()=>{entered.resolve();await release.promise})}}))
  h.host.llm.registerAdapter(['primary'],new MockAdapter([failure()]));const b=new MockAdapter([textResponse('B')]);h.host.llm.registerAdapter(['fallback'],b);const agent=await h.create()
  try{agent.followup(createUserMessage({content:[{type:'text',text:'task'}],source:{kind:'user'}}));await entered.promise;release.resolve();await agent.whenIdle();await new Promise<void>(resolve=>setImmediate(resolve));expect(b.requests).toHaveLength(0);expect((agent.inbox.nextTurn.length + agent.inbox.nextStep.length > 0)).toBe(false);expect(endings(agent)).toEqual(['error'])}finally{release.resolve();await h.dispose()}
 })
 it('unloading during fallback tool execution leaves that active turn on fallback',async()=>{
  const h=await failoverHarness();h.host.llm.registerAdapter(['primary'],new MockAdapter([failure()]));const b=new MockAdapter([toolCallResponse('gate-1','gated_read',{}),textResponse('B finished')]);h.host.llm.registerAdapter(['fallback'],b)
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();h.host.tools.register(defineContentToolFixture({name:'gated_read',description:'read',parameters:{},execute:async()=>{entered.resolve();await release.promise;return [{type:'text',text:'done'}]}}));const agent=await h.create()
  try{agent.followup(createUserMessage({content:[{type:'text',text:'task'}],source:{kind:'user'}}));await entered.promise;await h.disable();release.resolve();await agent.whenIdle();expect(b.requests).toHaveLength(2);expect(endings(agent)).toEqual(['error','completed'])}finally{release.resolve();await h.dispose()}
 })
 it('declines automatic continuation if preparation failed before human input admission',async()=>{
  class Unprepared extends MockAdapter {override async prepareCall(): Promise<PreparedAdapterCall>{throw new LlmError('credential resolution failed','AUTH')}}
  const h=await failoverHarness();h.host.llm.registerAdapter(['primary'],new Unprepared([]));const b=new MockAdapter([textResponse('B')]);h.host.llm.registerAdapter(['fallback'],b);const agent=await h.create()
  try{await prompt(agent);expect(b.requests).toHaveLength(0);expect(endings(agent)).toEqual(['error']);expect((agent.inbox.nextTurn.length + agent.inbox.nextStep.length > 0)).toBe(false)}finally{await h.dispose()}
 })
})

import { brandString } from '@deepseek-ai/dsh-brand'
import type { GenerateOptions, ReasoningEffortId, PreparedAdapterCall } from '@deepseek-ai/dsh-llm'
class PreparationGate extends MockAdapter {
  entered=Promise.withResolvers<void>(); release=Promise.withResolvers<void>()
  override async prepareCall(): Promise<PreparedAdapterCall>{this.entered.resolve();await this.release.promise;throw new LlmError('prepare failure','AUTH')}
}
describe('hot reload and model parameter contracts',()=>{
 it('recovers B preparation failure after reload using durable progress rather than the old A header',async()=>{
  const h=await failoverHarness({fallback1:'fallback/one',fallback2:'third/two'});const a=new MockAdapter([failure()]);const b=new PreparationGate([]);const c=new MockAdapter([textResponse('C')]);h.host.llm.registerAdapter(['primary'],a);h.host.llm.registerAdapter(['fallback'],b);h.host.llm.registerAdapter(['third'],c);const agent=await h.create()
  try{agent.followup(createUserMessage({content:[{type:'text',text:'original task'}],source:{kind:'user'}}));await b.entered.promise;await h.disable();await h.enable();b.release.resolve();await agent.whenIdle();expect(c.requests).toHaveLength(1);expect(endings(agent)).toEqual(['error','error','completed']);expect(agent.model.current()).toEqual(primary)}finally{b.release.resolve();await h.dispose()}
 })
 it('restores the original route on the first human task after recovery finished while unloaded',async()=>{
  const h=await failoverHarness();const a=new MockAdapter([failure(),textResponse('new task on A')]);const b=new MockAdapter([toolCallResponse('reload-read','reload_gate',{}),textResponse('B done')]);h.host.llm.registerAdapter(['primary'],a);h.host.llm.registerAdapter(['fallback'],b)
  const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();h.host.tools.register(defineContentToolFixture({name:'reload_gate',description:'read',parameters:{},execute:async()=>{entered.resolve();await release.promise;return [{type:'text',text:'done'}]}}));const agent=await h.create()
  try{agent.followup(createUserMessage({content:[{type:'text',text:'first task'}],source:{kind:'user'}}));await entered.promise;await h.disable();release.resolve();await agent.whenIdle();await h.enable();await prompt(agent,'new human task');expect([a.requests.length,b.requests.length]).toEqual([2,2]);expect(endings(agent)).toEqual(['error','completed','completed'])}finally{release.resolve();await h.dispose()}
 })
 it('does not inherit primary-only reasoning effort and restores the complete original choice',async()=>{
  const h=await failoverHarness();const effort=brandString<ReasoningEffortId>('high');const original={...primary,reasoningEffort:effort};h.host.llm.registerAdapter(['primary'],new MockAdapter([failure()],{efforts:[{id:effort,name:'High'}]}));const b=new MockAdapter([textResponse('B')]);h.host.llm.registerAdapter(['fallback'],b);const agent=await h.create(original)
  try{await prompt(agent);expect(endings(agent)).toEqual(['error','completed']);expect(b.requests[0]!.reasoningEffort).toBeUndefined();expect(agent.model.current()).toEqual(original)}finally{await h.dispose()}
 })
})

it('does not treat a manual choice made while unloaded as the failed request route after reload',async()=>{
 class SecondStreamGate extends MockAdapter {
  calls=0;entered=Promise.withResolvers<void>();release=Promise.withResolvers<void>()
  override async *stream(options:GenerateOptions){if(++this.calls===2){this.entered.resolve();await this.release.promise}yield* super.stream(options)}
 }
 const h=await failoverHarness();const a=new SecondStreamGate([textResponse('A first'),failure()]);const b=new MockAdapter([textResponse('B')]);h.host.llm.registerAdapter(['primary'],a);h.host.llm.registerAdapter(['fallback'],b);h.host.llm.registerAdapter(['manual'],new MockAdapter([textResponse('manual')]));const agent=await h.create()
 try{await prompt(agent,'first task');agent.followup(createUserMessage({content:[{type:'text',text:'second task'}],source:{kind:'user'}}));await a.entered.promise;await h.disable();agent.model.select({provider:'manual',model:'chosen'});await h.enable();a.release.resolve();await agent.whenIdle();expect(b.requests).toHaveLength(0);expect(agent.model.current()).toEqual({provider:'manual',model:'chosen'})}finally{a.release.resolve();await h.dispose()}
})
