import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { registerHubRoute } from '../dist/hub-route.js'
import { nativeServer } from './native-server.mjs'

test('revoking the admitting native owner Peer closes active /hub mux and cancels world streams', async t => {
  let streamSignal
  const gateway = {
    async dispatchRpc() { return { ok: true, value: null } },
    openWireStream(_endpoint, _payload, _peer, _uplink, signal) {
      streamSignal = signal
      return (async function* () {
        yield { ready: true }
        if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
      })()
    },
  }
  const wire = await nativeServer(real => registerHubRoute({
    real, gatewayOf: label => label === 'codex' ? { gateway } : undefined,
  }))
  let ws
  t.after(async () => { ws?.terminate(); await wire.close() })
  ws = new WebSocket(`${wire.origin.replace('http:', 'ws:')}/hub/api/remote.mux?agent=codex`, { headers: { cookie: wire.cookie } })
  await once(ws, 'open')
  const item = once(ws, 'message')
  ws.send(JSON.stringify({ type: 'open', streamId: 's1', endpoint: '$events', payload: {} }))
  await item
  assert.equal(streamSignal.aborted, false)

  const closed = once(ws, 'close')
  const cancelled = new Promise(resolve => streamSignal.addEventListener('abort', resolve, { once: true }))
  await wire.peer.dispose()
  assert.equal(wire.peer.signal.aborted, true)
  const denied = await fetch(`${wire.origin}/hub/api/session.list?agent=codex`, { method: 'POST', headers: { cookie: wire.cookie }, body: '{}' })
  assert.equal(denied.status, 401, 'the same native identity is revoked for subsequent admission')
  let timer
  try {
    await Promise.race([
      Promise.all([closed, cancelled]),
      new Promise(resolve => { timer = setTimeout(resolve, 750) }),
    ])
    assert.deepEqual({ socketClosed: ws.readyState === WebSocket.CLOSED, streamCancelled: streamSignal.aborted },
      { socketClosed: true, streamCancelled: true }, 'revocation must retire the active carrier, not only block its next handshake')
  } finally { clearTimeout(timer) }
})
