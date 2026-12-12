import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { FakeCellRuntime, fakeRuntime, registerFakeDelegationTools, runCell, setupPresentation, setupKernel } from './helpers.ts'

import type { ReplJsonValue } from '../src/runtime-surface.ts'

/** One bare callable binding function of a run request (the {args, kwargs} packaging). */
type Callable = (args: unknown) => Promise<ReplJsonValue>

/** Resolve one bare callable from a fake run request by its global name. */
function callableOf(request: { bindings: { global: string, functions: Record<string, (args: unknown) => Promise<ReplJsonValue>> }[] }, global: string): Callable {
  const found = request.bindings.find(binding => binding.global === 'tool')
  if (!found) throw new Error(`no binding global ${JSON.stringify(global)}; have ${request.bindings.map(b => b.global).join(', ')}`)
  const fn = found.functions[global]
  if (!fn) throw new Error(`binding global ${JSON.stringify(global)} has no __call__`)
  return fn
}

/** Drive one `eval` through the registry pipeline and return its value. */
async function cell(ctx: Context, agent: Agent, code: string): Promise<{ value: { logs: string[], result?: unknown } }> {
  const result = await runCell(ctx, code, { agent })
  expect(result.isError, `cell failed: ${JSON.stringify(result.content)}`).toBe(false)
  return { value: result.value as { logs: string[], result?: unknown } }
}

describe('native delegation tools exposed directly as tool.* members', () => {
  it('tool.subagent(...) dispatches the subagent tool with a parent token, JSON output unchanged', async () => {
    const { ctx, agent } = await setupPresentation(fakeRuntime)
    const calls = registerFakeDelegationTools(ctx)
    const runtime = ctx.get('replRuntime') as FakeCellRuntime
    runtime.behavior = async (request) => {
      const result = await callableOf(request, 'subagent')({ description: 'worker', prompt: 'do the thing' })
      return { logs: [], value: result }
    }
    const result = await cell(ctx, agent.agent, 'program')
    // The tool's own JSON output, unchanged (信息量不减).
    expect(result.value.result).toEqual({ kind: 'continuable', subagentId: 'child-1' })
    expect(calls).toEqual([{ tool: 'subagent', args: { description: 'worker', prompt: 'do the thing' }, parented: true }])
  })

  it('the other delegation tools dispatch verbatim through the same pipeline', async () => {
    const { ctx, agent } = await setupPresentation(fakeRuntime)
    const calls = registerFakeDelegationTools(ctx)
    const runtime = ctx.get('replRuntime') as FakeCellRuntime
    runtime.behavior = async (request) => {
      const fork = await callableOf(request, 'subagent_fork')({ description: 'twin', prompt: 'fork me' })
      const interrupt = await callableOf(request, 'interrupt_agent')({ agent_id: 'agent-7' })
      const list = await callableOf(request, 'list_agents')({ scope: 'descendants' })
      const workflow = await callableOf(request, 'workflow')({ meta: { name: 'audit' }, script: 'return 1' })
      const ralph = await callableOf(request, 'ralph')({ objective: 'finish the migration' })
      return { logs: [], value: { fork, interrupt, list, workflow, ralph } }
    }
    await cell(ctx, agent.agent, 'program')
    expect(calls).toEqual([
      { tool: 'subagent_fork', args: { description: 'twin', prompt: 'fork me' }, parented: true },
      { tool: 'interrupt_agent', args: { agent_id: 'agent-7' }, parented: true },
      { tool: 'list_agents', args: { scope: 'descendants' }, parented: true },
      { tool: 'workflow', args: { meta: { name: 'audit' }, script: 'return 1' }, parented: true },
      { tool: 'ralph', args: { objective: 'finish the migration' }, parented: true },
    ])
  })

  it('a failed dispatch rejects the binding (ToolCallError at the kernel), carrying the tool error', async () => {
    const { ctx, agent } = await setupPresentation(fakeRuntime)
    registerFakeDelegationTools(ctx, { subagent: () => { throw new Error('depth limit exceeded') } })
    const runtime = ctx.get('replRuntime') as FakeCellRuntime
    runtime.behavior = async (request) => {
      try {
        await callableOf(request, 'subagent')({ description: 'subagent', prompt: 'p' })
        return { logs: [], value: 'unreachable' }
      } catch (error: unknown) {
        return { logs: [], value: `caught: ${error instanceof Error ? error.message : String(error)}` }
      }
    }
    const result = await cell(ctx, agent.agent, 'program')
    expect(result.value.result).toBe('caught: depth limit exceeded')
  })

  it('logs code-dispatch audit events for a directly-called delegation tool (nested sub-dispatch pipeline)', async () => {
    const { ctx, agent } = await setupPresentation(fakeRuntime)
    registerFakeDelegationTools(ctx)
    const runtime = ctx.get('replRuntime') as FakeCellRuntime
    runtime.behavior = async (request) => {
      await callableOf(request, 'subagent')({ description: 'subagent', prompt: 'audited' })
      return { logs: [], value: 'done' }
    }
    await cell(ctx, agent.agent, 'program')
    const starts = agent.events.filter(event => event.type === 'tool/ptc-dispatch-start').map(event => (event.data as { name: string }).name)
    const settles = agent.events.filter(event => event.type === 'tool/ptc-dispatch').map(event => (event.data as { name: string }).name)
    expect(starts).toEqual(['subagent'])
    expect(settles).toEqual(['subagent'])
  })
})

