/**
 * Native tool capture: snapshot the host-plane tool surface an agent
 * inherits, BEFORE anything on this composition shadows or restricts it.
 *
 * The URL-aware `read`/`write`/`grep`/`glob` tools are delegation shells:
 *   non-URL inputs must run through the definition registered under the same
 *   SEMANTIC NAME at capture time (the native tool, or another feature's
 *   wrapper — capture anchors on the name, never on an implementation). The
 *   capture must happen before the chassis/wrappers register on the agent's
 *   own scope layer — `ctx.tools.get(name, agent)` resolves scoped-shadowed
 *   names, so a capture taken after registration would resolve back to the
 *   wrapper itself and delegate into infinite recursion. The wiring step
 *   therefore calls {@link captureNativeTools} at `agent/created`, then
 *   registers the wrappers with the captured set.
 * A missing definition is not an error: a host that did not deploy the
 * native tool leaves the slot absent, and the corresponding wrapper reports
 * a structured `NATIVE_*_UNAVAILABLE` error when it is actually asked to
 * run without a delegate.
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'

/**
 * The native definitions the URL-aware wrappers delegate to. Every field is
 * optional: `undefined` means the host did not deploy that native tool.
 */
export interface NativeToolSet {
  read?: ToolDefinition
  write?: ToolDefinition
  grep?: ToolDefinition
  glob?: ToolDefinition
}

/** Tool names the chassis/wrappers shadow and delegate back to. */
const NATIVE_TOOL_NAMES = ['read', 'write', 'grep', 'glob'] as const

/**
 * Per-agent capture cache, taken before URL wrappers register. The WeakMap
 * keeps the snapshot alive with the agent.
 */
const captured = new WeakMap<Agent, ReadonlyMap<string, ToolDefinition>>()

/** The projected wrapper triple per agent, cached beside the full snapshot. */
const projections = new WeakMap<Agent, NativeToolSet>()
/** Snapshot the visible definitions before the URL-aware wrappers register. */
export function captureAllTools(ctx: Context, agent: Agent): ReadonlyMap<string, ToolDefinition> {
  const cached = captured.get(agent)
  if (cached !== undefined) return cached

  const all = new Map<string, ToolDefinition>()
  for (const definition of ctx.tools.getAll(agent)) {
    all.set(definition.name, definition)
  }
  captured.set(agent, all)
  return all
}

/**
 * Read back one agent's full session-start snapshot (see
 * {@link captureAllTools}). `undefined` means no capture ran for the agent
 * (a lifecycle that never fired `agent/created`).
 */
export function getCapturedTools(agent: Agent): ReadonlyMap<string, ToolDefinition> | undefined {
  return captured.get(agent)
}

/**
 * Capture the native `write`/`grep`/`glob` definitions as `agent` sees them,
 * projected out of the full snapshot ({@link captureAllTools}).
 *
 * MUST be called before the URL-aware wrappers register on the agent's own
 * scope layer (see the module comment); the result is cached per agent.
 */
export function captureNativeTools(ctx: Context, agent: Agent): NativeToolSet {
  const cachedProjection = projections.get(agent)
  if (cachedProjection !== undefined) return cachedProjection
  const all = captureAllTools(ctx, agent)
  const set: NativeToolSet = {}
  for (const name of NATIVE_TOOL_NAMES) {
    const definition = all.get(name)
    if (definition !== undefined) set[name] = definition
  }
  projections.set(agent, set)
  return set
}
