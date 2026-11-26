// Fusion row composition is independent of Better Dash and its retired trust
// bootstrap. The native resource read below checks HTML composition only;
// HTTP/WS admission is covered by native carrier wire tests.
// Both injections share a gate, are adjacent, and retain fusion's own transport.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const LINE = join(HERE, '..', '..') // super-dsh composite root
const REPO_WT = dirname(LINE) // worktree root
const ANCHOR = join(REPO_WT, 'upstream', 'deepseek-harness', 'apps', 'cli', 'package.json')

// ---- the one-shot env bake (must precede the dist imports below) ----------
delete process.env.DSH_TRUSTED_HOSTS // upstream spelling must not shadow the test authority

const {
  FUSION_FLAG_GLOBAL,
  Config,
} = await import('../dist/fusion-transport.js')
const { worldMountPatches } = await import('../dist/index.js')
const { FUSION_OFF_HINT } = await import('../dist/switch-core.js')
const { createRuntimeResolution, loadProfile, PluginPackages, boot } = await import('@deepseek-ai/dsh-app-boot')
const { Context } = await import('@deepseek-ai/cordis')

// ---- 1. the flag contract: names, derivation, schema default --------------

test('the row gate contract: one page global, ON when composed, explicit config decides', () => {
  assert.equal(FUSION_FLAG_GLOBAL, '__SUPERD_UI_FUSION__')
  // Composed row = the surface is on; there is no env-derived default (the
  // gate is row composition, visible to patch layers and the plugin manager).
  assert.equal(Config({}).enabled, true, 'composed without config → on (the shipped default)')
  assert.equal(Config({ enabled: true }).enabled, true)
  assert.equal(Config({ enabled: false }).enabled, false)
})

// ---- 2. 双半边: the delivered client bundle reads what the server bakes ----

test('the delivered client half reads the exact flag global the server half bakes', () => {
  // super-dsh/client/index.js is the tracked, served artifact (the bare-name
  // `super-dsh` graph row maps here — the bundle consumers actually load).
  const delivered = readFileSync(join(LINE, 'client', 'index.js'), 'utf8')
  assert.ok(
    delivered.includes(FUSION_FLAG_GLOBAL),
    `the delivered client bundle never reads ${FUSION_FLAG_GLOBAL} — the fusion branch can never arm`,
  )
  assert.ok(
    delivered.includes(`${FUSION_FLAG_GLOBAL} === true`),
    'the client half reads the global with the exact `=== true` discriminator',
  )
})

// ---- 3. world discipline: the flag never reaches a world page -------------

test('world mounts carry no fusion row and no flag global (real hyperlinks stay)', () => {
  const patches = JSON.stringify(worldMountPatches('omp'))
  assert.ok(!patches.includes('fusion'), 'no fusion row in the world mount patches')
  assert.ok(!patches.includes(FUSION_FLAG_GLOBAL), 'world pages never carry the flag global')
})

// ---- the in-process boot replica (test/ctx0-client-row.test.mjs recipe) ----

/** The composite rows whose activation spawns a world or needs a scene. */
const DISABLED_ROWS = [
  'agent-omp', 'agent-codex', 'agent-pi', 'agent-hermes', 'agent-agy',
  'superd-join-claude', 'directory-picker-browse', 'directory-picker-browse-surface',
  // This injection fixture supplies no native tools/settings or startup service.
  'dashr-repl', 'dashr-url-schemes', 'dashr-welcome-notice', 'dashr-webserver',
  'dashr-hmr', 'dashr-bundle-delivery',
]

