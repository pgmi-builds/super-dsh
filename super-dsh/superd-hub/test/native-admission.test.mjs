import test from 'node:test'
import assert from 'node:assert/strict'
import { ownerPeerRejection } from '../dist/world-web-server.js'
import { registerPtyExecutor } from '../dist/exec-pty-rpc.js'
import { registerRemoteFileRpc } from '../dist/remote-file-rpc.js'

const peer = kind => ({ principal: { kind }, signal: new AbortController().signal })

test('owner boundary rejects absent, revoked and non-owner principals', () => {
  assert.equal(ownerPeerRejection(undefined), 401)
  assert.equal(ownerPeerRejection({ ...peer('owner'), signal: AbortSignal.abort() }), 401)
  assert.equal(ownerPeerRejection(peer('browser')), 403)
  assert.equal(ownerPeerRejection(peer('owner')), undefined)
})

for (const [name, register] of [['PTY', registerPtyExecutor], ['binary files', registerRemoteFileRpc]]) {
  test(`${name} upgrades require native admission and never promote a non-owner`, async () => {
    let route
    const off = await register({ registerUpgrade(value) { route = value; return () => {} } }, {})
    try {
      assert.equal(route.auth, 'required')
      for (const [admitted, code] of [[undefined,401], [peer('browser'),403], [{...peer('owner'),signal:AbortSignal.abort()},401]]) {
        let answer = ''
        const socket = { write(data) { answer += data }, end(data) { answer += data }, destroy() {} }
        await route.handler({url:route.path}, socket, Buffer.alloc(0), admitted)
        assert.match(answer, new RegExp(`^HTTP/1.1 ${code} `))
      }
    } finally { await off() }
  })
}
