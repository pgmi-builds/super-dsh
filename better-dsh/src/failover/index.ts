/**
 * Ordered model recovery through a new native turn after terminal provider failure.
 * The failed turn stays an error; native preparation and attribution own the next
 * provider request. Settings remain the two volatile fallback route slots.
 * @module dashr/failover
 */

import { Context } from '@deepseek-ai/cordis'
import type { Volatile } from '@deepseek-ai/cordis'
import z from '#schemastery'
import { installRecovery } from './recovery.ts'
import {
  defaultFailoverConfig,
  type FailoverConfig,
} from './config.ts'

/** Cordis plugin name. */
export const name = 'dashr-failover'

/** LLM validation and Agent identity stay on the host's service instances. */
export const inject = ['llm', 'agents']

/**
 * The row settings schema: two optional fallback slots, both default "not set".
 *
 * Both fields are volatile (dsh 0.1.7 settings model): the settings General
 * row edits them live through `remote.settings` — the write lands as a
 * profile-layer patch override on THIS row's entry, the runtime rewrites the
 * resolved refs in place, and a recovery chain reads its snapshot without reload.
 */
export const Config = z.object({
  fallback1: z.string().default('').volatile(),
  fallback2: z.string().default('').volatile(),
}) as unknown as z<FailoverConfig>

/**
 * The row config as cordis hands it over post-resolution: volatile fields are
 * live references, not plain strings.
 */
export interface ResolvedFailoverConfig {
  fallback1: string | Volatile<string>
  fallback2: string | Volatile<string>
}

/** Read one field that may be a plain value (tests, defaults) or a live ref (composed row). */
function readSlot(slot: string | Volatile<string>): string {
  if (typeof slot === 'string') return slot
  const value = slot.get()
  return typeof value === 'string' ? value : ''
}

/** Install native failed-turn recovery and the existing settings surface. */
export function installFailover(ctx: Context, config: ResolvedFailoverConfig = defaultFailoverConfig): void {
  ctx.inject(['settings'], child => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
  installRecovery(ctx, () => ({ fallback1: readSlot(config.fallback1), fallback2: readSlot(config.fallback2) }))
}

/** Mount the failover as the row's whole apply (the row config is the chain base). */
export function apply(ctx: Context, config: ResolvedFailoverConfig | undefined): void {
  installFailover(ctx, config ?? defaultFailoverConfig)
}

export default { name, inject, Config, apply }
