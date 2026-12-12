// spawnWorld (Task 3): real dsh-base sibling root from a profile — distinct
// roots, full service face, no web surface (dsh-base has none).
//
// Fixture contract (2026-09-28 rewrite): NO checked-in seed profile, NO farm.
// The profile is synthesized inline under the isolated home — a bare
// `@deepseek-ai/dsh-base` bundle list — and every row import resolves through
// the standard consumer paths: `@deepseek-ai/*` via the install anchor (the
// checkout build under test); profile-local `node_modules` would exist only
// for non-native deps (file: tarballs) and this profile has none. If a plugin
// cannot survive that arrangement, it is on its own. (The old
// `.tests/profiles/ctx1-min` seed carried a self-referential farm link set —
// deleted in the 2026-09-26 sweep; nothing here misses it.)
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnWorld } from '../dist/spawn-world.js'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'

// Repo-line contract: the anchor is the checkout build (consumers derive it ambiently).
process.env.SUPERD_DSH_ANCHOR ??= new URL('../../../upstream/deepseek-harness/apps/cli/package.json', import.meta.url).pathname
const { resolveInstallAnchor } = await import('../dist/world-provision.js')
const ANCHOR = resolveInstallAnchor()
const REPO = join(new URL('../../..', import.meta.url).pathname) // super-dsh/superd-hub/test → repo root
// Isolated home (never the live 4999 line's .tests/superd — this test used to
// bootstrap profiles straight into the running line's home).
const HOME = process.env.SUPERD_TEST_HOME ?? join(REPO, '.tests', 'hub-test-home')
const PROFILE = 'ctx1-min'

// The whole fixture, synthesized: clean profile dir + a one-bundle manifest.
const profileDir = join(HOME, 'profiles', PROFILE)
rmSync(profileDir, { recursive: true, force: true })
mkdirSync(profileDir, { recursive: true })
writeFileSync(
  join(profileDir, 'package.json'),
  JSON.stringify({ name: PROFILE, private: true, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } } }, null, 2) + '\n',
)

// 0.1.7 alignment: the heal family is GONE — the launcher computes a runtime
// resolution table and intercepts imports in-process, writing no links. This
// test drives boot() directly (no launcher), so it stands up the SAME host
// surface the launcher does — a mini context with PluginPackages (the base
// table) + profileContext facts — and lets spawnWorld widen the table itself
// (spec §2.1 end-to-end: the world's bare rows must resolve through the
// interception, not a farm).
const { createRuntimeResolution, loadProfile, PluginPackages } = await import('@deepseek-ai/dsh-app-boot')
const { Context } = await import('@deepseek-ai/cordis')
const hostProfile = loadProfile('dsh', PROFILE, ANCHOR, HOME)
const host = new Context()
await host.plugin(PluginPackages, {
  resolution: await createRuntimeResolution({ installAnchor: ANCHOR, profile: hostProfile, home: HOME }),
})
host.provide('profileContext', {
  name: PROFILE,
  dir: profileDir,
  patchPath: join(profileDir, 'cordis.patch.yml'),
  installAnchor: ANCHOR,
  cwd: process.cwd(),
  home: HOME,
  startedBundles: hostProfile.layers.map((l) => l.packageName),
  overlayPaths: [],
})
// minimal cordis.yml for ctx0
mkdirSync(join(HOME, 'profiles', 'ctx0-min'), { recursive: true })
writeFileSync(join(HOME, 'profiles', 'ctx0-min', 'cordis.yml'), '[]\n')

test('spawnWorld: farm-less profile publishes the host table with no ENOENT noise (postoffice R0)', async () => {
  // The profile synthesized above has NO node_modules/@pgmi-builds farm — the
  // host-table scan must skip a missing scope instead of logging a fail-soft
  // fallback (the worlds are healthy; only the scan guard was cosmetic-broken).
  const chunks = []
  const origWrite = process.stderr.write.bind(process.stderr)
  process.stderr.write = (chunk, enc, cb) => {
    chunks.push(String(chunk))
    return origWrite(chunk, enc, cb)
  }
  let ctxW
  try {
    ctxW = await spawnWorld({
      appName: 'superd-scan-guard-world',
      profileName: PROFILE,
      installAnchor: ANCHOR,
      home: HOME,
      host,
    })
  } finally {
    process.stderr.write = origWrite
  }
  await ctxW.fiber.dispose()
  const noise = chunks.filter((c) => c.includes('host table publishing failed'))
  assert.deepEqual(noise, [], `unexpected publish-failure noise:\n${noise.join('\n')}`)
})

