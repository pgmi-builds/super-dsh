import { test } from 'node:test'
import assert from 'node:assert/strict'
import { realpathSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const upstream = resolve(root, '../../upstream/deepseek-harness')
const require = createRequire(import.meta.url)
const ts = require('typescript')

test('client React types resolve to the native web shell type packages', () => {
  const config = ts.readConfigFile(resolve(root, 'tsconfig.client.json'), ts.sys.readFile)
  assert.equal(config.error, undefined)
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root)
  assert.deepEqual(parsed.errors, [])
  for (const name of ['react', 'react-dom', 'react-dom/client']) {
    const resolved = ts.resolveModuleName(name, resolve(root, 'src/client/toast.ts'), parsed.options, ts.sys).resolvedModule
    assert.ok(resolved, `${name} must resolve`)
    const shell = ts.resolveModuleName(name, resolve(upstream, 'apps/web/package.json'), { ...parsed.options, paths: undefined }, ts.sys).resolvedModule
    assert.ok(shell, `shell ${name} must resolve`)
    assert.equal(realpathSync(resolved.resolvedFileName), realpathSync(shell.resolvedFileName), name)
  }
  const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
  assert.equal(manifest.devDependencies['@types/react'], undefined)
  const webRequire = createRequire(resolve(upstream, 'apps/web/package.json'))
  const primitivesRequire = createRequire(resolve(upstream, 'packages/client/ui-primitives/package.json'))
  for (const name of ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client']) {
    assert.equal(realpathSync(webRequire.resolve(name)), realpathSync(primitivesRequire.resolve(name)), name)
  }
  for (const script of ['build-client.mjs', 'build-superd-client.mjs']) {
    const source = readFileSync(resolve(root, 'scripts', script), 'utf8')
    assert.match(source, /['"]react\/jsx-runtime['"]/, `${script} externalizes the host JSX runtime`)
  }
})