function ctx0Home(extraProfileRows) {
  const home = mkdtempSync(join(tmpdir(), 'superd-flag-'))
  const profile = join(home, 'profiles', 'ctx0')
  mkdirSync(join(profile, 'node_modules'), { recursive: true })
  // Source-backed injection fixture; tarball consumer registration is tested separately.
  symlinkSync(LINE, join(profile, 'node_modules', 'super-dsh'), 'dir')
  writeFileSync(join(profile, 'index.html'), '<!doctype html><html><head></head><body></body></html>\n')
  writeFileSync(join(profile, 'package.json'), JSON.stringify({
    name: 'ctx0-replica',
    private: true,
    dsh: { profile: { bundles: ['super-dsh'] } },
  }) + '\n')
  writeFileSync(join(profile, 'cordis.patch.yml'), [
    '# Minimal ctx0 web face: the upstream rows inserted directly (the replica',
    '# carries no dsh-base/dsh-web-app bundle layer).',
    '- insert:',
    "    - id: webserver",
    "      name: '@deepseek-ai/dsh-host-webserver'",
    '      config:',
    '        host: 127.0.0.1',
    '        port: 0',
    "    - id: client-connection",
    "      name: '@deepseek-ai/dsh-client-connection'",
    "    - id: frontend-static",
    "      name: '@deepseek-ai/dsh-host-frontend-static'",
    '      config:',
    `        distIndex: ${join(profile, 'index.html')}`,
    "    - id: credentials",
    "      name: '@deepseek-ai/dsh-credentials-local'",
    '      config:',
    `        dshHome: ${home}`,
    "    - id: modules",
    "      name: '@deepseek-ai/dsh-client-modules'",
    '# World-spawning rows stay off in the unit replica.',
    ...DISABLED_ROWS.flatMap((id) => [`- id: ${id}`, '  disabled: true']),
    ...extraProfileRows,
    '',
  ].join('\n'))
  writeFileSync(join(profile, 'cordis.yml'), [
    '# dsh profile root — an empty entry list. The tree is composed as patches.',
    '[]',
    '',
  ].join('\n'))
  return { home, profile }
}

async function servedCtx0Index(extraProfileRows) {
  const { home, profile } = ctx0Home(extraProfileRows)
  process.env.DSH_HOME = home
  const loaded = loadProfile('dsh', 'ctx0', ANCHOR, home)
  const patches = [...loaded.layers.flatMap(layer => layer.patches), ...loaded.patches]
  const host = new Context()
  await host.plugin(PluginPackages, {
    resolution: await createRuntimeResolution({ installAnchor: ANCHOR, profile: loaded, home }),
  })
  host.provide('profileContext', {
    name: 'ctx0',
    dir: profile,
    patchPath: join(profile, 'cordis.patch.yml'),
    installAnchor: ANCHOR,
    cwd: process.cwd(),
    home,
    startedBundles: ['super-dsh'],
    overlays: [],
  })
  const ctx = await boot('superd-flag', join(profile, 'cordis.yml'), patches, () => { })
  try {
    // Explicit in-process admission: composition assertions, not browser auth.
    const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
    const index = await ctx.webServer.readResource(new Request(ctx.webServer.getOrigin() + '/'), peer)
    assert.equal(index.status, 200)
    return await index.text()
  } finally {
    await ctx.fiber.dispose()
    await host.fiber.dispose()
    rmSync(home, { recursive: true, force: true })
  }
}

// ---- 4. row OFF (explicit): the equivalence bar (zero fusion injections) ---
//
// T-E closeout semantics: with T-C (per-label URL family retired) and T-D
// (world webui rows disabled) landed, OFF means NO foreign entry at all.
// The served ctx0 index still composes the full native face — including the
// Hub UI client row, whose agent rows degrade client-side (inert + hint,
// `switchAffordance`) rather than by composition absence.

