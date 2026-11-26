/**
 * The hub-owned `/hub` route family (native UI fusion, plan Task 2).
 *
 * ONE prefix route + ONE upgrade route on ctx0's webServer (design ratified
 * 2026-09-26): every FOREIGN-agent request funnels into this family and the
 * demux key rides the query (`?agent=<label>`) instead of the path. The
 * native `/api` surface is never touched — this family is the only seam. It
 * registers unconditionally (authorize-gated, inert until a request carries a
 * registered foreign label); the fusion feature flag never gates server route
 * registration.
 *
 * Semantics per request:
 *  - `?agent=<label>` with a registered gateway → the request is consumed and
 *    forwarded to that world: envelope POST → `dispatchRpc`, non-envelope
 *    GET/HEAD → the world's published `/api` fetch handler, WS upgrade → a
 *    `WorldMuxServer` bound to that gateway. The demux key is CONSUMED, so
 *    the world sees exactly the URL its native page would have sent
 *    (`/hub/api/x?agent=o&p=1` → world `/api/x?p=1`).
 *  - no `agent` param or `agent=native` → 404 JSON: the family serves foreign
 *    traffic only; native belongs to `/api`.
 *  - unknown / not-yet-spawned label → 404 JSON `{error:'unknown-agent',
 *    label}` — silent degradation, never a locked page.
 *
 * The real WebServer applies its required-auth policy and the composed source
 * fence before dispatch. The hub additionally requires a live OWNER Peer before
 * mapping into a world's owner identity; a non-owner can never be promoted.
 * Forwarding reuses the carrier kernel; this module only gates and demuxes.
 *
 * Mux lifecycle (review round 1): each accepted upgrade constructs ONE
 * `WorldMuxServer`, which roots a heartbeat interval and a per-connection
 * WebSocketServer — resources that would otherwise outlive the client forever
 * (one 2s no-op timer per reconnect). The mux is therefore CLOSED the moment
 * its socket dies: close-on-disconnect. The carrier's shared-mux-per-mount
 * shape does not transfer (the hub rebinds per respawn); close-on-disconnect
 * does.
 */
import { forwardApiCall, worldMuxOf, writeJson, type CarrierGatewayFace } from './carrier.js'
import { stripLabelFromUrl, admitOwnerRequest, type AdmittedPeer, type AdmissionContext, type RealWebServerFace, type WorldRequest, type WorldResponse } from './world-web-server.js'
import type { ForeignTarget } from './targets.js'

/** The mount prefix the family owns. */
export const HUB_MOUNT_PATH = '/hub'

/** The WebSocket upgrade path (upstream matches upgrades by pathname, so `?agent=` rides along). */
export const HUB_MUX_PATH = '/hub/api/remote.mux'

/** Options for registering the family on one (real) webServer. */
export interface HubRouteOptions {
  /** The ctx0 webServer the family registers on. */
  real: RealWebServerFace
  /** Native host context; only legacy carriers need explicit admission. */
  admissionContext?: AdmissionContext
  /** Authentication and Host/Origin admission belong to the real WebServer. */
  /** The live target (gateway + owner peer) of a registered label, or undefined (unknown / not yet spawned). */
  gatewayOf(label: string): { gateway: CarrierGatewayFace } & Pick<ForeignTarget, 'peer' | 'acquirePeer'> | undefined
}

/** The demux key of one family request; absent or empty means "not foreign-addressed". */
function agentOf(req: WorldRequest): string | undefined {
  const url = new URL(req.url ?? '/', 'http://dsh.internal')
  const value = url.searchParams.get('agent')
  return value === null || value === '' ? undefined : value
}

/**
 * The world-relative URL for one family request: the `/hub` mount prefix
 * stripped (same translation the `/<label>` mounts apply) and the demux key
 * removed with byte-preserving query surgery — every other parameter keeps
 * its original order and encoding.
 */
function worldUrlOf(url: string | undefined): string {
  const raw = stripLabelFromUrl(url, HUB_MOUNT_PATH)
  const queryAt = raw.indexOf('?')
  if (queryAt === -1) return raw
  const kept = raw.slice(queryAt + 1).split('&').filter((pair) => {
    if (pair === '') return false
    const eq = pair.indexOf('=')
    return (eq === -1 ? pair : pair.slice(0, eq)) !== 'agent'
  })
  return kept.length === 0 ? raw.slice(0, queryAt) : `${raw.slice(0, queryAt)}?${kept.join('&')}`
}

