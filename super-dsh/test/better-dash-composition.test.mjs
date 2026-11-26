import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const better = join(repo, 'better-dsh')
const require = createRequire(join(repo, 'upstream/deepseek-harness/apps/cli/package.json'))
const { composeEntries, loadOverlayPatches } = require('@deepseek-ai/dsh-app-boot')
const manifest = path => JSON.parse(readFileSync(path, 'utf8'))

test('Super and Better ship synchronized versions with no dependency edge', () => {
  const a = manifest(join(repo, 'super-dsh/package.json'))
  const b = manifest(join(better, 'package.json'))
  assert.equal(b.name, 'better-dsh')
  assert.equal(a.version, b.version)
  for (const field of ['dependencies','optionalDependencies','peerDependencies']) assert.equal(a[field]?.['better-dsh'], undefined)
})

test('native composition retains Better components without replacing native admission', () => {
  const warnings = []
  const bundle = name => {
    const packageDir = dirname(require.resolve(`${name}/package.json`))
    const patch = manifest(join(packageDir, 'package.json')).dsh.bundle.patch
    return [patch].flat().flatMap(file => loadOverlayPatches('test', join(packageDir, file)))
  }
  const nativeLayers = [bundle('@deepseek-ai/dsh-base'), bundle('@deepseek-ai/dsh-web-app')]
  const nativeRows = composeEntries(nativeLayers)
  const rows = composeEntries([
    ...nativeLayers,
    loadOverlayPatches('test', join(better, 'cordis.patch.yml')),
    loadOverlayPatches('test', join(repo, 'super-dsh/cordis.patch.yml')),
  ], warning => warnings.push(warning))
  assert.deepEqual(warnings, [])
  for (const id of ['dashr-repl', 'dashr-url-schemes', 'dashr-failover', 'dashr-compaction-tuning', 'dashr-mobile', 'dashr-remote', 'dashr-welcome-notice', 'superd-hub']) {
    const matches = rows.filter(row => row.id === id)
    assert.equal(matches.length, 1, `${id} must have one row`)
    assert.notEqual(matches[0].disabled, true, `${id} must remain enabled`)
  }
  for (const id of ['dashr-web-password', 'dashr-web-trust', 'superd-web-trust']) {
    assert.equal(rows.find(row => row.id === id), undefined, `${id} is retired`)
  }
  assert.deepEqual(rows.find(row => row.id === 'connection'), nativeRows.find(row => row.id === 'connection'), 'native connection row must remain unchanged')
  assert.notEqual(rows.find(row => row.id === 'webserver').disabled, true)
  assert.equal(rows.find(row => row.id === 'dashr-webserver'), undefined)
  assert.equal(rows.find(row => row.id === 'hmr').name, '@deepseek-ai/dsh-hmr')
  assert.notEqual(rows.find(row => row.id === 'superd-fusion-transport')?.disabled, true, 'real fusion transport remains enabled')
  const { interpolate } = require('@deepseek-ai/cordis-plugin-loader')
  const config = interpolate({ webStartup: {} }, rows.find(row => row.id === 'webserver').config)
  assert.equal(config.host, '127.0.0.1')
  assert.equal(config.port, 3080)
  assert.equal(config.compression, 'gzip')
  assert.equal(rows.find(row => row.id === 'ui-settings-models').config.credentialOnboarding, false)
})

test('standalone Better has no password/trust rows, exports, sources or build entries', () => {
  const rows = composeEntries([loadOverlayPatches('test', join(better, 'cordis.patch.yml'))])
  const pkg = manifest(join(better, 'package.json'))
  const build = readFileSync(join(better, 'tsdown.config.ts'), 'utf8')
  const patch = readFileSync(join(better, 'cordis.patch.yml'), 'utf8')
  for (const component of ['web-password', 'web-trust', 'connection-trust']) {
    assert.equal(rows.find(row => row.id === `dashr-${component}`), undefined)
    assert.equal(pkg.exports[`./${component}`], undefined)
    assert.equal(existsSync(join(better, `src/${component}.ts`)), false)
    assert.ok(!build.includes(`src/${component}.ts`))
  }
  assert.equal(rows.find(row => row.id === 'connection'), undefined, 'no distributable connection override')
  assert.doesNotMatch(patch, /DSH_TRUSTED_HOSTS|trustedHosts:|trustedPageAuthorities:|trustAllHosts:/)
})
