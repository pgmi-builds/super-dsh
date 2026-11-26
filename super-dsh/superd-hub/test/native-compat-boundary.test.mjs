import test from 'node:test'
import assert from 'node:assert/strict'
import * as admission from '../dist/world-web-server.js'
import { nativeServer } from './native-server.mjs'

test('new native carrier never retries a missing callback Peer through legacy admit', async t => {
  const wire = await nativeServer()
  t.after(() => wire.close())
  assert.equal(typeof admission.admitOwnerRequest, 'function')
  const request = { headers: { host: new URL(wire.origin).host, cookie: wire.cookie } }
  // Connection.admit would accept these credentials. Missing carrier admission
  // still cannot enter a registry-era Hub lane through the old compatibility path.
  assert.equal(wire.ctx.connection.admit(request).peer, wire.peer)
  assert.deepEqual(admission.admitOwnerRequest(wire.ctx, request), { rejection: 401 })
  assert.deepEqual(admission.admitOwnerRequest(undefined, request), { rejection: 401 })
  assert.equal(admission.admitOwnerRequest(undefined, request, wire.peer).peer, wire.peer)
  const guest = wire.ctx.connection.createPeer({ principal: { kind: 'guest' } })
  assert.deepEqual(admission.admitOwnerRequest(wire.ctx, request, guest), { rejection: 403 })
  await wire.peer.dispose()
  assert.deepEqual(admission.admitOwnerRequest(wire.ctx, request, wire.peer), { rejection: 401 })
})
