import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { onTestFinished } from 'vitest'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-registry-native'
import { DashrRuntime } from '../src/index.ts'
import type { Config } from '../src/index.ts'

/** Real-kernel tests use the same existing-interpreter contract as consumers. */
export const KERNEL_PYTHON = process.env.DASHR_TEST_PYTHON ?? 'python3'

/** Boot a fresh context with the eval provider mounted, worker-thread test style. */
export async function setupRuntime(config: Config = {}): Promise<{ fiber: Awaited<ReturnType<Context['plugin']>>, runtime: DashrRuntime }> {
  const ctx = new Context()
  const fiber = await ctx.plugin(DashrRuntime, { python: KERNEL_PYTHON, ...config })
  const runtime = ctx.replRuntime as DashrRuntime
  // Dispose even when a spec forgets to: kernel children are not killed with
  // the worker process, so an undisposed fiber leaks an idle OMP
  // subprocess forever (208 leaked orphans were found mid-project). Double
  // disposal is safe — the fiber disposer is single-shot.
  onTestFinished(async () => {
    const ownedPids = runtime.kernelPids
    await fiber.dispose()
    for (const pid of ownedPids) {
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, `owned OMP child ${pid} survived disposal`)
    }
  })
  return { fiber, runtime }
}

import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { toolCallId } from '../src/tool-call-id.ts'
import { bindScopeParent, createScope } from '@deepseek-ai/dsh-scope'
import type { Scope } from '@deepseek-ai/dsh-scope'
import AgentRegistry, { type Agent, type CreateAgentOptions } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionStore from '@deepseek-ai/dsh-session-store'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import { ReplRuntime } from '../src/vendored/repl-runtime.ts'
import type { CodeRunRequest, CodeRunResult } from '../src/vendored/repl-runtime.ts'
import Presentation from '../src/index.ts'

/**
 * A scriptable in-repo `replRuntime`: each test sets `behavior` to drive the
 * cell bridge without a kernel. Language reports `'python'` — the only
 * language this presentation ships an SDK for.
 */
export class FakeCellRuntime extends ReplRuntime {
  readonly language = 'python'
  readonly isolation = 'fake'
  behavior: (request: CodeRunRequest) => Promise<CodeRunResult> = () => Promise.resolve({ logs: [] })
  lastRequest?: CodeRunRequest

  run(request: CodeRunRequest): Promise<CodeRunResult> {
    this.lastRequest = request
    return this.behavior(request)
  }
}

/** Mount a fresh `FakeCellRuntime` (for `setup`). */
export async function fakeRuntime(ctx: Context): Promise<unknown> {
  return ctx.plugin(FakeCellRuntime)
}

/** Everything a presentation test needs on one root context. */
export interface Harness {
  ctx: Context
  /** The "preset" standing scope the presentation plugin is mounted into. */
  preset: Scope
  /** The agent scope joined under the preset (the model-facing composition), with session capture. */
  agent: { scope: Pick<Scope, 'ctx' | 'dispose'>; agent: Agent; events: { type: string; data: unknown }[] }
  /** A second, unrelated agent scope with NO presentation row (the PTC neighbor). */
  other: { scope: Pick<Scope, 'ctx' | 'dispose'>; agent: Agent }
}

/**
 * Boot the full composition: root systemPrompt + tools (native default),
 * the given runtime service, a preset scope carrying the presentation row,
 * one agent joined under it, and one unrelated neighbor agent. Disposal is
 * registered on test finish — kernel children are not killed with the worker
 * process (blueprint §10.9 teardown discipline).
 */
export async function setupPresentation(
  runtime: ((ctx: Context) => Promise<unknown>) | false,
  config: Config = {},
  agentRoute?: CreateAgentOptions['agentOptions'],
  options: { presentationLlm?: boolean } = {},
): Promise<Harness> {
  const ctx = await setupNativeHost()
  if (runtime !== false) {
    const runtimeFiber = await runtime(ctx)
    // The runtime service (a real kernel provider owns a subprocess) must be
    // torn down with the test: its fiber disposer snapshots/shuts the kernel
    // down, and skipping it leaks an OMP runner orphan (§10.9).
    if (runtimeFiber && typeof (runtimeFiber as { dispose?: unknown }).dispose === 'function') {
      onTestFinished(async () => { await (runtimeFiber as { dispose(): Promise<void> }).dispose() })
    }
  }

  // A host fiber that injects the registry services, so contexts derived
  // from it may address `ctx.tools` / `ctx.systemPrompt` as properties (the
  // upstream code-mode spec's `mintAgentScope` does the same).
  let host!: Context
  await ctx.plugin(Object.assign((inner: Context) => { host = inner }, { inject: ['tools', 'systemPrompt'] }))

  // The "preset": a standing scope whose ctx mounts the presentation row.
  const presetKey = { preset: 'dashr' }
  const preset = createScope(options.presentationLlm === false ? host.isolate('llm') : host, presetKey)
  onTestFinished(() => preset.dispose())
  const fiber = await preset.ctx.plugin(Presentation, config)
  onTestFinished(() => fiber.dispose())

  // Use the native factory: Session validation, scope ownership, creation
  // announcements and disposal are exercised, not structural Agent casts.
  const events: { type: string; data: unknown }[] = []
  ctx.on('session/event', (session, event) => {
    if (session.id === 'dashr-agent') events.push({ type: event.type, data: event.data })
  })
  const handle = await ctx.agents.create({
    sessionId: SessionId('dashr-agent'),
    agentOptions: agentRoute ?? {},
    meta: { cwd: process.cwd(), parentSession: SessionId('dashr-parent') },
    setup: (_agentCtx, agent) => { bindScopeParent(agent, presetKey) },
  })
  const neighbor = await ctx.agents.create({ sessionId: SessionId('ptc-agent') })
  return {
    ctx, preset,
    agent: { scope: { ctx: handle.agent.ctx, dispose: handle.dispose }, agent: handle.agent, events },
    other: { scope: { ctx: neighbor.agent.ctx, dispose: neighbor.dispose }, agent: neighbor.agent },
  }
}

