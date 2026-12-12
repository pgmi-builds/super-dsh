import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import test from 'node:test'

// RC1's web-app owns the adaptive picker and both client factories. Super D
// must not disable that row or mount another concrete backend next to it.
const root = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(`${root}upstream/deepseek-harness/apps/cli/package.json`)
const { parseEntryYaml } = await import(pathToFileURL(require.resolve('@deepseek-ai/cordis-plugin-include')))
const { composeEntries } = await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-app-boot')))
const { BACKEND_PACKAGES, resolveDirectoryPickerBackend } = await import(
  pathToFileURL(`${root}upstream/deepseek-harness/packages/host/directory-picker-auto/lib/index.js`),
)
const load = (path) => parseEntryYaml(readFileSync(path, 'utf8'))
const webPatch = load(`${root}upstream/deepseek-harness/packages/bundle/web-app/cordis.patch.yml`)
const superPatch = load(`${root}super-dsh/cordis.patch.yml`)
const rows = composeEntries([webPatch, superPatch])
const matching = (name) => rows.filter((row) => row.name === name && row.disabled !== true)

test('super-dsh and upstream web-app patches parse with the Loader schema', () => {
  assert.ok(Array.isArray(superPatch) && superPatch.length > 0)
  assert.ok(Array.isArray(rows) && rows.length > 0)
})

test('composed GUI keeps exactly one adaptive picker and no fixed backend', () => {
  const picker = rows.filter((row) => row.id === 'directory-picker')
  assert.equal(picker.length, 1)
  assert.equal(picker[0].name, '@deepseek-ai/dsh-host-directory-picker-auto')
  assert.equal(picker[0].disabled, undefined)
  for (const name of Object.values(BACKEND_PACKAGES)) assert.deepEqual(matching(name), [])
})

test('composed GUI retains one upstream factory for each picker surface', () => {
  for (const kind of ['browse', 'native']) {
    const name = `@deepseek-ai/dsh-client-ui-directory-picker-${kind}`
    const surfaces = matching(name)
    assert.equal(surfaces.length, 1, `${name} is registered once`)
    assert.equal(surfaces[0].id, `ui-directory-picker-${kind}`)
    assert.equal(surfaces[0].disabled, undefined)
  }
})

test('adaptive picker selects from host facts instead of profile names', () => {
  const attended = { bindHost: '127.0.0.1', allowsRemoteAuthorities: false, ssh: false,
    platform: 'linux', linuxChooser: true, env: { DISPLAY: ':1' } }
  assert.equal(resolveDirectoryPickerBackend(attended), 'native')
  assert.equal(resolveDirectoryPickerBackend({ ...attended, allowsRemoteAuthorities: true }), 'browse')
  assert.equal(resolveDirectoryPickerBackend({ ...attended, bindHost: '0.0.0.0' }), 'browse')
  assert.equal(resolveDirectoryPickerBackend({ ...attended, ssh: true }), 'browse')
  assert.equal(resolveDirectoryPickerBackend({ ...attended, linuxChooser: false }), 'browse')
})
