/** Native delegation visibility, wrapper capture, and REPL bindings. */

import { describe, expect, it, onTestFinished } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { toolCallId } from '../../src/tool-call-id.ts'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { bindScopeParent, createScope } from '@deepseek-ai/dsh-scope'
import { SessionId } from '@deepseek-ai/dsh-session'
import { FakeCellRuntime, fakeRuntime, runCell, setupNativeHost } from '../helpers.ts'
import Presentation from '../../src/index.ts'
import { getCapturedTools } from '../../src/native-capture.ts'
import UrlSchemes, { inject as urlSchemaInject } from '../../src/url-schemes/index.ts'
import { isFlatBindableName } from '../../src/py-sdk.ts'

/** Everything the surface tests need: the composition harness plus the started agent's live scoped context. */
interface Surface {
  ctx: Context
  agent: Agent
  events: { type: string, data: unknown }[]
  /** The agent's live scoped context (own-layer registrations land here). */
  agentCtx: Context
  /** An unrelated agent with NO presentation row (the neighbor scope). */
  neighbor: Agent
  /** Fire the production-shaped session-start dispatch for the agent. */
  startSession: () => Promise<void>
}

/**
 * Boot the full composition with REAL layer semantics: systemPrompt + the
 * real ToolRuntime (global layer), a fake cell runtime, the six host-plane
 * services the url-schemes row injects (mount-time closures only here — no
 * scheme handler is exercised), then the presentation row mounted into a
 * preset standing scope with a real native Agent. Its factory setup is held
 * at an explicit gate so each test can register global/own-layer tools BEFORE
 * the native agent/created announcement (the production capture boundary).
 */
async function setupSurface(): Promise<Surface> {
  const ctx = await setupNativeHost()
  const root = await mkdtemp(join(tmpdir(), 'better-surface-sessions-'))
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  })
  await ctx.plugin(JsonlSessionPersistence, { root, compression: 'none' })
  const runtimeFiber = await fakeRuntime(ctx)
  onTestFinished(async () => { await (runtimeFiber as { dispose(): Promise<void> }).dispose() })
  const servicesFiber = await ctx.plugin({
    name: 'fake-host-services',
    apply(c) {
      // Whatever the url-schemes row injects (minus `tools`, mounted above):
      // this spec never exercises a scheme handler, so opaque stubs satisfy
      // the inject wait — and tracking the live list keeps the harness
      // honest when sibling waves extend it.
      for (const service of urlSchemaInject) {
        if (c.get(service) !== undefined) continue
        c.provide(service, {})
      }
    },
  })
  onTestFinished(async () => { await servicesFiber.dispose() })

  let host!: Context
  await ctx.plugin(Object.assign((inner: Context) => { host = inner }, { inject: ['tools', 'systemPrompt'] }))

  const presetKey = { preset: 'dashr' }
  const preset = createScope(host, presetKey)
  onTestFinished(() => preset.dispose())
  // The url-schemes row (mounted beside the core row, as the bundle patch
  // now does — see docs/specs/plugins-page-components/spec.md). Mount order
  // vs the mask row is irrelevant by construction: the mask listener fixes
  // the pre-mask capture itself.
  const urlSchemesFiber = await preset.ctx.plugin(UrlSchemes, {})
  onTestFinished(async () => { await urlSchemesFiber.dispose() })
  const presentationFiber = await preset.ctx.plugin(Presentation, {})
  onTestFinished(async () => { await presentationFiber.dispose() })

  const events: { type: string, data: unknown }[] = []
  ctx.on('session/event', (session, event) => {
    if (session.id === 'dashr-agent') events.push({ type: event.type, data: event.data })
  })
  const { agent: neighbor } = await ctx.agents.create({ sessionId: SessionId('ptc-agent') })
  const ready = Promise.withResolvers<Agent>()
  const start = Promise.withResolvers<void>()
  const creation = ctx.agents.create({
    sessionId: SessionId('dashr-agent'),
    meta: { cwd: process.cwd() },
    setup: async (_agentCtx, agent) => {
      bindScopeParent(agent, presetKey)
      ready.resolve(agent)
      await start.promise
    },
  })
  // Propagate setup failures rather than leaving the fixture waiting for ready.
  void creation.catch(ready.reject)
  onTestFinished(async () => {
    start.resolve()
    await (await creation).dispose()
  })
  const agent = await ready.promise
  return {
    ctx, agent, events, agentCtx: agent.ctx, neighbor,
    startSession: async () => {
      start.resolve()
      await creation
    },
  }
}

/** Register one recording fake tool on the GLOBAL layer, the way host rows ship theirs. */
function registerGlobalFake(ctx: Context, name: string, execute?: (args: unknown, exec: unknown) => unknown): void {
  ctx.tools.register(defineTool({
    name,
    description: `Fake ${name} (surface spec).`,
    parameters: { placeholder: { type: 'string', description: 'Ignored placeholder.' } },
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    execute: (args, exec) => Promise.resolve(execute ? execute(args, exec) : { ok: name }) as Promise<never>,
  }))
}

