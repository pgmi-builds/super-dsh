// Dual-world isolation through the SOLE entry (AW-B DL10 → path-separation
// T-C): two foreign agents behind the /hub family must not step on each
// other, and a wrong sessionId must be answered by exactly the addressed
// world — never by probing the others (no server-side selection anywhere;
// the `?agent=` demux key is the only routing key).
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHubRoute } from '../dist/hub-route.js'
import { registerForeignTarget, unregisterForeignTarget, getTarget } from '../dist/targets.js'
import { createOwnershipIndex } from '../dist/ownership.js'
import { nativeServer } from './native-server.mjs'

async function nativeReal(t) {
  const b = await nativeServer()
  t.after(() => b.close())
  return { register: b.server.register.bind(b.server), registerUpgrade: b.server.registerUpgrade.bind(b.server), origin: b.origin, cookie: b.cookie }
}

function world(key, calls) {
  return {
    async dispatchRpc(endpoint, payload) {
      calls.push(`${key}:${endpoint}`)
      if (endpoint === 'session.resume' && payload?.sessionId === 'nope') {
        return { ok: false, error: { code: 'session/not-found', message: 'no such session' } }
      }
      return { ok: true, value: `${key}:${endpoint}` }
    },
    openWireStream() { return (async function*() { })() },
  }
}

/** One actual native-admitted HTTP request through the family. */
async function call(real, agent, url, body) {
  const sep = url.includes('?') ? '&' : '?'
  const response = await fetch(`${real.origin}${url}${sep}agent=${agent}`, {
    method: 'POST', headers: { cookie: real.cookie, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  return { status: response.status, body: await response.json() }
}

function envelope(rpcId, method, payload) {
  return { type: 'client-request', rpcId, method, payload }
}

/** Stand up the family with both worlds registered (the sole-entry shape). */
function hub(real, worlds) {
  for (const [key, gateway] of Object.entries(worlds)) registerForeignTarget({ key, gateway })
  return registerHubRoute({
    real,
    // The LIVE registry, exactly like gateway.ts — target retirement is
    // observable through the family.
    gatewayOf: (label) => { const t = getTarget(label); return t === undefined ? undefined : { gateway: t.gateway, peer: t.peer } },
  })
}

test('two worlds behind /hub keep separate call ledgers under interleaved traffic', async t => {
  const real = await nativeReal(t)
  const ompCalls = []
  const codexCalls = []
  const disposeHub = hub(real, { omp: world('omp', ompCalls), codex: world('codex', codexCalls) })

  await call(real, 'omp', '/hub/api/session.list', envelope('r1', 'session.list', {}))
  await call(real, 'codex', '/hub/api/session.list', envelope('r2', 'session.list', {}))
  await call(real, 'omp', '/hub/api/session.list', envelope('r3', 'session.list', {}))

  assert.deepEqual(ompCalls, ['omp:session.list', 'omp:session.list'])
  assert.deepEqual(codexCalls, ['codex:session.list'])
  disposeHub()
  unregisterForeignTarget('omp')
  unregisterForeignTarget('codex')
})

test('a wrong sessionId is answered once by the addressed world and probes nothing else', async t => {
  const real = await nativeReal(t)
  const ompCalls = []
  const codexCalls = []
  const disposeHub = hub(real, { omp: world('omp', ompCalls), codex: world('codex', codexCalls) })

  const result = await call(real, 'omp', '/hub/api/session.resume', envelope('r4', 'session.resume', { sessionId: 'nope' }))
  assert.equal(result.status, 200)
  assert.deepEqual(result.body.result, { ok: false, error: { code: 'session/not-found', message: 'no such session' } })
  assert.deepEqual(ompCalls, ['omp:session.resume'])
  assert.deepEqual(codexCalls, [], 'the other world is never asked')

  const ownership = createOwnershipIndex(async () => [])
  assert.equal(await ownership.resolve('nope'), undefined)
  assert.deepEqual(ompCalls, ['omp:session.resume'], 'an ownership miss dispatches nothing')
  assert.deepEqual(codexCalls, [])
  disposeHub()
  unregisterForeignTarget('omp')
  unregisterForeignTarget('codex')
})

test('an ownership hit routes to the owning world without touching the other', async t => {
  const real = await nativeReal(t)
  const ompCalls = []
  const codexCalls = []
  const disposeHub = hub(real, { omp: world('omp', ompCalls), codex: world('codex', codexCalls) })
  const ownership = createOwnershipIndex(async () => [{ sessionId: 's1', key: 'codex' }])

  const key = await ownership.resolve('s1')
  assert.equal(key, 'codex')
  assert.deepEqual(ompCalls, [])
  await call(real, 'codex', '/hub/api/session.list', envelope('r5', 'session.list', {}))
  assert.deepEqual(ompCalls, [], 'the non-owning world stays untouched')
  assert.deepEqual(codexCalls, ['codex:session.list'])
  disposeHub()
  unregisterForeignTarget('omp')
  unregisterForeignTarget('codex')
})

test('retiring one target leaves the other serving through the same family', async t => {
  const real = await nativeReal(t)
  const ompCalls = []
  const codexCalls = []
  const disposeHub = hub(real, { omp: world('omp', ompCalls), codex: world('codex', codexCalls) })

  unregisterForeignTarget('omp')
  const gone = await call(real, 'omp', '/hub/api/session.list', envelope('r7', 'session.list', {}))
  assert.equal(gone.status, 404)
  assert.deepEqual(gone.body, { error: 'unknown-agent', label: 'omp' })

  await call(real, 'codex', '/hub/api/session.list', envelope('r6', 'session.list', {}))
  assert.deepEqual(ompCalls, [])
  assert.deepEqual(codexCalls, ['codex:session.list'])
  disposeHub()
  unregisterForeignTarget('codex')
})
