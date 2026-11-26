import { pathToFileURL } from 'node:url'

/** Produce native deployment flags only; never override connection/authentication rows. */
export function nativeWebArgs({ port, bind = '127.0.0.1', lanIp, wanHost, publicUrl, extraAuthorities = [] }) {
  if (bind !== '127.0.0.1') throw new Error('test deployment requires native loopback plus its LAN relay')
  if (!Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65535) throw new Error('invalid test port')
  const authorities = new Set()
  const add = authority => {
    // Upstream performs final canonical-authority validation. This additional
    // deployment constraint forbids wildcard/suffix policy or URL-shaped grants.
    if (typeof authority !== 'string' || authority.length === 0 || /[\s*/\\?@#]/.test(authority) || authority.includes('://')) {
      throw new Error('trusted hosts must be precise host[:port] authorities, not wildcard patterns or URLs')
    }
    authorities.add(authority)
  }
  if (lanIp) add(`${lanIp}:${port}`)
  let canonicalUrl = publicUrl || (Number(port) === 4999 ? `https://${wanHost || 'test.pc.internal.test'}` : undefined)
  if (canonicalUrl) {
    let url
    try { url = new URL(canonicalUrl) } catch { throw new Error('public URL must be an absolute HTTP(S) origin') }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
      throw new Error('public URL must be a credential-free HTTP(S) origin, without path, query or fragment')
    }
    // A reverse proxy may forward an unported Host over HTTP while its public
    // origin is HTTPS. An unported native entry is an exact domain, not a suffix
    // or wildcard; use a port-qualified authority for a non-default public port.
    if (wanHost && wanHost.toLowerCase() !== url.host.toLowerCase()) throw new Error('WAN host and public URL disagree')
    add(url.host)
  }
  for (const authority of extraAuthorities) add(authority)
  const args = [...authorities].flatMap(authority => ['--trusted-host', authority])
  args.push('--host', bind)
  if (canonicalUrl) args.push('--public-url', canonicalUrl)
  return args
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = nativeWebArgs({
    port: Number(process.argv[2]),
    lanIp: process.argv[3],
    bind: process.argv[4],
    wanHost: process.env.SUPERD_TEST_WAN_HOST,
    publicUrl: process.env.SUPERD_TEST_PUBLIC_URL,
    extraAuthorities: (process.env.SUPERD_TEST_TRUSTED_HOSTS || '').split(/\s+/).filter(Boolean),
  })
  process.stdout.write(`${args.join('\n')}\n`)
}
