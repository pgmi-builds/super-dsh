import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, existsSync, rmSync, realpathSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'

const source = readFileSync(new URL('../super-dsh/test/start-4999.sh', import.meta.url), 'utf8')
const start = source.indexOf('# ---- red line: home must be this repo\'s test tree ----')
const end = source.indexOf('\nRELAY=', start)
assert.ok(start >= 0 && end > start)
const guardedEnvironment = source.slice(start, end)

function withFixture(fn) {
  const repo = mkdtempSync(join(tmpdir(), 'superd-launch-home-'))
  try { return fn(repo) } finally {
    assert.equal(realpathSync(repo), repo)
    assert.ok(basename(repo).startsWith('superd-launch-home-'))
    rmSync(repo, { recursive: true, force: true })
  }
}

test('launcher establishes the guarded native home before invoking plugin add', () => {
  const exported = source.indexOf('export DSH_HOME="$DSH_HOME_DIR"')
  const installer = source.indexOf('"$NODE_BIN" "$CLI" plugin ')
  assert.ok(exported >= start && exported < end)
  assert.ok(installer > exported)
})

test('native installer subprocess inherits the guarded home rather than its default', () => withFixture(repo => {
  const home = join(repo, '.tests', 'consumer')
  const output = execFileSync('bash', ['-c', `${guardedEnvironment}\n"$NODE_BIN" -e 'process.stdout.write(process.env.DSH_HOME)'`], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, REPO: repo, DSH_HOME_DIR: home, DSH_HOME: '/must-not-use-default', NODE_BIN: process.execPath },
  })
  assert.equal(output, home)
  assert.equal(existsSync(join(repo, '.scratch')), true)
}))

test('an outside home is refused before any fixture directories are created', () => withFixture(repo => {
  assert.throws(() => execFileSync('bash', ['-c', guardedEnvironment], {
    stdio: 'pipe',
    env: { PATH: process.env.PATH, REPO: repo, DSH_HOME_DIR: '/outside/production', DSH_HOME: '/must-not-use-default' },
  }), error => error.status === 1 && error.stderr.toString().includes('refusing: DSH home'))
  assert.equal(existsSync(join(repo, '.scratch')), false)
}))
