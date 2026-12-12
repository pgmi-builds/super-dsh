import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const patches = ['cordis.patch.yml', ...readdirSync(root, { withFileTypes: true })
  .filter(entry => entry.isDirectory() && entry.name.startsWith('agent-'))
  .map(entry => `${entry.name}/cordis.patch.yml`)
  .filter(path => { try { readFileSync(join(root, path)); return true } catch (error) { if (error.code === 'ENOENT') return false; throw error } })]

test('GUI patches leave directory selection to the adaptive upstream row', () => {
  assert.ok(patches.length > 1)
  for (const path of patches) {
    const active = readFileSync(join(root, path), 'utf8').split('\n')
      .filter(line => !line.trimStart().startsWith('#')).join('\n')
    assert.doesNotMatch(active, /dsh-(?:host|client-ui)-directory-picker-(?:browse|native)/, `${path}: fixed picker`)
    assert.doesNotMatch(active, /^\s*-\s*id:\s*directory-picker\s*$/m, `${path}: adaptive row override`)
  }
})