describe('the tool.* binding surface', () => {
  it('binds native delegation tools without adding Better delegation bridges', async () => {
    const { ctx, agent } = await setupPresentation(fakeRuntime)
    registerFakeDelegationTools(ctx)
    const { defineTool } = await import('@deepseek-ai/dsh-tools')
    ctx.tools.register(defineTool({
      name: 'glob',
      description: 'Glob tool (test).',
      parameters: { pattern: { type: 'string', required: true } },
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
      execute: () => Promise.resolve('globbed'),
    }))
    const runtime = ctx.get('replRuntime') as FakeCellRuntime
    runtime.behavior = async (request) => {
      const globalsSeen = request.bindings.map(binding => binding.global)
      const toolMembers = Object.keys(request.bindings.find(binding => binding.global === 'tool')?.functions ?? {})
      const globbed = await callableOf(request, 'glob')({ pattern: '*.ts' })
      return { logs: [], value: { globalsSeen, toolMembers, globbed } }
    }
    const result = await cell(ctx, agent.agent, 'program')
    const { globalsSeen, toolMembers, globbed } = result.value.result as { globalsSeen: string[], toolMembers: string[], globbed: string }
    expect(globalsSeen).toContain('tool')
    expect(globalsSeen).not.toContain('file_glob')
    expect(globalsSeen).not.toContain('tools')
    for (const exposed of ['subagent', 'subagent_fork', 'list_agents', 'interrupt_agent', 'workflow', 'ralph']) {
      expect(toolMembers).toContain(exposed)
    }
    for (const bridge of ['agent', 'agent_message', 'agent_workflow']) {
      expect(toolMembers).not.toContain(bridge)
    }
    expect(globbed).toBe('globbed')
  })
})

describe('native delegation end-to-end on a real kernel', () => {
  it('tool.subagent foreground call returns the tool result through the real kernel', async () => {
    const { ctx, agent } = await setupKernel()
    const calls = registerFakeDelegationTools(ctx, {
      subagent: () => ({ kind: 'foreground', runId: 'run-9', output: [{ type: 'text', text: 'child finished the work' }] }),
    })
    const result = await runCell(ctx, [
      "result = await tool.subagent({'description': 'subagent', 'prompt': 'do it synchronously'})",
      'result',
    ].join('\n'), { agent: agent.agent })
    expect(result.isError, `cell failed: ${JSON.stringify(result.content)}`).toBe(false)
    expect((result.value as { result: unknown }).result).toEqual({
      kind: 'foreground', runId: 'run-9', output: [{ type: 'text', text: 'child finished the work' }],
    })
    expect(calls).toEqual([{ tool: 'subagent', args: { description: 'subagent', prompt: 'do it synchronously' }, parented: true }])
  }, 60_000)
})
