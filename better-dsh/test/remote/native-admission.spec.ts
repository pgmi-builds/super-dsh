import { it, expect } from 'vitest'
import { request } from 'node:http'
import { nativeHubServer } from './native-hub-server.ts'

const cases: [string, Record<string, string>, number][] = [
  ['declared domain with credentials', { host: 'deploy.internal.test', cookie: 'paired=fixture' }, 200],
  ['anonymous declared domain', { host: 'deploy.internal.test' }, 401],
  ['unrelated domain despite valid credentials', { host: 'other.internal.test', cookie: 'paired=fixture' }, 403],
  ['domain suffix does not match', { host: 'evil.deploy.internal.test', cookie: 'paired=fixture' }, 403],
  ['cross-origin request', { host: 'deploy.internal.test', origin: 'https://other.internal.test', cookie: 'paired=fixture' }, 403],
  ['cross-site request', { host: 'deploy.internal.test', 'sec-fetch-site': 'cross-site', cookie: 'paired=fixture' }, 403],
  ['exact non-default authority', { host: 'port.internal.test:8443', cookie: 'paired=fixture' }, 200],
  ['wrong port on port-qualified authority', { host: 'port.internal.test:8444', cookie: 'paired=fixture' }, 403],
]

for (const upgrade of [false, true]) {
  it.each(cases)(`native ${upgrade ? 'upgrade' : 'HTTP'} admission: %s`, async (_name, headers, status) => {
    let dispatched = 0
    const endpoint = await nativeHubServer(async server => {
      const offHttp = server.register({ kind: 'exact', path: '/admission-probe', auth: 'required', handler(_req, res, peer) {
        expect(peer?.principal.kind).toBe('owner')
        dispatched++
        res.end('ok')
      } })
      const offUpgrade = server.registerUpgrade({ path: '/admission-probe', auth: 'required', handler(_req, socket, _head, peer) {
        expect(peer?.principal.kind).toBe('owner')
        dispatched++
        // A bounded admission probe, not a WebSocket protocol implementation.
        socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok')
      } })
      return () => { offUpgrade(); offHttp() }
    }, { cookie: 'paired=fixture', trustedHosts: ['deploy.internal.test', 'port.internal.test:8443'] })
    try {
      const actual = await new Promise<number | undefined>((resolve, reject) => {
        const req = request(`${endpoint.origin}/admission-probe`, {
          headers: { ...headers, connection: upgrade ? 'Upgrade' : 'close', ...(upgrade ? { upgrade: 'fixture' } : {}) },
        }, res => { res.resume(); res.once('end', () => resolve(res.statusCode)) })
        req.once('error', reject)
        req.end()
      })
      expect(actual).toBe(status)
      expect(dispatched).toBe(status === 200 ? 1 : 0)
    } finally { await endpoint.close() }
  })
}
