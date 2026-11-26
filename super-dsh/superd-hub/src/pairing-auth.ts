import type { Context } from '@deepseek-ai/cordis'
import type { WebEntryUrl } from '@deepseek-ai/dsh-host-webserver'

/** Collect a native launch-token entry for MACHINE federation, not browser pairing.
 * No token/seed is reconstructed and no authentication provider is replaced.
 */
export function pairingTokenUrl(ctx: Context, origin: string): string | undefined {
  const entries: WebEntryUrl[] = []
  let expectedOrigin: string
  try { expectedOrigin = new URL(origin).origin } catch { return undefined }
  const webServer = ctx.get('webServer')
  if (webServer === undefined) return undefined
  ctx.emit(webServer, 'webserver/entry-url', origin, entries)
  // Older native hosts expose a launch URL directly on Connection. Never use
  // that path on registry-based hosts or to override ambiguous contributors.
  if (entries.length === 0) {
    const connection = ctx.get('connection') as unknown as { authentication?: unknown; authenticatedUrl?: (base: string) => string } | undefined
    if (typeof connection === 'object' && connection !== null && !('authentication' in connection) && typeof connection.authenticatedUrl === 'function') {
      try { entries.push({ label: 'native-token', open: false, url: connection.authenticatedUrl(new URL('/', origin).href) }) } catch { return undefined }
    }
  }
  const candidates = new Set<string>()
  for (const entry of entries) {
    let url: URL
    try { url = new URL(entry.url) } catch { continue }
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== expectedOrigin
      || url.username !== '' || url.password !== '' || url.pathname !== '/' || url.hash !== '') continue
    const tokens = url.searchParams.getAll('token')
    if (tokens.length === 1 && tokens[0] !== '' && [...url.searchParams.keys()].every(key => key === 'token')) {
      candidates.add(url.href)
    }
  }
  // Ambiguous providers must not silently select a different principal.
  return candidates.size === 1 ? [...candidates][0] : undefined
}
