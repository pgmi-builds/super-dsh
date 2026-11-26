import { Context } from '@deepseek-ai/cordis'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { WebServer } from '@deepseek-ai/dsh-host-webserver'

/** Unit-only credential provider, using the native registry and a real scoped Peer.
 * Cookie checks do not stand in for browser login; the native carrier still owns
 * Host/Origin checks and route admission; individual Hub lanes own active work.
 */
export function ownerAuthentication(ctx, cookie = 'paired=fixture', onAuthenticate = () => {}) {
  const connection = ctx.get('connection')
  const peer = connection.createPeer({ principal: { kind: 'owner' } })
  const unregister = connection.authentication.register({
    authenticate(request) {
      const supplied = request.headers instanceof Headers ? request.headers.get('cookie') : request.headers.cookie
      if (supplied !== cookie) return undefined
      onAuthenticate(request)
      return peer
    },
  })
  return { peer, cookie, unregister }
}

/** Ephemeral native listener, independent of Better Dash and production homes. */
export async function nativeServer(register = () => {}, options = {}) {
  const ctx = new Context()
  try {
    await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    await ctx.plugin(Connection, { trustedHosts: options.trustedHosts ?? [] })
    const auth = ownerAuthentication(ctx, options.cookie, options.onAuthenticate)
    const server = ctx.get('webServer')
    const off = await register(server, ctx)
    return {
      ctx, server, ...auth, origin: server.getOrigin(),
      async close() {
        try { if (typeof off === 'function') await off() }
        finally { await ctx.fiber.dispose() }
      },
    }
  } catch (error) {
    await ctx.fiber.dispose()
    throw error
  }
}
