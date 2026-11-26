import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { request } from 'node:http'
import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import Registry from '@deepseek-ai/dsh-typert-registry'
import Access from '@deepseek-ai/dsh-api-remote-access'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { WebSocket } from 'ws'
import { nativeServer } from './native-server.mjs'
import { ownWorld } from '../dist/world-lifecycle.js'
import { getTarget } from '../dist/targets.js'
import { registerHubRoute } from '../dist/hub-route.js'
import { WorldWebServer } from '../dist/world-web-server.js'

const initializers = []
class Fixture extends TypertRemoteService {
  constructor(ctx) {
    super(ctx, 'peerFixture')
    this.effects = 0
    this.started = Promise.withResolvers()
    this.finish = Promise.withResolvers()
    for (const initialize of initializers) initialize.call(this)
  }
  ping() { return { effects: ++this.effects } }
  async slow() { this.started.resolve(); await this.finish.promise; return this.ping() }
}
for (const name of ['ping', 'slow']) Remote(Fixture.prototype[name], {
  private: false, static: false, name,
  addInitializer(initialize) { initializers.push(initialize) },
})
async function gateway(ctx) {
  for (const plugin of [Registry, Access, Fixture, Gateway]) await ctx.plugin(plugin).await()
  const off = ctx.typertGateway.registerRemoteEvents(async function* (signal) {
    if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
  }, { home: '/owned-peer-fixture' })
  ctx.effect(() => off)
}
async function boot(options) {
  let world, unmount
  const wire = await nativeServer(async (server, ctx) => {
    await gateway(ctx)
    world = new Context()
    world.provide('webServer', new WorldWebServer('/peer-parity'))
    await world.plugin(Connection, { trustedHosts: [] }).await()
    await gateway(world)
    await ownWorld(ctx, { key: 'peer-parity', label: 'Peer parity' }, async () => world, error => { throw error })
    unmount = registerHubRoute({ real: server, gatewayOf: () => getTarget('peer-parity') })
    return unmount
  }, options)
  return { ...wire, world, unmount: () => unmount() }
}
async function post(wire, method, cookie = wire.cookie, args = {}) {
  const response = await fetch(wire.origin + '/hub/api/' + method + '?agent=peer-parity', {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'parity', method, payload: { args } }),
  })
  return (await response.json()).result
}
async function events(wire, cookie = wire.cookie, path = '/hub/api/remote.mux?agent=peer-parity') {
  const socket = new WebSocket(wire.origin.replace('http:', 'ws:') + path, { headers: { cookie } })
  socket.on('error', () => {})
  await once(socket, 'open')
  const frame = once(socket, 'message')
  socket.send(JSON.stringify({ type: 'open', streamId: 'parity', endpoint: '$events', payload: { args: {} } }))
  return { socket, frame: JSON.parse(String((await frame)[0])) }
}
async function closeSocket(socket) {
  if (socket.readyState === WebSocket.CLOSED) return
  const closed = once(socket, 'close')
  socket.terminate()
  await closed
}

for (const cause of ['world', 'route']) test(`native Hub ${cause} unload closes active mux without revoking its caller`, { timeout: 10000 }, async () => {
  const wire = await boot()
  let socket
  try {
    ({ socket } = await events(wire))
    const closed = once(socket, 'close')
    if (cause === 'world') await wire.world.fiber.dispose()
    else wire.unmount()
    await closed
    assert.equal(wire.peer.signal.aborted, false)
  } finally { if (socket) await closeSocket(socket); await wire.close() }
})

test('passive owner keeps native $events and interaction-result refusal in a foreign world', { timeout: 10000 }, async () => {
  const wire = await boot()
  const passive = wire.ctx.connection.createPeer({ principal: { kind: 'owner' }, interactions: 'none' })
  wire.ctx.connection.authentication.register({ authenticate(req) { if (req.headers.cookie === 'passive=yes') return passive } })
  try {
    for (const path of ['/api/remote.mux', '/hub/api/remote.mux?agent=peer-parity']) {
      const { socket, frame } = await events(wire, 'passive=yes', path)
      await closeSocket(socket)
      assert.equal(frame.error?.code, 'gateway/interactions-forbidden')
    }
    const result = await post(wire, '$events/result', 'passive=yes')
    assert.equal(result.error?.code, 'gateway/interactions-forbidden')
  } finally { await wire.close() }
})

test('interactive callers share only their own destination Peer across mux and result RPC', { timeout: 10000 }, async () => {
  const wire = await boot()
  const other = wire.ctx.connection.createPeer({ principal: { kind: 'owner' }, interactions: 'answer' })
  wire.ctx.connection.authentication.register({ authenticate(req) { if (req.headers.cookie === 'other=yes') return other } })
  const sockets = []
  try {
    const first = await events(wire), second = await events(wire, 'other=yes')
    sockets.push(first.socket, second.socket)
    assert.equal(first.frame.value?.type, 'ready')
    assert.equal(second.frame.value?.type, 'ready')
    assert.notEqual(first.frame.value.clientId, second.frame.value.clientId)
    // A nonexistent event is harmless; native ownership is checked before lookup.
    const args = { clientId: first.frame.value.clientId, eventId: 'absent', outcome: { kind: 'next' } }
    const own = await post(wire, '$events/result', wire.cookie, args)
    assert.notEqual(own.error?.code, 'gateway/interactions-forbidden')
    const foreign = await post(wire, '$events/result', 'other=yes', args)
    assert.equal(foreign.error?.code, 'gateway/interactions-forbidden')
    const closed = once(first.socket, 'close')
    await wire.peer.dispose()
    await closed
    assert.equal(second.socket.readyState, WebSocket.OPEN)
    assert.equal((await post(wire, 'peerFixture/ping', 'other=yes')).ok, true)
  } finally { await Promise.all(sockets.map(closeSocket)); await wire.close() }
})

for (const hub of [false, true]) test(`${hub ? 'Hub' : 'native'} rejects revocation during HTTP buffering before dispatch`, { timeout: 10000 }, async () => {
  const admitted = Promise.withResolvers()
  const wire = await boot({ onAuthenticate() { admitted.resolve() } })
  try {
    const body = JSON.stringify({ type: 'client-request', rpcId: 'partial', method: 'peerFixture/ping', payload: { args: {} } })
    const response = Promise.withResolvers()
    const path = hub ? '/hub/api/peerFixture/ping?agent=peer-parity' : '/api/peerFixture/ping'
    const req = request(wire.origin + path, { method: 'POST', headers: { cookie: wire.cookie, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, res => {
      let text = ''
      res.on('data', chunk => { text += chunk })
      res.on('end', () => response.resolve(JSON.parse(text)))
    })
    req.on('error', response.reject)
    req.write(body.slice(0, 1))
    await admitted.promise
    await wire.peer.dispose()
    assert.equal(wire.world.peerFixture.effects, 0)
    req.end(body.slice(1))
    assert.equal((await response.promise).result.error?.code, 'gateway/peer-disposed')
    assert.equal(wire.world.peerFixture.effects, 0)
    assert.equal(wire.ctx.peerFixture.effects, 0)
  } finally { await wire.close() }
})

test('already-started foreign unary operation completes after caller revocation', { timeout: 10000 }, async () => {
  const wire = await boot()
  try {
    const pending = post(wire, 'peerFixture/slow')
    await wire.world.peerFixture.started.promise
    await wire.peer.dispose()
    wire.world.peerFixture.finish.resolve()
    assert.deepEqual(await pending, { ok: true, value: { effects: 1 } })
  } finally { wire.world.peerFixture.finish.resolve(); await wire.close() }
})
