import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '../..'))
const helper = join(repo, 'super-dsh/test/foreign-home.sh')
const base = join(repo, '.tests')
const roots = ['HOME', 'OMP_HOME', 'OMP_NATIVE_HOME', 'OMP_SESSIONS_ROOT', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'PI_CODING_AGENT_DIR', 'PI_CODING_AGENT_SESSION_DIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME']
mkdirSync(base, { recursive: true })
const root = mkdtempSync(join(base, 'foreign-home-test-'))
const command = 'set -e; source "$1"; foreign_home_prepare "$2" "$3"; exec /usr/bin/env -i "${FOREIGN_ENV[@]}" /usr/bin/node -e \'console.log(JSON.stringify(process.env))\''
const run = (home) => spawnSync('/bin/bash', ['-c', command, '_', helper, repo, home], { encoding: 'utf8' })

test('isolated home and runtime roots resolve inside the test tree', () => {
  const result = run(join(root, 'home'))
  assert.equal(result.status, 0, result.stderr)
  const env = JSON.parse(result.stdout)
  for (const key of roots) {
    assert.ok(realpathSync(env[key]).startsWith(realpathSync(base) + '/'), key)
  }
  assert.equal(env.OMP_HOME, env.OMP_NATIVE_HOME)
  assert.equal(env.GOOGLE_APPLICATION_CREDENTIALS, undefined)
  assert.equal(env.OMP_BRIDGE_DB, undefined)
})

test('rejects prefix tricks and escaping symlinks before creating homes', () => {
  assert.notEqual(run(base + '-escape').status, 0)
  symlinkSync('/tmp', join(root, 'escape'))
  assert.notEqual(run(join(root, 'escape', 'bad')).status, 0)
  mkdirSync(join(root, 'bad-home'))
  symlinkSync('/tmp', join(root, 'bad-home', '.codex'))
  assert.notEqual(run(join(root, 'bad-home')).status, 0)
})

