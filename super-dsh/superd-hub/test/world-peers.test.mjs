import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { nativeServer } from './native-server.mjs'
import { createWorldPeers } from '../dist/world-peers.js'

async function fixture(run) {
  const source = await nativeServer()
  const destination = await nativeServer()
  const peers = createWorldPeers(destination.ctx.get('connection'))
  try { await run({ source, destination, peers }) } finally {
    await peers.dispose()
    await destination.close()
    await source.close()
  }
}

test('native destination Peer preserves passive policy and destination service realm', () => fixture(async ({ source, destination, peers }) => {
  const caller = source.ctx.get('connection').createPeer({ principal: { kind: 'owner' }, interactions: 'none' })
  const lease = peers.acquire(caller)
  assert.notEqual(lease.peer, caller)
  assert.notEqual(lease.peer, destination.peer)
  assert.deepEqual(lease.peer.principal, caller.principal)
  assert.equal(lease.peer.interactions, 'none')
  assert.equal(lease.peer.ctx.get('webServer').port, destination.server.port)
  assert.notEqual(lease.peer.ctx.get('webServer').port, source.server.port)
  await lease.release()
  assert.equal(lease.peer.signal.aborted, false)
  assert.equal(caller.signal.aborted, false)
  await caller.dispose()
  await peers.dispose()
  assert.equal(lease.peer.signal.aborted, true)
}))

test('native browser identity survives idle carriers without accumulating listeners', () => fixture(async ({ source, peers }) => {
  const before = getEventListeners(source.peer.signal, 'abort').length
  let previous
  for (let i = 0; i < 30; i++) {
    const a = peers.acquire(source.peer), b = peers.acquire(source.peer)
    assert.equal(a.peer, b.peer)
    if (previous !== undefined) assert.equal(a.peer, previous)
    assert.equal(a.peer.interactions, 'answer')
    assert.equal(getEventListeners(source.peer.signal, 'abort').length, before + 1)
    await a.release()
    await a.release()
    assert.equal(b.peer.signal.aborted, false)
    await b.release()
    assert.equal(b.peer.signal.aborted, false)
    assert.equal(getEventListeners(source.peer.signal, 'abort').length, before + 1)
    previous = b.peer
  }
  await source.peer.dispose()
  await peers.dispose()
  assert.equal(previous.signal.aborted, true)
  assert.equal(getEventListeners(source.peer.signal, 'abort').length, before)
}))

test('native caller revocation is isolated and world bridge disposal releases remaining callers', () => fixture(async ({ source, peers }) => {
  const second = source.ctx.get('connection').createPeer({ principal: { kind: 'owner' }, interactions: 'answer' })
  const a = peers.acquire(source.peer), b = peers.acquire(second)
  await source.peer.dispose()
  assert.equal(a.peer.signal.aborted, true)
  assert.equal(b.peer.signal.aborted, false)
  await peers.dispose()
  assert.equal(b.peer.signal.aborted, true)
  assert.equal(second.signal.aborted, false)
  assert.equal(getEventListeners(second.signal, 'abort').length, 0)
  assert.throws(() => peers.acquire(second), /disposed/)
  await Promise.all([a.release(), b.release()])
  await second.dispose()
}))

test('native world unload aborts caller scopes and removes source listeners', () => fixture(async ({ source, destination, peers }) => {
  const before = getEventListeners(source.peer.signal, 'abort').length
  const lease = peers.acquire(source.peer)
  await destination.ctx.fiber.dispose()
  assert.equal(lease.peer.signal.aborted, true)
  assert.equal(getEventListeners(source.peer.signal, 'abort').length, before)
  assert.equal(source.peer.signal.aborted, false)
  await lease.release()
}))

test('native world disposal remains awaitable while asynchronous Peer cleanup is pending', () => fixture(async ({ source, peers }) => {
  const lease = peers.acquire(source.peer)
  const started = Promise.withResolvers(), finish = Promise.withResolvers()
  lease.peer.ctx.effect(() => async () => { started.resolve(); await finish.promise })
  const disposal = peers.dispose()
  try {
    await started.promise
    const released = lease.release()
    assert.equal(lease.release(), released)
    let settled = false
    const shutdown = peers.dispose().then(() => { settled = true })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(settled, false)
    finish.resolve()
    await Promise.all([disposal, released, shutdown])
    assert.equal(settled, true)
  } finally { finish.resolve(); await disposal }
}))

test('native caller identity and scope effects survive completed carriers until caller revocation', () => fixture(async ({ source, peers }) => {
  const first = peers.acquire(source.peer)
  let cleanupCount = 0
  first.peer.ctx.effect(() => () => { cleanupCount++ })
  await first.release()
  assert.equal(first.peer.signal.aborted, false)
  assert.equal(cleanupCount, 0)
  const second = peers.acquire(source.peer)
  assert.equal(second.peer, first.peer)
  await second.release()
  assert.equal(cleanupCount, 0)
  await source.peer.dispose()
  await peers.dispose()
  assert.equal(cleanupCount, 1)
}))
