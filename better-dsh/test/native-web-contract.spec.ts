import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = new URL('../', import.meta.url)
const text = (path: string) => readFileSync(new URL(path, root), 'utf8')
const retired = ['web-password', 'web-trust', 'connection-trust']

describe('native web ownership contract', () => {
  it('ships no retired exports, source/test files, build entries or composition policy', () => {
    const manifest = JSON.parse(text('package.json'))
    const build = text('tsdown.config.ts')
    const patch = text('cordis.patch.yml')
    for (const name of retired) {
      expect(manifest.exports[`./${name}`]).toBeUndefined()
      expect(existsSync(new URL(`src/${name}.ts`, root))).toBe(false)
      expect(existsSync(new URL(`test/${name}.spec.ts`, root))).toBe(false)
      expect(build).not.toContain(`src/${name}.ts`)
      expect(patch).not.toContain(`dashr-${name}`)
    }
    expect(patch).not.toMatch(/^\s*- id: connection\s*$/m)
    expect(patch).not.toMatch(/DSH_TRUSTED_HOSTS|trustedHosts:|trustedPageAuthorities:|trustAllHosts:/)
  })

  it('clean build leaves no retired artifacts or hidden authorization override', () => {
    const lib = fileURLToPath(new URL('lib/', root))
    const files = readdirSync(lib, { recursive: true, withFileTypes: true }).filter(file => file.isFile())
    for (const file of files) {
      for (const name of retired) expect(file.name).not.toContain(name)
      if (!/\.(?:js|mjs|ts)$/.test(file.name)) continue
      const built = readFileSync(`${file.parentPath}/${file.name}`, 'utf8')
      expect(built).not.toMatch(/dashr-web-trust|installAuthenticationOnlyAdmission|trustedPageAuthorities|trustAllHosts/)
    }
    expect(existsSync(new URL('lib/mobile/plugin.js', root))).toBe(true)
  })
})
