import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import AgentRegistry, { type Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import { MockAdapter, textResponse } from '../../upstream/deepseek-harness/packages/core/agent-loop/tests/mock-adapter.ts'
import { installFailover } from '../src/failover/index.ts'

/** Real native loop, preparation, model projection and request header; only remote LLM I/O is scripted. */
async function harness() {
  const ctx = new Context()
  const rows: Awaited<ReturnType<Context['plugin']>>[] = [
    await ctx.plugin(LlmRuntime),
    await ctx.plugin(SessionStore),
    await ctx.plugin(SessionProjectionRegistry),
    await ctx.plugin(SystemPrompt, {}),
    await ctx.plugin(ToolRuntime),
    await ctx.plugin(NativeToolExecutor),
    await ctx.plugin(AgentRegistry),
    await ctx.plugin(AgentLoop, { agents: [] }),
  ]
  let host!: Context
  let ready!: () => void
  const activated = new Promise<void>(resolve => { ready = resolve })
  rows.push(await ctx.plugin({ name: 'failover-test-host', inject: ['llm', 'agentLoop'], apply(c: Context) { host = c; ready() } }))
  await activated
  return { ctx, host, async dispose() { for (const row of rows.reverse()) await row.dispose() } }
}

async function send(ctx: Context, agent: Agent) {
  const idle = new Promise<void>(resolve => {
    const stop = ctx.on('agent/status', ({ agent: subject, status }) => {
      if (subject === agent && status === 'idle') { stop(); resolve() }
    })
  })
  agent.followup(createUserMessage({ content: [{ type: 'text', text: 'hello' }], source: { kind: 'user' } }))
  await idle
}

describe('failover native preparation regression', () => {
  it('retries a failed step on the fallback through the real native loop', async () => {
    const h = await harness()
    const primary = new MockAdapter([[{ type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: 'denied' } } }]])
    const fallback = new MockAdapter([textResponse('recovered')])
    h.host.llm.registerAdapter(['primary'], primary)
    h.host.llm.registerAdapter(['fallback'], fallback)
    installFailover(h.ctx, { fallback1: 'fallback/one', fallback2: '' })
    const agent = await h.host.agentLoop.create(SessionId('failover-native'), { provider: 'primary', model: 'original' })
    try {
      await send(h.ctx, agent)
      expect(agent.session.snapshotEvents().filter(e => e.type === 'turn/end').at(-1)?.data).toEqual({ turn: 1, reason: { kind: 'completed' } })
      expect(fallback.requests).toHaveLength(1)
    } finally {
      await h.dispose()
    }
  })

  it('documents that model.select during request-error does not reprepare the same step', async () => {
    const h = await harness()
    const primary = new MockAdapter([
      [{ type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: 'denied' } } }],
      textResponse('still primary'),
    ])
    const fallback = new MockAdapter([textResponse('fallback')])
    h.host.llm.registerAdapter(['primary'], primary)
    h.host.llm.registerAdapter(['fallback'], fallback)
    let recoveries = 0
    h.ctx.on('agent/request-error', async ({ agent }, next) => {
      if (recoveries++ > 0) return next()
      agent.model.select({ provider: 'fallback', model: 'one' })
      return { kind: 'retry' }
    })
    const agent = await h.host.agentLoop.create(SessionId('failover-selection-native'), { provider: 'primary', model: 'original' })
    try {
      await send(h.ctx, agent)
      expect(primary.requests.map(request => [request.provider, request.model])).toEqual([
        ['primary', 'original'], ['primary', 'original'],
      ])
      expect(fallback.requests).toHaveLength(0)
      expect(agent.model.current()).toEqual({ provider: 'fallback', model: 'one' })
    } finally {
      await h.dispose()
    }
  })
})
