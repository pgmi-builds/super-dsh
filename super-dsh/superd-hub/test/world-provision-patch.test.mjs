import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { provisionWorldProfile } from '../dist/world-provision.js'
import { parseEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import { composeEntries } from '@deepseek-ai/dsh-app-boot'

const owned = ['settings', 'credentials', 'attachment-local', 'shell-env', 'skill-filesystem', 'webserver', 'hmr', 'web-runtime', 'client-hmr']
const pinned = new Set(owned.slice(0, 5))
const complete = owned.map(id => `- id: ${id}\n${pinned.has(id) ? '  config: { dshHome: !!js dshHomePath() }\n' : ''}`).join('')

test('existing world home overrides remain pinned without losing other config', t => {
  const home = mkdtempSync(join(tmpdir(), 'superd-world-patch-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const dir = join(home, 'profiles', 'web'); mkdirSync(dir, { recursive: true })
  const patch = join(dir, 'cordis.patch.yml')
  const pinned = ['settings', 'credentials', 'attachment-local', 'shell-env', 'skill-filesystem']
  const input = pinned.map(id => `- id: ${id}\n  config: { dshHome: /other-home, userField: keep-${id} }\n`).join('')
    + '- id: attachment-local\n  config: { dshHome: /later-home, userField: latest }\n'
    + '- id: attachment-local\n  disabled: false\n'
  writeFileSync(patch, input)
  assert.equal(provisionWorldProfile({ key: 'omp', adapterPkg: '@pgmi-builds/agent-omp', worldHome: home }), true)
  const text = readFileSync(patch, 'utf8')
  assert.ok(text.startsWith(input), 'existing user patch is retained')
  const entries = composeEntries([[{ insert: pinned.map(id => ({ id, name: `fixture-${id}` })) }], parseEntryYaml(text)], () => {})
  for (const row of entries) {
    assert.deepEqual(row.config.dshHome, { __jsExpr: 'dshHomePath()' }, row.id)
    assert.equal(row.config.userField, row.id === 'attachment-local' ? 'latest' : `keep-${row.id}`, row.id)
  }
  const before = readFileSync(patch, 'utf8')
  assert.equal(provisionWorldProfile({ key: 'omp', adapterPkg: '@pgmi-builds/agent-omp', worldHome: home }), true)
  assert.equal(readFileSync(patch, 'utf8'), before, 'the pin is idempotent')
})

for (const [name, input] of [
  ['flow row and comment', `${complete}- { id: ui-settings-general, config: { welcomeNoticeVersion: '2026-09-28.1' } } # user\n`],
  ['document marker and expression', `---\n${complete}- id: custom\n  config: { value: !!js "throw new Error('must not execute')" }\n`],
  ['duplicate patches', `${complete}- id: custom\n  config: { value: 1 }\n- id: custom\n  disabled: true\n`],
  ['editor output without final newline', `${complete}- id: ui-settings-general\n  name: "@deepseek-ai/dsh-client-ui-settings-general"\n  config:\n    welcomeNoticeVersion: 2026-09-28.1`],
]) {
  test(`provision preserves ${name} byte-for-byte`, t => {
    const home = mkdtempSync(join(tmpdir(), 'superd-world-patch-'))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const dir = join(home, 'profiles', 'web'); mkdirSync(dir, { recursive: true })
    const patch = join(dir, 'cordis.patch.yml'); writeFileSync(patch, input)
    assert.equal(provisionWorldProfile({ key: 'omp', adapterPkg: '@pgmi-builds/agent-omp', worldHome: home }), true)
    assert.equal(readFileSync(patch, 'utf8'), input)
  })
}

test('an existing flow acknowledgement is not replaced by the host value', t => {
  const home = mkdtempSync(join(tmpdir(), 'superd-world-patch-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const dir = join(home, 'profiles', 'web'); mkdirSync(dir, { recursive: true })
  const patch = join(dir, 'cordis.patch.yml')
  const input = '- { id: ui-settings-general, config: { welcomeNoticeVersion: world } } # keep\n'
  writeFileSync(patch, input)
  const hostDir = join(home, 'profiles', 'host'); mkdirSync(hostDir, { recursive: true })
  writeFileSync(join(hostDir, 'cordis.patch.yml'), '- id: ui-settings-general\n  config: { welcomeNoticeVersion: host }\n')
  const host = { get: name => name === 'profileContext' ? { home, name: 'host' } : undefined }
  assert.equal(provisionWorldProfile({ key: 'omp', adapterPkg: '@pgmi-builds/agent-omp', worldHome: home, host }), true)
  const result = readFileSync(patch, 'utf8')
  assert.ok(result.startsWith(input), 'all original bytes stay intact')
  const rows = parseEntryYaml(result)
  assert.equal(rows.filter(row => row.id === 'ui-settings-general').length, 1)
  assert.equal(rows.find(row => row.id === 'ui-settings-general').config.welcomeNoticeVersion, 'world')
})

test('host acknowledgement survives later disabled-only patch', t => {
  const home = mkdtempSync(join(tmpdir(), 'superd-world-patch-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const hostDir = join(home, 'profiles', 'host'); mkdirSync(hostDir, { recursive: true })
  writeFileSync(join(hostDir, 'cordis.patch.yml'), '- id: ui-settings-general\n  config: { welcomeNoticeVersion: host }\n- id: ui-settings-general\n  disabled: false\n')
  const host = { get: name => name === 'profileContext' ? { home, name: 'host' } : undefined }
  assert.equal(provisionWorldProfile({ key: 'omp', adapterPkg: '@pgmi-builds/agent-omp', worldHome: home, host }), true)
  const rows = parseEntryYaml(readFileSync(join(home, 'profiles', 'web', 'cordis.patch.yml'), 'utf8'))
  const matching = rows.filter(row => row.id === 'ui-settings-general')
  assert.deepEqual(matching.map(row => [row.config?.welcomeNoticeVersion, row.disabled]), [['host', undefined], [undefined, false]])
})

for (const [name, input] of [
  ['multiple documents', '---\n- id: custom\n...\n---\n- id: other\n'],
  ['non-array', 'foo: bar\n'],
  ['malformed', '- id: [bad\n'],
  ['dynamic pinned config', '- id: attachment-local\n  config: !!js "globalThis.__mustNotExecute = true"\n'],
  ['null pinned config', '- id: attachment-local\n  config: null\n'],
  ['different pinned plugin', '- id: attachment-local\n  name: other-plugin\n  config: {}\n'],
]) {
  test(`provision refuses unsafe ${name} without changing bytes`, t => {
    const home = mkdtempSync(join(tmpdir(), 'superd-world-patch-'))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const dir = join(home, 'profiles', 'web'); mkdirSync(dir, { recursive: true })
    const patch = join(dir, 'cordis.patch.yml'); writeFileSync(patch, input)
    assert.equal(provisionWorldProfile({ key: 'omp', adapterPkg: '@pgmi-builds/agent-omp', worldHome: home }), false)
    assert.equal(readFileSync(patch, 'utf8'), input)
  })
}

for (const [name, input] of [
  ['document end', '---\n- id: custom\n...\n'],
  ['end marker and trailing comments', '---\n- id: custom\n# before end\n... # end\n# after end\n'],
  ['CRLF and trailing comment', '---\r\n- id: custom\r\n... # end\r\n# tail\r\n'],
  ['end marker without newline', '---\n- id: custom\n...'],
]) {
  test(`provision extends ${name} without changing original bytes`, t => {
    const home = mkdtempSync(join(tmpdir(), 'superd-world-patch-'))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const dir = join(home, 'profiles', 'web'); mkdirSync(dir, { recursive: true })
    const patch = join(dir, 'cordis.patch.yml'); writeFileSync(patch, input)
    const marker = input.indexOf('...')
    const original = parseEntryYaml(input)
    assert.equal(provisionWorldProfile({ key: 'omp', adapterPkg: '@pgmi-builds/agent-omp', worldHome: home }), true)
    const output = readFileSync(patch, 'utf8')
    assert.ok(output.startsWith(input.slice(0, marker)))
    assert.ok(output.endsWith(input.slice(marker)))
    const rows = parseEntryYaml(output)
    assert.deepEqual(rows.slice(0, original.length), original)
    assert.deepEqual(rows.slice(original.length).map(row => row.id), owned)
    if (input.includes('\r\n')) assert.equal(output.replaceAll('\r\n', '').includes('\n'), false)
    assert.equal(provisionWorldProfile({ key: 'omp', adapterPkg: '@pgmi-builds/agent-omp', worldHome: home }), true)
    assert.equal(readFileSync(patch, 'utf8'), output)
  })
}

for (const [name, input, preserved] of [
  ['editor empty list', '[]\n', ''],
  ['empty list with comment', '[] # preserve\n', '# preserve'],
  ['empty list with document marker', '---\n[]\n', '---'],
  ['empty list with end marker', '---\n[] # kept\n... # end\n', '# kept'],
]) {
  test(`provision safely extends ${name}`, t => {
    const home = mkdtempSync(join(tmpdir(), 'superd-world-patch-'))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const dir = join(home, 'profiles', 'web'); mkdirSync(dir, { recursive: true })
    const patch = join(dir, 'cordis.patch.yml'); writeFileSync(patch, input)
    assert.equal(provisionWorldProfile({ key: 'omp', adapterPkg: '@pgmi-builds/agent-omp', worldHome: home }), true)
    const text = readFileSync(patch, 'utf8')
    assert.ok(text.includes(preserved))
    if (input.includes('...')) assert.ok(text.endsWith('... # end\n'))
    const rows = parseEntryYaml(text)
    assert.deepEqual(rows.map(row => row.id), owned)
    assert.equal(provisionWorldProfile({ key: 'omp', adapterPkg: '@pgmi-builds/agent-omp', worldHome: home }), true)
    assert.equal(readFileSync(patch, 'utf8'), text)
  })
}