/** Dispatch one model-direct tool call through the registry pipeline. */
async function modelDirect(surface: Surface, name: string, args: unknown): Promise<ToolExecutionResult> {
  // 0.2.2: the staged pipeline directly (batch execute needs a mounted executor).
  return executeToolFixture(surface.ctx, {
    callId: toolCallId('call-direct'),
    name,
    arguments: args,
    agent: surface.agent,
    signal: new AbortController().signal,
  })
}

/** Run one cell through the FakeCellRuntime and capture the binding functions the bridge installed. */
async function captureBindings(surface: Surface): Promise<Record<string, (args: unknown) => Promise<unknown>>> {
  const runtime = surface.ctx.get('replRuntime') as FakeCellRuntime
  let functions: Record<string, (args: unknown) => Promise<unknown>> | undefined
  runtime.behavior = async (request) => {
    functions = { ...request.bindings[0]?.functions }
    return { logs: [] }
  }
  const result = await runCell(surface.ctx, 'program', { agent: surface.agent })
  expect(result.isError, `cell failed: ${JSON.stringify(result.content)}`).toBe(false)
  if (functions === undefined) throw new Error('bindings were not captured')
  return functions
}

describe('native delegation visibility and capture', () => {
  it('keeps native delegation tools visible and callable after agent creation', async () => {
    const surface = await setupSurface()
    for (const name of ['send_message', 'report', 'list_agents', 'subagent_fork', 'interrupt_agent', 'workflow', 'ralph']) registerGlobalFake(surface.ctx, name)
    await surface.startSession()
    const visible = surface.ctx.tools.getAll(surface.agent).map(tool => tool.name)
    for (const name of ['send_message', 'report', 'list_agents', 'subagent_fork', 'interrupt_agent', 'workflow', 'ralph']) expect(visible).toContain(name)
    for (const name of ['agent', 'agent_message', 'agent_workflow']) expect(visible).not.toContain(name)
    expect((await modelDirect(surface, 'send_message', {})).isError).toBe(false)
  })

  it('captures the native write before the wrapper shadows it (capture-before-register held)', async () => {
    const surface = await setupSurface()
    const nativeWrite = defineTool({
      name: 'write',
      description: 'Native write (surface spec).',
      parameters: { path: { type: 'string', required: true } },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: String(value) }],
      },
      execute: () => Promise.resolve('native-write'),
    })
    surface.ctx.tools.register(nativeWrite)
    await surface.startSession()
    // The registry resolves the agent's own-layer wrapper (shadowing)…
    const resolved = surface.ctx.tools.get('write', surface.agent)
    expect(resolved).toBeDefined()
    expect(resolved).not.toBe(nativeWrite)
    // …while the snapshot holds the native definition the wrapper delegates to.
    expect(getCapturedTools(surface.agent)?.get('write')).toBe(nativeWrite)
  })
})

describe('REPL bindings — auto-map over the visible projection', () => {
  it('binds every flat visible tool and skips non-flat names', async () => {
    const surface = await setupSurface()
    registerGlobalFake(surface.ctx, 'skill')
    registerGlobalFake(surface.ctx, 'subagent')
    registerGlobalFake(surface.ctx, 'plain_tool')
    registerGlobalFake(surface.ctx, 'hyphen-tool')
    await surface.startSession()
    const functions = await captureBindings(surface)
    const names = Object.keys(functions)
    expect(names).toContain('plain_tool')
    // The own-layer URL wrappers are bound like any visible tool.
    expect(names).toContain('read')
    expect(names).toContain('subagent')
    for (const name of ['agent', 'agent_message', 'agent_workflow']) expect(names).not.toContain(name)
    // Non-flat names (the MCP hyphen shape) cannot be members.
    expect(names).not.toContain('hyphen-tool')
  })

  it('a host tool registered after session-start joins the next cell with zero wiring', async () => {
    const surface = await setupSurface()
    await surface.startSession()
    registerGlobalFake(surface.ctx, 'late_tool')
    const functions = await captureBindings(surface)
    expect(Object.keys(functions)).toContain('late_tool')
  })
})


describe('py-sdk — the one binding-name policy (the renderers are gone; the wire catalog is the only catalog)', () => {
  it('accepts flat names: plain identifiers and __-infixed MCP names alike', () => {
    for (const name of ['echo', 'read', 'send_message', 'llm_completion', 'mcp__server__tool']) {
      expect(isFlatBindableName(name)).toBe(true)
    }
  })

  it('rejects non-flat or non-bindable names: hyphens, underscore-leading, reserved words, seam globals', () => {
    for (const name of ['hyphen-tool', 'mcp__srv__tool-name', '_private', 'for', 'type', 'match', 'console', '__dashr_injected__']) {
      expect(isFlatBindableName(name)).toBe(false)
    }
  })
})