/** Reason phrases for the raw-socket upgrade rejections this family writes. */
const REASON_PHRASE: Record<number, string> = { 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found' }

/** Reject an upgrade on the raw socket (no ws ownership transfer). */
function rejectUpgrade(socket: unknown, status: number, body: string, contentType: string): void {
  const writable = socket as { write?: (chunk: string) => unknown; destroy?: () => void }
  writable.write?.(
    `HTTP/1.1 ${status} ${REASON_PHRASE[status] ?? 'Rejected'}\r\n`
    + 'Connection: close\r\n'
    + `Content-Type: ${contentType}\r\n`
    + `Content-Length: ${String(Buffer.byteLength(body, 'utf8'))}\r\n\r\n`
    + body,
  )
  writable.destroy?.()
}


/** One shared 404 answer shape for family-level demux misses. */
function answer404(res: WorldResponse, body: Record<string, unknown>): void {
  writeJson(res, 404, JSON.stringify(body))
}

/**
 * Register the family on ctx0's webServer.
 * @param options - see {@link HubRouteOptions}.
 * @returns the disposer unregistering both routes.
 */
export function registerHubRoute(options: HubRouteOptions): () => void {
  const activeUpgrades = new Set<() => void>()
  const activeRequests = new Set<() => Promise<void>>()
  const handleRequest = async (req: WorldRequest, res: WorldResponse, admittedPeer?: AdmittedPeer): Promise<void> => {
    const admission = admitOwnerRequest(options.admissionContext, req, admittedPeer)
    if ('rejection' in admission) {
      const rejection = admission.rejection
      writeJson(res, rejection, JSON.stringify({ error: rejection === 401 ? 'unauthorized' : rejection === 403 ? 'forbidden' : 'unavailable' }))
      return
    }
    const agent = agentOf(req)
    if (agent === undefined || agent === 'native') {
      answer404(res, {
        error: 'foreign-only',
        message: 'the /hub family serves ?agent=<label> foreign traffic only; native belongs to /api',
      })
      return
    }
    const target = options.gatewayOf(agent)
    if (target === undefined) {
      answer404(res, { error: 'unknown-agent', label: agent })
      return
    }
    // Consume the family plumbing: the kernel forwards a native-shaped URL
    // (the kernel carries the same fence face as the carrier's own kernel).
    req.url = worldUrlOf(req.url)
    const lease = target.acquirePeer?.(admission.peer)
    const release = async () => {
      activeRequests.delete(release)
      await lease?.release()
    }
    activeRequests.add(release)
    try {
      await forwardApiCall({ gateway: target.gateway, peer: lease?.peer, admissionSignal: admission.peer.signal, label: agent, mountPath: HUB_MOUNT_PATH }, req, res)
    } finally { await release() }
  }

  const handleUpgrade = (req: WorldRequest, socket: import('node:stream').Duplex, head: Buffer, admittedPeer?: AdmittedPeer): void => {
    const admission = admitOwnerRequest(options.admissionContext, req, admittedPeer)
    if ('rejection' in admission) {
      const rejection = admission.rejection
      rejectUpgrade(socket, rejection, JSON.stringify({ error: rejection === 401 ? 'unauthorized' : rejection === 403 ? 'forbidden' : 'unavailable' }), 'application/json')
      return
    }
    const agent = agentOf(req)
    if (agent === undefined || agent === 'native') {
      rejectUpgrade(socket, 404, JSON.stringify({ error: 'foreign-only' }), 'application/json')
      return
    }
    const target = options.gatewayOf(agent)
    if (target === undefined) {
      rejectUpgrade(socket, 404, JSON.stringify({ error: 'unknown-agent', label: agent }), 'application/json')
      return
    }
    // One mux per accepted connection: the binding resolves at upgrade time,
    // so a respawned world is addressed by its CURRENT gateway. The mux roots
    // a heartbeat interval and a per-connection WebSocketServer; on socket
    // close it must be CLOSED (world-mux clears the heartbeat only in close),
    // or every reconnect leaks the timer plus the mux graph forever.
    const lease = target.acquirePeer?.(admission.peer)
    const mux = worldMuxOf(target.gateway, lease?.peer)
    const admissionSignal = admission.peer.signal
    const destinationSignal = lease?.peer.signal
    let closed = false
    const closeMux = () => {
      if (closed) return
      closed = true
      admissionSignal.removeEventListener('abort', revoke)
      destinationSignal?.removeEventListener('abort', revoke)
      activeUpgrades.delete(revoke)
      void mux.close().finally(() => lease?.release()).catch(() => undefined)
    }
    const revoke = () => {
      socket.destroy()
      closeMux()
    }
    activeUpgrades.add(revoke)
    socket.once('close', closeMux)
    admissionSignal.addEventListener('abort', revoke, { once: true })
    destinationSignal?.addEventListener('abort', revoke, { once: true })
    // Revocation can race admission and handler dispatch. Never leave an old
    // owner's socket speaking through the independently live world Peer.
    if (admissionSignal.aborted || destinationSignal?.aborted) {
      revoke()
      return
    }
    void mux.handleUpgrade(req, socket, head).catch(revoke)
  }

  const disposers: Array<() => void> = [
    options.real.register({ kind: 'prefix', path: HUB_MOUNT_PATH, auth: 'required', handler: handleRequest }),
    options.real.registerUpgrade({ path: HUB_MUX_PATH, auth: 'required', handler: handleUpgrade }),
  ]
  return () => {
    for (const revoke of activeUpgrades) revoke()
    for (const release of activeRequests) void release().catch(() => undefined)
    for (const dispose of disposers.splice(0).reverse()) {
      try {
        dispose()
      } catch {
        // teardown must not throw
      }
    }
  }
}