/** Minimal real host plane, with no persistence or network/model requests. */
export async function setupNativeHost(): Promise<Context> {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SessionStore)
  await ctx.plugin(LlmRuntime)
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, {})
  await ctx.plugin(NativeToolExecutor)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(AgentLoop, {})
  return ctx
}

/**
 * Boot the same composition with the REAL kernel provider (M1's
 * `DashrRuntime` from `dashr-repl`). One kernel boots
 * per test; the fiber's registered disposer shuts it down
 * (`onTestFinished`), and the acceptance gate asserts no orphan
 * `OMP runner` processes remain (blueprint §10.9).
 */
export async function setupKernel(
  presentationConfig: Config = {},
  kernelConfig: import('../src/runtime.ts').Config = {},
): Promise<Harness> {
  const { DashrRuntime } = await import('../src/runtime.ts')
  return setupPresentation(async (ctx) => ctx.plugin(DashrRuntime, {
    python: KERNEL_PYTHON,
    // Shorter budgets keep the suite fast while leaving the abort path
    // measurable.
    runTimeoutMs: 30_000,
    ...kernelConfig,
  }), presentationConfig)
}

/**
 * One call captured against a fake delegation tool: the registry tool name,
 * the dispatched arguments, and whether the dispatch carried a parent token
 * (the nested sub-dispatch marker — the model-direct guard's pass condition).
 */
export interface FakeDelegationCall {
  tool: string
  args: unknown
  parented: boolean
}

/**
 * Register fake registry tools under the SEVEN tool-layer masked delegation names (the eighth, `report`, is bridged over the service layer), the
 * way the standard preset registers the real ones (ADR-0002: the bridge
 * dispatches the registered tool; masking never touches the registry). Each
 * tool records its calls; `outcomes` overrides a tool's return value and
 * may throw to simulate a failed dispatch. Defaults mirror the real tools'
 * continuable shapes so tests can assert passthrough.
 * @returns the shared call log, in dispatch order.
 */
export function registerFakeDelegationTools(
  ctx: Context,
  outcomes: Partial<Record<string, (args: unknown) => unknown>> = {},
): FakeDelegationCall[] {
  const calls: FakeDelegationCall[] = []
  const defaults: Record<string, unknown> = {
    subagent: { kind: 'continuable', subagentId: 'child-1' },
    subagent_fork: { kind: 'continuable', subagentId: 'fork-1' },
    send_message: { messageId: 'msg-1' },
    interrupt_agent: { accepted: true },
    list_agents: [{ kind: 'child', id: 'child-1', label: 'subagent', status: 'idle' }],
    workflow: { runId: 'wf-1', agentsStarted: 1, result: null },
    ralph: { runId: 'ralph-1', agentsStarted: 2, result: 'done' },
  }
  for (const [name, defaultOutput] of Object.entries(defaults)) {
    ctx.tools.register(defineTool({
      name,
      description: `Fake delegation tool ${name} (test registry).`,
      parameters: { placeholder: { type: 'string', description: 'Ignored placeholder.' } },
      output: {
        schema: { type: 'json' },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      execute(args, exec) {
        calls.push({ tool: name, args, parented: exec.parent !== undefined })
        const outcome = outcomes[name]
        const output = outcome !== undefined ? outcome(args) : defaultOutput
        return Promise.resolve(output) as Promise<never>
      },
    }))
  }
  return calls
}

/** What the fake `ctx.subagents` service recorded, in call order. */
export interface FakeReportCall {
  sender: Agent
  targetId: string
  content: { type: string, text?: string }[]
  signal: AbortSignal
}

/**
 * Mount a fake root-realm `ctx.subagents` service whose `sendMessage` records
 * calls and answers a fixed message id (or throws the given error — e.g. a
 * SubagentError-shaped `{ code: 'UNAUTHORIZED' }` rejection).
 */
export async function fakeSubagentsService(
  ctx: Context,
  sendMessage: (call: FakeReportCall) => Promise<string> = () => Promise.resolve('mid-1'),
): Promise<FakeReportCall[]> {
  const reports: FakeReportCall[] = []
  const fiber = await ctx.plugin({ name: 'fake-subagents', apply(c) {
    c.provide('subagents', {
      sendMessage: (sender: Agent, targetId: string, content: FakeReportCall['content'], options: { signal: AbortSignal }) => {
        reports.push({ sender, targetId, content, signal: options.signal })
        return sendMessage(reports[reports.length - 1]!)
      },
    })
  } })
  onTestFinished(() => fiber.dispose())
  return reports
}

const toolSignal = new AbortController().signal

/** Dispatch a model-direct `eval` call through the registry pipeline, as the loop would. */
export async function runCell(
  ctx: Context,
  cell: string,
  extras: { agent?: Agent; signal?: AbortSignal; description?: string } = {},
): Promise<ToolExecutionResult> {
  // 0.2.2: single model-direct calls exercise the staged pipeline directly
  // (`executeToolFixture`) — the batch `tools.execute` selects a mounted
  // executor, which these unit compositions deliberately omit.
  return executeToolFixture(ctx, {
    callId: toolCallId('call-1'),
    name: 'eval',
    arguments: { cell, description: extras.description ?? 'Run the test cell' },
    ...extras.agent ? { agent: extras.agent } : {},
    signal: extras.signal ?? toolSignal,
  })
}
