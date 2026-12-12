import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

// Set to a profile installed via dsh plugin add, not a source-tree build.
const profile = process.env.SUPERD_SEED_TEST_PROFILE
for (const agent of ['claude', 'codex']) {
  test(`${agent} seeder uses the installed profile artifact`, { skip: !profile }, (t) => {
    const home = mkdtempSync(join(tmpdir(), 'installed-provider-seed-'))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const world = join(home, 'agents', agent)
    const script = fileURLToPath(new URL(`./seed-${agent}-providers.mjs`, import.meta.url))
    const run = () => spawnSync(process.execPath, [script, world, profile], {
      env: { PATH: process.env.PATH, DEEPSEEK_API_KEY: 'test-only-key', ZAI_PLAN_API_KEY: '' }, encoding: 'utf8',
    })
    const result = run()
    assert.equal(result.status, 0, result.stderr)
    assert.equal((result.stdout + result.stderr).includes('test-only-key'), false)
    const path = join(world, `${agent}-providers.json`)
    const before = readFileSync(path, 'utf8')
    assert.equal(JSON.parse(before).providers.find(p => p.id === 'deepseek').auth.value, 'test-only-key')
    assert.equal(statSync(path).mode & 0o777, 0o600)
    assert.equal(run().status, 0)
    assert.equal(readFileSync(path, 'utf8'), before)
    const bad = spawnSync(process.execPath, [script, join(home, 'missing-world'), join(home, 'missing-profile')], {
      env: { PATH: process.env.PATH, DEEPSEEK_API_KEY: 'test-only-key' }, encoding: 'utf8',
    })
    assert.notEqual(bad.status, 0)
    assert.equal(existsSync(join(home, 'missing-world')), false)
    assert.equal((bad.stdout + bad.stderr).includes('test-only-key'), false)
    const noProfile = spawnSync(process.execPath, [script, join(home, 'no-profile-world')], {
      env: { PATH: process.env.PATH, DEEPSEEK_API_KEY: 'test-only-key' }, encoding: 'utf8',
    })
    assert.notEqual(noProfile.status, 0)
    assert.match(noProfile.stderr, /usage:/)
    const keylessWorld = join(home, 'keyless-world')
    const keyless = spawnSync(process.execPath, [script, keylessWorld, profile], {
      env: { PATH: process.env.PATH, DEEPSEEK_API_KEY: '', ZAI_PLAN_API_KEY: '' }, encoding: 'utf8',
    })
    assert.equal(keyless.status, 0, keyless.stderr)
    assert.equal(existsSync(keylessWorld), false)
  })
}