test('row off (explicit `enabled: false`): the served ctx0 index carries zero fusion rows', async () => {
  const html = await servedCtx0Index([
    '- id: superd-fusion-transport',
    "  name: 'super-dsh/fusion-transport'",
    '  config:',
    '    enabled: false',
  ])
  // The bar: NO fusion script, NO flag global — not even one extra script tag.
  assert.ok(!html.includes(FUSION_FLAG_GLOBAL), 'no __SUPERD_UI_FUSION__ anywhere on the served page')
  assert.ok(!html.includes('__SUPERD_UI_STATE__'), 'no fusion transport script (its atom marker) anywhere')
  // Control: graph emission is intact, but the retired Better transport bootstrap
  // is not composed (the fixture installs Super alone).
  assert.ok(!html.includes('__DSH_TRANSPORT__'), 'flag-off page has no transport bootstrap')
  assert.ok(html.includes('__DSH_BOOT__'), 'the composition graph is still served')
  // The native face is fully functional: the Hub UI client row composes
  // regardless of the flag (the bare-name row is not gated) — flag-off
  // degradation happens client-side (inert rows + hint), never by absence.
  assert.ok(html.includes('super-dsh/client.js'), 'the Hub UI client row is composed on a flag-off page too')
})

// ---- 4b. flag OFF Hub rows: inert-with-hint, never dead hrefs (T-E) --------
//
// The Hub rows are client-side, so the delivered bundle is the contract
// surface (the ctx0-client-row precedent of pinning the delivered face):
// the flag-off shape must SHIP in the artifact, and the artifact must carry
// NO hyperlink at all — no /<label>/ route exists to reach (T-C), so any
// surviving href would be a dead link.

test('flag off Hub rows: the delivered client half ships the hint and zero hrefs', () => {
  const delivered = readFileSync(join(LINE, 'client', 'index.js'), 'utf8')
  // The chosen shape ships: inert rows + the degradation hint chip.
  assert.ok(delivered.includes(FUSION_OFF_HINT), 'the flag-off hint ships in the delivered bundle')
  // The hint is flag-gated through the SAME discriminator test 2 pins.
  assert.ok(
    delivered.includes(`${FUSION_FLAG_GLOBAL} === true`),
    'the hint rendering rides the flag discriminator, never an unconditional branch',
  )
  // The dead-href red line: NO href anywhere in the bundle CODE, across all
  // four syntactic forms a reintroduction can take — the quoted object key
  // ("href": / ["href"]:), the unquoted JSX prop key this unminified build
  // emits (<a href={…}> compiles to `{href:` / `, href:`), the direct
  // `.href=` DOM write, and setAttribute('href', …). Block comments are
  // stripped first — the retained doc block legitimately mentions the
  // retired href arm and must not trip the guard.
  const code = delivered.replace(/\/\*[\s\S]*?\*\//g, '')
  assert.ok(
    !/["']href["']\s*[:=]|[{,]\s*href\s*:|\[\s*['"]href['"]\s*\]|\.\s*href\b\s*=|setAttribute\s*\(\s*['"]href/.test(code),
    'no href survives in the Hub UI code in any syntactic form — nothing can navigate',
  )
})

// ---- 5. row ON: independent fusion ownership, adjacent pair ----------------

test('row on (shipped default, no Better): fusion owns transport and emits its adjacent flag', async () => {
  // The operator face: the composite patch composes the row with no config, so
  // the fused surface is what ships. A deployment that wants it off restates
  // the row (整行重述 — same id, same name, the config key overridden whole)
  // or drops it from the composition; that face is pinned in test 4.
  const html = await servedCtx0Index([])
  assert.ok(html.includes('__DSH_TRANSPORT__'), 'fusion retains its real transport ownership')
  const fusionAt = html.indexOf('__SUPERD_UI_STATE__')
  const flagAt = html.indexOf(`globalThis["${FUSION_FLAG_GLOBAL}"] = true`)
  assert.ok(fusionAt !== -1, 'the fusion transport script is served')
  assert.ok(flagAt !== -1, 'the flag global is served in its rendered form')
  assert.ok(fusionAt < flagAt, 'flag global follows the fusion script')
  // Adjacency: no other script row opens between the fusion script and its
  // flag global — ONE gated listener pushed both halves together.
  const between = html.slice(fusionAt, flagAt)
  assert.equal(
    [...between.matchAll(/<script/g)].length,
    1,
    'the flag global directly follows the fusion script (one gate, both halves)',
  )
})
