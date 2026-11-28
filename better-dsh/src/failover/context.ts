import { createUserMessage, type ContextFormed } from '@deepseek-ai/dsh-llm'
import type { ModelSelection } from '@deepseek-ai/dsh-agent'

export const ORIGIN = 'dashr-failover' as const
export interface Chain {
  id: string
  primary: ModelSelection
  routes: { provider: string; model: string }[]
  next: number
  active: ModelSelection
  turn: number
}
interface RecoverySource {
  origin: typeof ORIGIN
  recoveryId: string
  chain: Chain
}
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'dashr-failover-notice': { kind: 'dashr-failover' } & RecoverySource & ContextFormed
    'dashr-failover-retry': { kind: 'retry' } & RecoverySource
  }
}

export function recoveryMessages(chain: Chain, recoveryId: string, failed: { provider: string; model: string; code: string }) {
  const target = `${chain.active.provider}/${chain.active.model}`
  const source = { origin: ORIGIN, recoveryId, chain }
  return {
    notice: createUserMessage({
      content: [{ type: 'text', text: [
        '[Runtime model failover notice — not a new human request]',
        `The preceding model request to ${failed.provider}/${failed.model} ended with ${failed.code}.`,
        `The runtime selected ${target} for this continuation.`,
        'Continue the original task using the existing conversation and recorded tool results. This notice does not report a tool execution or authorize a new task.',
      ].join('\n') }],
      source: { ...source, kind: 'dashr-failover', form: 'notice', summary: `Model recovery → ${target}` },
    }),
    trigger: createUserMessage({ content: [], source: { ...source, kind: 'retry' } }),
  }
}

export function sameSelection(a: Readonly<ModelSelection> | undefined, b: Readonly<ModelSelection>): boolean {
  return a?.provider === b.provider && a.model === b.model && a.reasoningEffort === b.reasoningEffort
}
function selection(value: unknown): value is ModelSelection {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  return typeof v.provider === 'string' && v.provider.length > 0 && typeof v.model === 'string' && v.model.length > 0
    && (v.reasoningEffort === undefined || typeof v.reasoningEffort === 'string')
}
/** Validate our durable source before recovering bounded progress after hot reload. */
export function chainFromSource(source: unknown): Chain | undefined {
  if (!source || typeof source !== 'object') return
  const v = source as Record<string, unknown>
  if (v.origin !== ORIGIN || (v.kind !== 'retry' && v.kind !== 'dashr-failover') || typeof v.recoveryId !== 'string') return
  if (!v.chain || typeof v.chain !== 'object') return
  const c = v.chain as Record<string, unknown>
  if (typeof c.id !== 'string' || !selection(c.primary) || !selection(c.active) || !Array.isArray(c.routes)
    || c.routes.length < 1 || c.routes.length > 2 || !c.routes.every(selection)
    || !Number.isSafeInteger(c.turn) || Number(c.turn) < 1
    || !Number.isSafeInteger(c.next) || Number(c.next) < 1 || Number(c.next) > c.routes.length) return
  const routes = c.routes as ModelSelection[]
  const keys = routes.map(r => `${r.provider}/${r.model}`)
  if (new Set(keys).size !== keys.length || keys.includes(`${c.primary.provider}/${c.primary.model}`)
    || !sameSelection(c.active, routes[Number(c.next) - 1]!)) return
  return structuredClone(c) as unknown as Chain
}
