import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const include = '@deepseek-ai/cordis-plugin-include'

for (const [name, manifestUrl, lockUrl] of [
  ['hub', new URL('../package.json', import.meta.url), new URL('../package-lock.json', import.meta.url)],
  ['pack', new URL('../../package.json', import.meta.url), new URL('../../package-lock.json', import.meta.url)],
]) {
  test(`${name} uses the host Include as an optional peer`, () => {
    const manifest = JSON.parse(readFileSync(manifestUrl, 'utf8'))
    const root = JSON.parse(readFileSync(lockUrl, 'utf8')).packages['']
    for (const value of [manifest, root]) {
      assert.equal(value.peerDependencies[include], '^1.0.6')
      assert.equal(value.peerDependenciesMeta[include].optional, true)
      assert.equal(value.dependencies?.[include], undefined)
      assert.equal(value.optionalDependencies?.[include], undefined)
    }
  })
}
