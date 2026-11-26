import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { checkPairLogin } from './check-pair-login.mjs'

// HTTP contract fixtures only; no DSH launcher, credentials, or live test home.
async function withServer({ indexStatus = 401, apiStatus = 401, indexBody = 'dsh web authentication required; reopen the URL printed by dsh web.\n', redirectPath }, run) {
  const requests = []
  const server = createServer((request, response) => {
    requests.push({ method: request.method, url: request.url, cookie: request.headers.cookie, authorization: request.headers.authorization })
    if (request.url === '/') {
      response.writeHead(indexStatus, redirectPath ? { location: redirectPath } : {})
      response.end(indexBody)
    } else if (request.url === '/api/session/list') {
      response.writeHead(apiStatus, redirectPath ? { location: redirectPath } : {})
      response.end('{}')
    } else if (request.url === '/challenge') {
      response.writeHead(401)
      response.end('unauthorized')
    } else {
      response.writeHead(404)
      response.end()
    }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try { await run(`http://127.0.0.1:${server.address().port}`, requests) }
  finally { await new Promise(resolve => server.close(resolve)) }
}

test('native DSH root and protected API both reject anonymous requests', { timeout: 5000 }, async () => {
  await withServer({}, async (base, requests) => {
    assert.deepEqual(await checkPairLogin(base), { anonymousIndexStatus: 401, anonymousApiStatus: 401 })
    assert.deepEqual(requests, [
      { method: 'GET', url: '/', cookie: undefined, authorization: undefined },
      { method: 'POST', url: '/api/session/list', cookie: undefined, authorization: undefined },
    ])
  })
})
test('native root challenge does not excuse an unprotected API', { timeout: 5000 }, async () => {
  await withServer({ apiStatus: 200 }, base => assert.rejects(checkPairLogin(base), /protected API.*401/))
})
test('removed password form is not a native authentication challenge', { timeout: 5000 }, async () => {
  await withServer({ indexStatus: 200, indexBody: '<form><input name="password" type="password"></form>' },
    base => assert.rejects(checkPairLogin(base), /native DSH root.*401/))
})
for (const status of [200, 403, 404, 500]) {
  test(`rejects root status ${status} instead of a native challenge`, { timeout: 5000 }, async () => {
    await withServer({ indexStatus: status }, base => assert.rejects(checkPairLogin(base), /native DSH root.*401/))
  })
}
for (const target of ['root', 'API']) {
  test(`does not follow a ${target} redirect into an unrelated 401`, { timeout: 5000 }, async () => {
    const statuses = target === 'root' ? { indexStatus: 302 } : { apiStatus: 302 }
    await withServer({ ...statuses, redirectPath: '/challenge' }, async (base, requests) => {
      await assert.rejects(checkPairLogin(base), /401/)
      assert.ok(requests.every(request => request.url !== '/challenge'))
    })
  })
}
