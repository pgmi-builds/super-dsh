import type { Context } from '@deepseek-ai/cordis'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import { LlmError, type MessageId } from '@deepseek-ai/dsh-llm'
import type { Session, SessionSeq, TurnEndReason } from '@deepseek-ai/dsh-session'
import { fallbackRoutes, splitRoute, FAILOVER_TRIGGER_CODES, FAILOVER_FAST_CODES, type FailoverConfig } from './config.ts'
import { chainFromSource, recoveryMessages, sameSelection, type Chain } from './context.ts'

interface Failure { turn: number; selection: ModelSelection; code: string }
interface State {
  agent: Agent
  chain?: Chain
  pending?: Failure
  ending?: { turn: number; seq: SessionSeq; reason: TurnEndReason }
  selected?: ModelSelection
  ownSelection?: ModelSelection
  job?: AbortController
  ownedMessages: MessageId[]
  blockedTurn?: number
  activeTurn?: number
  admitted: boolean
}

export function installRecovery(ctx: Context, readConfig: () => FailoverConfig): void {
  const llm = ctx.llm
  const registry = ctx.agents
  const lifetime = new AbortController()
  const states = new Map<Agent, State>()
  const logger = ctx.logger('llm-failover')

  function hydrate(agent: Agent): Chain | undefined {
    const events = agent.session.snapshotEvents()
    for (let i = events.length - 1; i >= 0; i--) {
      const event = events[i]!
      if (event.type === 'model/selection') return
      const messages = event.type === 'user/message' ? [event.data]
        : event.type === 'agent/inbox/spliced' ? [...event.data.inserted].reverse() : []
      for (const message of messages) {
        if (message.source.kind === 'user' && event.type === 'user/message') return
        const chain = chainFromSource(message.source)
        if (chain) return sameSelection(agent.model.current(), chain.active) ? chain : undefined
      }
    }
  }
  function state(agent: Agent): State {
    let s = states.get(agent)
    if (!s) {
      const events = agent.session.snapshotEvents()
      const start = events.findLast(e => e.type === 'turn/start')
      const chain = hydrate(agent)
      const activeTurn = chain && start?.data.turn === chain.turn ? chain.turn : undefined
      const previous = agent.session.requestHeader()
      const selected = activeTurn !== undefined ? chain!.active
        : previous ? {
          provider: previous.config.provider, model: previous.config.model,
          ...(previous.adapterDefaults?.reasoningEffort || previous.config.reasoningEffort === undefined
            ? {} : { reasoningEffort: previous.config.reasoningEffort }),
        } : agent.model.current()
      s = { agent, chain, activeTurn, ownedMessages: [], selected,
        admitted: activeTurn !== undefined || events.some(e => e.type === 'user/message' && (!start || e.seq > start.seq)
          && (e.data.source.kind === 'user' || (e.data.source.kind === 'retry' && e.data.content.length === 0))),
      }
      states.set(agent, s)
    }
    return s
  }
  function choose(s: State, selection: ModelSelection): void {
    s.ownSelection = selection
    try { s.agent.model.select(selection) } finally { s.ownSelection = undefined }
  }
  function restore(s: State): void {
    const chain = s.chain
    if (chain && sameSelection(s.agent.model.current(), chain.active) && registry.get(s.agent.id) === s.agent) {
      choose(s, chain.primary)
    }
    s.chain = undefined
    s.activeTurn = undefined
  }
  function cleanOwned(s: State): void {
    for (const id of s.ownedMessages.splice(0)) s.agent.inbox.remove(id)
  }
  function routes(primary: ModelSelection): Chain['routes'] {
    const seen = new Set([`${primary.provider}/${primary.model}`])
    return fallbackRoutes(readConfig()).flatMap(value => {
      const route = splitRoute(value.trim())
      if (!route) return []
      const key = `${route.provider}/${route.model}`
      if (seen.has(key)) return []
      seen.add(key)
      return [route]
    })
  }
  function humanPending(agent: Agent): boolean {
    return agent.inbox.nextTurn.length > 0 || agent.inbox.nextStep.some(m => m.source.kind === 'user')
  }
  function process(s: State): void {
    if (lifetime.signal.aborted || s.job || s.agent.status !== 'idle' || registry.get(s.agent.id) !== s.agent) return
    const { pending, ending } = s
    if (!pending) {
      if (s.chain && ending && ending.turn === s.activeTurn) restore(s)
      return
    }
    if (!ending || ending.turn !== pending.turn || ending.reason.kind !== 'error') return
    s.pending = undefined
    if (humanPending(s.agent) || !sameSelection(s.agent.model.current(), pending.selection)) return
    if (!s.chain) s.chain = { id: `${s.agent.id}:${ending.seq}`, primary: pending.selection, routes: routes(pending.selection), next: 0, active: pending.selection, turn: pending.turn }
    if (s.chain.next >= s.chain.routes.length) { restore(s); return }
    const chain = s.chain
    const job = new AbortController()
    s.job = job
    const expected = s.agent.model.current()
    const run = async (signal: AbortSignal) => {
      const fused = AbortSignal.any([signal, lifetime.signal, job.signal])
      const valid = () => {
        fused.throwIfAborted()
        if (humanPending(s.agent) || !expected || !sameSelection(s.agent.model.current(), s.chain?.active ?? expected)) throw new Error('recovery superseded')
      }
      while (chain.next < chain.routes.length) {
        const target = chain.routes[chain.next++]!
        try { await llm.resolveCallConfig(target, fused) }
        catch (error) {
          fused.throwIfAborted()
          logger.warn('llm-failover: fallback route %s/%s is unavailable; checking the next configured route', target.provider, target.model)
          continue
        }
        valid()
        const recoveryId = `${chain.id}:${ending.seq}:${chain.next}`
        chain.active = target
        chain.turn = pending.turn + 1
        const messages = recoveryMessages(chain, recoveryId, { ...pending.selection, code: pending.code })
        s.ownedMessages = [messages.notice.id, messages.trigger.id]
        choose(s, target)
        valid()
        s.agent.inject(messages.notice)
        valid()
        s.agent.followup(messages.trigger)
        fused.throwIfAborted()
        s.ownedMessages = []
        return
      }
      restore(s)
    }
    let operation: Promise<void>
    try { operation = s.agent.runMaintenance(run) }
    catch {
      // Another maintenance owner has priority. Its cancellation is not an
      // observable public event, so scheduling a delayed retry could revive
      // work after the user stopped that owner. Leave the failure visible.
      s.job = undefined
      s.pending = undefined
      return
    }
    void operation.catch(() => {
      cleanOwned(s)
      restore(s)
    }).finally(() => { s.job = undefined; process(s) })
  }

  ctx.on('agent/request-error', (payload, next) => {
    const { agent, failure } = payload
    const s = state(agent)
    const current = agent.model.current()
    const hasNext = s.chain ? s.chain.next < s.chain.routes.length : current && routes(current).length > 0
    if (FAILOVER_FAST_CODES[failure.code] && hasNext) return Promise.resolve(undefined)
    return next()
  }, { prepend: true })
  ctx.on('agent/inbox/claimed', ({ agent, message, turn }) => {
    const s = state(agent)
    if (message.source.kind === 'user') {
      s.job?.abort(); s.pending = undefined; restore(s); s.blockedTurn = undefined
    } else {
      const chain = chainFromSource(message.source)
      if (chain) { s.chain = chain; s.activeTurn = turn; s.admitted = true }
    }
    const current = agent.model.current()
    s.selected = current ? { ...current } : undefined
  })
  ctx.on('agent/pre-step', ({ agent, modelSelection }, next) => {
    state(agent).selected = { ...modelSelection }
    return next()
  })
  ctx.on('agent/error', ({ agent, turn, error }) => {
    const s = state(agent)
    if (!(error instanceof LlmError) || !FAILOVER_TRIGGER_CODES[error.code] || s.blockedTurn === turn || !s.admitted) return
    const selected = s.selected ?? agent.model.current()
    if (!selected || !sameSelection(agent.model.current(), selected)) return
    s.pending = { turn, selection: { ...selected }, code: error.code }
  })
  ctx.on('session/event', (session: Session, event) => {
    const agent = registry.get(session.id)
    if (!agent || agent.session !== session) return
    const s = state(agent)
    if (event.type === 'turn/start') s.admitted = s.chain?.turn === event.data.turn
    if (event.type === 'user/message' && (event.data.source.kind === 'user'
      || (event.data.source.kind === 'retry' && event.data.content.length === 0))) s.admitted = true
    if (event.type === 'turn/end') s.ending = { ...event.data, seq: event.seq }
    if (event.type === 'model/selection') {
      if (s.ownSelection && sameSelection(event.data, s.ownSelection)) return
      s.pending = undefined; s.chain = undefined; s.job?.abort()
      s.blockedTurn = s.ending ? s.ending.turn + 1 : 1
    }
  })
  ctx.on('agent/status', ({ agent, status }) => { if (status === 'idle') process(state(agent)) })
  ctx.on('agent/disposed', ({ agent }) => { states.get(agent)?.job?.abort(); states.delete(agent) })
  ctx.effect(() => () => {
    lifetime.abort()
    for (const s of states.values()) {
      s.pending = undefined; s.job?.abort()
      try { cleanOwned(s); if (s.agent.status === 'idle') restore(s) } catch { /* The Agent or Session may already be disposed. */ }
    }
    states.clear()
  })
}
