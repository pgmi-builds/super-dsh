import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as current from '@deepseek-ai/cordis-plugin-include'
import { parseWorldYaml, stringifyWorldYaml } from '../dist/world-yaml.js'

const legacy = process.env.SUPERD_TEST_LEGACY_INCLUDE
const cases = [['current host', current]]
if (legacy) {
  const manifest = JSON.parse(readFileSync(join(legacy, 'package.json'), 'utf8'))
  assert.equal(manifest.version, '1.0.9')
  cases.push(['installed Include 1.0.9', await import(pathToFileURL(join(legacy, 'lib/index.js')))])
}

for (const [name, api] of cases) {
  test(`${name} parses and serializes deferred expressions as data`, () => {
    delete globalThis.__superdYamlExecuted
    const text = '- id: settings\n  config:\n    dshHome: !!js "globalThis.__superdYamlExecuted = true"\n'
    const parsed = parseWorldYaml(text, api)
    assert.equal(globalThis.__superdYamlExecuted, undefined)
    assert.deepEqual(parsed[0].config.dshHome, { __jsExpr: 'globalThis.__superdYamlExecuted = true' })
    assert.deepEqual(parseWorldYaml(stringifyWorldYaml(parsed, api), api), parsed)
    assert.equal(globalThis.__superdYamlExecuted, undefined)
  })
}

test('world provision loads the actual legacy Include without evaluating expressions', { skip: !legacy }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'superd-include-legacy-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const hub = join(root, 'superd-hub'), dist = join(hub, 'dist')
  mkdirSync(dist, { recursive: true })
  mkdirSync(join(root, 'agent-omp'), { recursive: true })
  cpSync(new URL('../package.json', import.meta.url), join(hub, 'package.json'))
  cpSync(new URL('../../agent-omp/package.json', import.meta.url), join(root, 'agent-omp/package.json'))
  for (const file of ['world-provision.js', 'world-yaml.js']) cpSync(new URL(`../dist/${file}`, import.meta.url), join(dist, file))
  symlinkSync(dirname(dirname(legacy)), join(root, 'node_modules'), 'dir')
  const home = join(root, 'home'), profile = join(home, 'profiles/web')
  mkdirSync(profile, { recursive: true })
  const original = '---\n- id: custom\n  config: { value: !!js "globalThis.__superdYamlExecuted = true" }\n... # end\n'
  const patch = join(profile, 'cordis.patch.yml'); writeFileSync(patch, original)
  delete globalThis.__superdYamlExecuted
  const { provisionWorldProfile } = await import(pathToFileURL(join(dist, 'world-provision.js')))
  assert.equal(provisionWorldProfile({ key: 'omp', adapterPkg: '@pgmi-builds/agent-omp', worldHome: home }), true)
  const output = readFileSync(patch, 'utf8')
  assert.ok(output.startsWith(original.slice(0, original.indexOf('...'))))
  assert.ok(output.endsWith('... # end\n'))
  assert.equal(globalThis.__superdYamlExecuted, undefined)
})
