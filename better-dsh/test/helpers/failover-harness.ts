import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { type Agent, type ModelSelection } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-registry-native'
import { installFailover } from '../../src/failover/index.ts'
import type { FailoverConfig } from '../../src/failover/config.ts'
export { MockAdapter, textResponse, toolCallResponse } from '../../../upstream/deepseek-harness/packages/core/agent-loop/tests/mock-adapter.ts'

export const primary: ModelSelection = { provider: 'primary', model: 'original' }
export const failure = (code = 'AUTH') => [{ type: 'finish' as const, reason: { kind: 'error' as const, failure: { code, message: 'provider unavailable' } } }]

export async function failoverHarness(config: FailoverConfig = { fallback1: 'fallback/one', fallback2: '' }, beforeInstall?: (ctx: Context) => void) {
  const ctx = new Context()
  const rows = [
    await ctx.plugin(LlmRuntime), await ctx.plugin(PersistedSessionDataService), await ctx.plugin(SessionStore),
    await ctx.plugin(SessionProjectionRegistry), await ctx.plugin(SystemPrompt, {}),
    await ctx.plugin(ToolRuntime), await ctx.plugin(NativeToolExecutor),
    await ctx.plugin(AgentRegistry), await ctx.plugin(AgentLoop, {}),
  ]
  let host!: Context
  let ready!: () => void
  const mounted = new Promise<void>(resolve => { ready = resolve })
  rows.push(await ctx.plugin({ name: 'failover-test-host', inject: ['llm', 'agents', 'agentLoop', 'systemPrompt', 'tools'], apply(c: Context) {
    host = c; ready()
  } }))
  await mounted
  beforeInstall?.(ctx)
  let owner: Awaited<ReturnType<Context['plugin']>>
  async function enable() {
    let activate!: () => void
    const active = new Promise<void>(resolve => { activate = resolve })
    owner = await ctx.plugin({ name: 'failover-test-owner', inject: ['llm', 'agents'], apply(c: Context) { installFailover(c, config); activate() } })
    rows.push(owner)
    await active
  }
  await enable()
  let id = 0
  return {
    ctx, get host() { return host },
    create: (selection: ModelSelection = primary) => host.agentLoop.create(SessionId(`failover-${++id}`), selection),
    async dispose() { for (const row of rows.reverse()) await row.dispose() },
    async disable() { await owner.dispose() },
    enable,
  }
}
export async function prompt(agent: Agent, text = 'Complete the original task') {
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  await agent.whenIdle()
}
export function endings(agent: Agent) {
  return agent.session.snapshotEvents().flatMap(event => event.type === 'turn/end' ? [event.data.reason.kind] : [])
}
