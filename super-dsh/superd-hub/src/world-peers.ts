import type { HostConnectionHandle, PeerScope } from '@deepseek-ai/dsh-client-connection'

/** One carrier's reference to its caller's destination-owned native Peer. */
export interface WorldPeerLease {
  readonly peer: PeerScope
  release(): Promise<void>
}

/** Preserve each native caller identity until source revocation or world disposal. */
export function createWorldPeers(connection: Pick<HostConnectionHandle, 'createPeer'>) {
  const entries = new Map<PeerScope, { peer: PeerScope; release(): Promise<void>; dispose(): Promise<void> }>()
  const pendingDisposals = new Set<Promise<void>>()
  let closed = false
  return {
    acquire(source: PeerScope): WorldPeerLease {
      if (closed) throw new Error('world Peer mapping is disposed')
      let entry = entries.get(source)
      if (entry === undefined) {
        const peer = connection.createPeer({ principal: source.principal, interactions: source.interactions })
        let disposal: Promise<void> | undefined
        const detach = () => {
          source.signal.removeEventListener('abort', revoke)
          peer.signal.removeEventListener('abort', detach)
          if (entries.get(source)?.peer === peer) entries.delete(source)
        }
        const dispose = () => {
          if (disposal !== undefined) return disposal
          detach()
          const result = peer.dispose()
          disposal = result
          pendingDisposals.add(result)
          const settled = () => { pendingDisposals.delete(result) }
          void result.then(settled, settled)
          return result
        }
        const revoke = () => { void dispose().catch(() => undefined) }
        entry = { peer, release: () => disposal ?? Promise.resolve(), dispose }
        entries.set(source, entry)
        source.signal.addEventListener('abort', revoke, { once: true })
        peer.signal.addEventListener('abort', detach, { once: true })
        if (source.signal.aborted) revoke()
      }
      return { peer: entry.peer, release: entry.release }
    },
    async dispose(): Promise<void> {
      closed = true
      await Promise.all([...entries.values()].map(entry => entry.dispose()).concat([...pendingDisposals]))
    },
  }
}
