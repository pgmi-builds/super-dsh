import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'

/** Check native DSH's anonymous root challenge and protected API (rc.3 and alpha.2). */
export async function checkPairLogin(base) {
  const index = await fetch(`${base}/`, { redirect: 'manual', signal: AbortSignal.timeout(10000) })
  await index.body?.cancel()
  assert.equal(index.status, 401, 'native DSH root must challenge anonymous requests with 401; reopen the URL printed by dsh web to sign in')
  const api = await fetch(`${base}/api/session/list`, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'pair-anonymous', method: 'session/list', payload: { args: {} } }),
  })
  await api.body?.cancel()
  assert.equal(api.status, 401, 'protected API must reject anonymous requests with 401')
  return { anonymousIndexStatus: index.status, anonymousApiStatus: api.status }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(await checkPairLogin(process.argv[2])))
}