test('spawnWorld: configured typert contributors resolve from the world config tree', async (t) => {
  const ctxW = await spawnWorld({
    appName: 'superd-typert-contributor-world',
    profileName: PROFILE,
    installAnchor: ANCHOR,
    home: HOME,
    host,
    extraPatches: [{ id: 'typert-loader', config: { packages: ['@deepseek-ai/dsh-file-reference'] } }],
  })
  t.after(() => ctxW.fiber.dispose())
  const profile = JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8'))
  assert.equal(profile.peerDependencies['@deepseek-ai/dsh-file-reference'], '*')
  const packages = host.get('pluginPackages')
  assert.ok(packages.packageOf('@deepseek-ai/dsh-file-reference', pathToFileURL(`${profileDir}/`).href))
  assert.ok(ctxW.get('typert').getPackage('@deepseek-ai/dsh-file-reference'))
})

test('spawnWorld: adaptive picker backends resolve from the world config tree', async (t) => {
  const worldHome = mkdtempSync(join(REPO, '.tests', 'hub-picker-'))
  t.after(() => rmSync(worldHome, { recursive: true, force: true }))
  const worldProfile = join(worldHome, 'profiles', 'web')
  mkdirSync(worldProfile, { recursive: true })
  writeFileSync(join(worldProfile, 'package.json'), JSON.stringify({
    name: 'picker-resolution-world', private: true,
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } },
  }))
  const ctxW = await spawnWorld({
    appName: 'superd-picker-resolution-world', profileName: 'web',
    installAnchor: ANCHOR, home: worldHome, host,
    extraPatches: [{ insert: [{ id: 'directory-picker', name: '@deepseek-ai/dsh-host-directory-picker-auto' }] }],
  })
  t.after(() => ctxW.fiber.dispose())
  const peers = JSON.parse(readFileSync(join(worldProfile, 'package.json'), 'utf8')).peerDependencies
  const packages = host.get('pluginPackages')
  for (const kind of ['browse', 'native']) {
    const name = `@deepseek-ai/dsh-host-directory-picker-${kind}`
    assert.equal(peers[name], '*', `${name} is declared for dynamic config-tree resolution`)
    assert.ok(packages.packageOf(name, pathToFileURL(`${worldProfile}/`).href), `${name} resolves from world config tree`)
  }
  const id = await ctxW.loader.create({ name: '@deepseek-ai/dsh-host-directory-picker-browse' })
  const entry = ctxW.loader.resolve(id)
  assert.ok(entry.fiber, 'the dynamic backend entry actually loads')
  await entry.fiber.await()
  assert.ok(ctxW.get('directoryPicker'), 'browse provides the directoryPicker service')
})

test('spawnWorld: dsh-base sibling root, full service face, no web surface', async (t) => {
  const ctx0 = await boot('superd-test-ctx0', join(HOME, 'profiles', 'ctx0-min', 'cordis.yml'), [])
  t.after(() => ctx0.fiber.dispose())
  const ctxW = await spawnWorld({
    appName: 'superd-test-world',
    profileName: PROFILE,
    installAnchor: ANCHOR,
    home: HOME,
    host,
    extraPatches: [{ insert: [{
      id: 'unloaded-expression-fixture',
      name: 'not-an-installed-plugin',
      disabled: true,
      config: { expression: { __jsExpr: "'deferred-expression'" } },
    }] }],
  })
  t.after(() => ctxW.fiber.dispose())
  assert.deepEqual(ctxW.get('profileContext').overlayPaths, [])
  assert.deepEqual(ctxW.get('profileContext').overlays, [], 'legacy native overlay input is also already materialized')
  const yaml = readFileSync(join(profileDir, 'cordis.yml'), 'utf8')
  const fixture = parseEntryYaml(yaml).find(row => row.id === 'unloaded-expression-fixture')
  assert.equal(fixture.disabled, true)
  assert.deepEqual(fixture.config.expression, { __jsExpr: "'deferred-expression'" })
  assert.match(yaml, /!!js/)
  assert.doesNotMatch(yaml, /[&*]ref_/)
  assert.notEqual(ctx0, ctxW)
  for (const name of ['llm', 'sessions', 'agents', 'sessionQuery', 'typert']) {
    assert.notEqual(ctxW.get(name), undefined, `${name} present`)
  }
  for (const name of ['webServer', 'sessionController', 'frontendStatic']) {
    assert.equal(ctxW.get(name), undefined, `${name} absent (dsh-base has none)`)
  }
})
