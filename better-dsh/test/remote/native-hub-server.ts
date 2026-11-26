import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { WebServer } from '@deepseek-ai/dsh-host-webserver'

/** Real native admission on an ephemeral listener; credentials are unit-test fixtures only. */
export async function nativeHubServer(
  register: (server: WebServer) => Promise<unknown>,
  { cookie, trustedHosts = [] }: { cookie?: string; trustedHosts?: string[] } = {},
) {
  const root = new Context()
  try {
    await root.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    await root.plugin(Connection, { trustedHosts })
    const connection = root.get('connection')!
    const peer = connection.createPeer({ principal: { kind: 'owner' } })
    const unregister = connection.authentication.register({
      authenticate: request => {
        const suppliedCookie = request.headers instanceof Headers ? request.headers.get('cookie') : request.headers.cookie
        return cookie === undefined || suppliedCookie === cookie ? peer : undefined
      },
    })
    const server = root.get('webServer')!
    const dispose = await register(server)
    return {
      origin: server.getOrigin(),
      root,
      peer,
      async close() {
        try { if (typeof dispose === 'function') await dispose() }
        finally { await unregister(); await root.fiber.dispose() }
      },
    }
  } catch (error) {
    await root.fiber.dispose()
    throw error
  }
}