test('real transient systemd process receives clean isolated environment', () => {
  const unit = `superd-foreign-env-test-${process.pid}`
  const home = join(root, 'unit-home')
  const poison = [...roots, 'GOOGLE_APPLICATION_CREDENTIALS', 'OMP_BRIDGE_DB', 'SECRET_SENTINEL'].map(key => `--property=Environment=${key}=/tmp/forbidden`)
  const args = ['--user', '--wait', '--pipe', '--collect', '--expand-environment=no', `--unit=${unit}`, ...poison, '/bin/bash', '-c', command, '_', helper, repo, home]
  const result = spawnSync('systemd-run', args, { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  const env = JSON.parse(result.stdout)
  assert.equal(env.HOME, realpathSync(home))
  assert.equal(env.SECRET_SENTINEL, undefined)
  assert.equal(env.GOOGLE_APPLICATION_CREDENTIALS, undefined)
  assert.equal(env.OMP_BRIDGE_DB, undefined)
  for (const key of roots) assert.ok(realpathSync(env[key]).startsWith(realpathSync(base) + '/'), key)
})

test('dotenv preflight rejects unsafe names without exposing values', () => {
  const scanner = join(repo, 'super-dsh/test/foreign-env-check.mjs')
  const file = join(root, 'test.env')
  const check = () => spawnSync(process.execPath, [scanner, file], { encoding: 'utf8' })
  writeFileSync(file, 'export DEEPSEEK_API_KEY="first\nOMP_BRIDGE_DB=/hidden-value\nlast"\nZAI_PLAN_API_KEY=example\n')
  assert.equal(check().status, 0)
  for (const key of ['OMP_BRIDGE_DB', 'GOOGLE_APPLICATION_CREDENTIALS', 'OMP_EXECUTABLE', 'PI_BINARY', 'CODEX_HOME', 'UNEXPECTED']) {
    writeFileSync(file, `${key}=SECRET_DO_NOT_PRINT\n`)
    const result = check()
    assert.notEqual(result.status, 0, key)
    assert.doesNotMatch(result.stderr + result.stdout, /SECRET_DO_NOT_PRINT/)
  }
  writeFileSync(file, 'DEEPSEEK_API_KEY="fixture\\"\nOMP_BRIDGE_DB=/not-safe\n"\n')
  assert.notEqual(check().status, 0, 'Node dotenv closes quotes after a backslash')
})

test('transient process keeps isolated paths after loading allowed dotenv', () => {
  const file = join(root, 'unit-test.env')
  const scanner = join(repo, 'super-dsh/test/foreign-env-check.mjs')
  const home = join(root, 'unit-dotenv-home')
  writeFileSync(file, 'DEEPSEEK_API_KEY=fixture-only\nZAI_PLAN_API_KEY=fixture-only\n')
  const script = 'set -e; source "$1"; foreign_home_prepare "$2" "$3"; /usr/bin/node "$4" "$5"; exec /usr/bin/env -i "${FOREIGN_ENV[@]}" /usr/bin/node -e \'process.loadEnvFile(process.argv[1]); console.log(JSON.stringify({home:process.env.HOME, omp:process.env.OMP_HOME, key:process.env.DEEPSEEK_API_KEY === "fixture-only", bridge:process.env.OMP_BRIDGE_DB ?? null}))\' "$5"'
  const args = ['--user', '--wait', '--pipe', '--collect', '--expand-environment=no', `--unit=superd-foreign-dotenv-test-${process.pid}`, '--property=Environment=OMP_BRIDGE_DB=/tmp/forbidden', '/bin/bash', '-c', script, '_', helper, repo, home, scanner, file]
  const result = spawnSync('systemd-run', args, { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  const env = JSON.parse(result.stdout)
  assert.equal(env.home, realpathSync(home))
  assert.equal(env.omp, join(realpathSync(home), '.omp'))
  assert.equal(env.key, true)
  assert.equal(env.bridge, null)
})

test('isolated launcher loads allowlisted keys before spawning runtime children', () => {
  const launcher = readFileSync(join(repo, 'super-dsh/test/start-4999.sh'), 'utf8')
  assert.match(launcher, /FOREIGN_NODE_ARGS=\(\)/)
  assert.match(launcher, /FOREIGN_NODE_ARGS=\("--env-file=\$DSH_HOME_DIR\/\.env"\)/)
  assert.match(launcher, /"\$NODE_BIN" "\$\{FOREIGN_NODE_ARGS\[@\]\}" "\$CLI"/)
  const file = join(root, 'node-env-file.env')
  const scanner = join(repo, 'super-dsh/test/foreign-env-check.mjs')
  const home = join(root, 'node-env-file-home')
  writeFileSync(file, 'DEEPSEEK_API_KEY=fixture-only\nZAI_PLAN_API_KEY=fixture-only\n', { mode: 0o600 })
  const probe = `const {spawnSync}=require('node:child_process'); const child=spawnSync(process.execPath,['-e', 'process.stdout.write(JSON.stringify({key:process.env.DEEPSEEK_API_KEY === "fixture-only", zai:process.env.ZAI_PLAN_API_KEY === "fixture-only", home:process.env.HOME, omp:process.env.OMP_HOME, bridge:process.env.OMP_BRIDGE_DB ?? null, google:process.env.GOOGLE_APPLICATION_CREDENTIALS ?? null}))'],{encoding:'utf8'}); process.stdout.write(child.stdout); process.exit(child.status)`
  const script = 'set -e; source "$1"; foreign_home_prepare "$2" "$3"; /usr/bin/node "$4" "$5"; exec /usr/bin/env -i "${FOREIGN_ENV[@]}" /usr/bin/node "--env-file=$5" -e "$6"'
  const args = ['--user', '--wait', '--pipe', '--collect', '--expand-environment=no', `--unit=superd-foreign-child-test-${process.pid}`, '--property=Environment=OMP_BRIDGE_DB=/tmp/forbidden', '--property=Environment=GOOGLE_APPLICATION_CREDENTIALS=/tmp/forbidden', '/bin/bash', '-c', script, '_', helper, repo, home, scanner, file, probe]
  const result = spawnSync('systemd-run', args, { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  const env = JSON.parse(result.stdout)
  assert.deepEqual(env, { key: true, zai: true, home: realpathSync(home), omp: join(realpathSync(home), '.omp'), bridge: null, google: null })
  writeFileSync(file, 'DEEPSEEK_API_KEY=fixture-only\nOMP_BRIDGE_DB=SECRET_DO_NOT_PRINT\n')
  const unsafeArgs = args.map(arg => arg === `--unit=superd-foreign-child-test-${process.pid}` ? `--unit=superd-foreign-child-reject-${process.pid}` : arg)
  const rejected = spawnSync('systemd-run', unsafeArgs, { encoding: 'utf8' })
  assert.notEqual(rejected.status, 0)
  assert.equal(rejected.stdout, '')
  assert.match(rejected.stderr, /OMP_BRIDGE_DB/)
  assert.doesNotMatch(rejected.stderr, /SECRET_DO_NOT_PRINT/)
})
