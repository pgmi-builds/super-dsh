/**
 * spawnWorld (S2): spawn a sibling ROOT context for a foreign agent world
 * from the CTX0 tree — the library form of the PoC (ADR 0008 mechanism,
 * .scratch/multi-context-poc/spawner2.mjs collapsed into a function).
 *
 * AW-A posture: SHARED home (ADR 0008 constraint 2 fallback). The ctxN
 * `dshHomePath` service override is an AW-C1 item (spec §三/§十一.2) — the
 * boot() provide/prepare ordering fact is pinned by
 * test/boot-prepare-ordering.test.mjs. Data detachment at this stage comes
 * from the adapter side (foreign app-home redirection, spec §七).
 *
 * Profile resolution (2026-09-25 upstream alignment —
 * docs/specs/world-resolution-upstream): loadProfile(name, profileName,
 * installAnchor, home) reads profiles under `<home>/profiles/<profileName>`
 * and writes nothing to disk. Before boot imports a single row, spawnWorld
 * publishes THIS world into the HOST's live resolution table (the successor
 * contract's sanctioned surface: an added linkedRoot covering the world
 * tree + added table entries for the world's own `@pgmi-builds` packages +
 * a generated peerDependencies block in the world profile manifest for
 * routeLinked's peer gate). The world config's bare row names then resolve
 * through the same interception the launcher uses; the per-world bare-URL
 * farms and bareModuleBaseUrl are gone.
 */
import { loadProfile, boot, composeEntries, createRuntimeResolution, type ProfileContext, type RuntimeResolution } from '@deepseek-ai/dsh-app-boot'
import { provideCmdline } from '@deepseek-ai/dsh-cmdline'
import * as IncludeYaml from '@deepseek-ai/cordis-plugin-include'
import * as yaml from 'js-yaml'
import { existsSync, writeFileSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { superdTrustedHosts } from './world-mount.js'
import { widenWorldResolution } from './world-resolution.js'

/** Preserve the composing host's official YAML dialect across supported APIs. */
export function stringifyWorldEntries(entries: unknown): string {
  const native = IncludeYaml as unknown as {
    stringifyEntryYaml?: (entries: unknown, options: { lineWidth: number }) => string
    entryListSchema?: yaml.Schema
  }
  if (typeof native.stringifyEntryYaml === 'function') return native.stringifyEntryYaml(entries, { lineWidth: -1 })
  if (native.entryListSchema !== undefined) return yaml.dump(entries, { schema: native.entryListSchema, lineWidth: -1, noRefs: true })
  throw new Error('spawn-world: host Include exposes no supported native YAML serializer')
}

/**
 * The host (ctx0) surface spawnWorld needs: cordis `ctx.get`, which locates
 * the launcher's `pluginPackages` table and `profileContext` facts. Structural
 * on purpose — adapters pass their own minimal host context.
 */
export interface WorldHostSurface {
  get(name: string): unknown
}
import { pathToFileURL } from 'node:url'

export interface SpawnWorldOptions {
  /** App name for the spawned root (also its fiber label). */
  appName: string
  /** Profile directory name under `<home>/profiles/`. */
  profileName: string
  /** package.json of the @deepseek-ai installation that owns the bundle closure. */
  installAnchor: string
  /**
   * The world's own home root: profiles resolve from `<home>/profiles/<name>`.
   * The caller passes the NESTED root (`<line home>/agents/<label>`) — every
   * runtime owns one root, nothing is shared between runtimes.
   */
  home: string
  /**
   * The world's DSH data root (sessions / settings / workspaces). Defaults to
   * {@link home}. When it differs from `home`, the child tree's `dshHomePath`
   * service is overridden in the boot `prepare` slot — which runs AFTER boot's
   * own provide and BEFORE the plugin tree mounts, so every `!!js
   * dshHomePath(...)` expression in the composition resolves inside this root
   * (ADR 0008 constraint 2: per-context home can only be an in-tree service
   * override; `process.env` is a shared resolver).
   */
  dataHome?: string
  /** Extra patch layers appended after the profile's own (e.g. an adapter's insert row). */
  extraPatches?: Parameters<typeof boot>[2]
  /**
   * The host (ctx0) context. When it carries the launcher's `pluginPackages`
   * table, spawnWorld republishes a widened successor so this world's tree
   * resolves through the host table exactly like a launcher profile (spec
   * §2.1). Table-less harnesses (unit tests, embedders) omit it and keep
   * native resolution.
   */
  host?: WorldHostSurface
}

/**
 * Republish the host's live resolution with THIS world added as a linked
 * root (spec §2.1, contract-legal form): `profilesDir`/`profileDir` are
 * frozen per process ("a successor cannot change its profile scope"), so
 * the world tree joins the table the way the successor contract sanctions —
 * an added linkedRoot covering `<worldHome>`, added entries for the world's
 * own `@pgmi-builds` packages (routeLinked resolves names from the table),
 * and a generated `peerDependencies` block in the world profile manifest
 * (routeLinked's peer gate reads the importer's ancestor manifests; the
 * peers are the composed rows' bare names — deterministic, regenerated on
 * every spawn, so upstream row additions self-heal on the next boot).
 *
 * Faithful reconstruction — reload the launcher's profile from
 * `profileContext` facts and recompute: the service exposes no `current`,
 * and a plugin add between host boot and now is picked up for free (each
 * spawn re-publishes; worlds are spawn-time facts and never recompose, so a
 * later host-side replace can only affect the next spawn).
 */
async function publishWorldInHostResolutionTurn(
  packages: { replace(successor: RuntimeResolution): void },
  launcher: ProfileContext,
  opts: SpawnWorldOptions,
  worldProfileDir: string,
  peerNames: ReadonlySet<string>,
): Promise<void> {
  const profile = loadProfile('dsh', launcher.name, launcher.installAnchor, launcher.home)
  const base = await createRuntimeResolution({ installAnchor: launcher.installAnchor, profile, home: launcher.home })
  // routeLinked's peer gate: the gate reads ancestor manifests of the
  // IMPORTER — and ctx.baseUrl is a DIRECTORY URL with a trailing slash, so
  // the resolver's dirname() lands on `<worldHome>/profiles`, one level
  // above the profile itself. Peers therefore go into BOTH manifests (the
  // world profile's own and the profiles-level directory), regenerated
  // idempotently on every spawn — upstream row additions self-heal next boot.
  const peers = Object.fromEntries([...peerNames].sort().map((name) => [name, '*']))
  for (const manifestDir of [worldProfileDir, join(opts.home, 'profiles')]) {
    const manifestPath = join(manifestDir, 'package.json')
    const manifest = existsSync(manifestPath)
      ? JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>
      : { name: `superd-${opts.appName}-profiles`, private: true }
    manifest.peerDependencies = peers
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
  }
  // The world's own packages become table entries (targets = the realpaths of
  // the profile-local links provisionWorldProfile wrote). declarer MUST be a
  // manifest PATH: the ESM interception rewrites the resolve parent to it
  // (pathToFileURL(route.entry.declarer)).
  const declarer = join(worldProfileDir, 'package.json')
  const worldScope = join(worldProfileDir, 'node_modules', '@pgmi-builds')
  const baseNames = new Set(base.entries.map((entry) => entry.name))
  // R0 scan guard: a dsh-base world has NO farm — a missing scope is not a
  // publish failure, just nothing to add (existsSync before readdirSync).
  for (const name of existsSync(worldScope) ? readdirSync(worldScope, { withFileTypes: true }) : []) {
    if (!name.isDirectory() && !name.isSymbolicLink()) continue
    const pkgName = `@pgmi-builds/${name.name}`
    // A profile-declared package already covers the name (a consumer who
    // properly installed our subpackages) — the base entry wins, never assert
    // a divergent mapping over it.
    if (baseNames.has(pkgName)) continue
    const packageDir = realpathSync(join(worldScope, name.name))
    const pkgManifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as { version?: string }
    // FIRST-WRITE-WINS: shared names (every world publishes superd-hub) must
    // keep the first publisher's declarer — overwriting it with another
    // world's manifest path trips "replacing X requires a process restart"
    // (dev3 0.1.3-u evidence). Any manifest path satisfies the ESM redirect;
    // the peer gate reads the IMPORTER's ancestors, not the declarer.
    if (!publishedEntries.has(pkgName)) {
      publishedEntries.set(pkgName, { name: pkgName, packageDir, version: pkgManifest.version, declarer, scope: 'profile' as const })
    }
  }
  const rootName = `superd-world-${opts.appName}`
  if (!publishedRoots.has(rootName)) {
    publishedRoots.set(rootName, { name: rootName, realPath: opts.home })
  }
  packages.replace(widenWorldResolution(
    base,
    { installAnchor: launcher.installAnchor, home: launcher.home, profileDir: profile.dir },
    publishedEntries.values(),
    publishedRoots.values(),
  ))
}

/** Bare package name of a module specifier (`@scope/pkg/sub` → `@scope/pkg`). */
function barePackageNameOf(specifier: string): string | undefined {
  if (!specifier || specifier[0] === '.' || specifier[0] === '/' || specifier[0] === '#' || specifier.includes(':')) return undefined
  const first = specifier.indexOf('/')
  if (specifier[0] !== '@') return first < 0 ? specifier : specifier.slice(0, first)
  if (first < 0) return
  const second = specifier.indexOf('/', first + 1)
  return second < 0 ? specifier : specifier.slice(0, second)
}

/**
 * Cross-spawn accumulation (spec §2.1, dev3 0.1.3-t evidence): the service
 * exposes no `current`, and every reconstruction starts from a fresh base —
 * a successor that DROPS a prior world's additions trips the contract
 * ("replacing X requires a process restart") and every world after the
 * first falls back to native resolution. Each spawn therefore merges its
 * additions into this process-wide accumulator, and successors always carry
 * the union. Values are deterministic per world (stable worldHome and pack
 * paths), so re-spawns re-assert identical mappings — contract-stable.
 */
const publishedEntries = new Map<string, RuntimeResolution['entries'][number]>()
const publishedRoots = new Map<string, { name: string; realPath: string }>()

/**
 * Serializes table publishing: the six world spawns run concurrently, and
 * interleaved reconstruct→replace cycles assert divergent successors against
 * a mid-flight current (dev3 0.1.3-u evidence). One publish at a time; a
 * failed turn never blocks the next (the caller's fail-soft handles it).
 */
let publishQueue: Promise<void> = Promise.resolve()

async function publishWorldInHostResolution(
  host: WorldHostSurface,
  opts: SpawnWorldOptions,
  worldProfileDir: string,
  peerNames: ReadonlySet<string>,
): Promise<void> {
  const packages = host.get('pluginPackages') as { replace(successor: RuntimeResolution): void } | undefined
  const launcher = host.get('profileContext') as ProfileContext | undefined
  if (packages === undefined || launcher?.installAnchor === undefined || launcher.home === undefined || launcher.name === undefined) return
  const turn = publishQueue.catch(() => {}).then(() =>
    publishWorldInHostResolutionTurn(packages, launcher, opts, worldProfileDir, peerNames))
  publishQueue = turn
  await turn
}

export async function spawnWorld(opts: SpawnWorldOptions) {
  const profile = loadProfile(opts.appName, opts.profileName, opts.installAnchor, opts.home)
  // THE FILE IS THE COMPOSITION (0.1.7 alignment): compose every layer
  // (bundle patches in profile order + profile patch + spawn extras like
  // worldMountPatches) ONCE here and write the FINAL row list into the
  // include file. Boot mounts it with NO patch stream. Rationale: the
  // include's runtime patch application provably dropped the spawn-time
  // worldMountPatches in nested boots (webserver re-enabled on 3080, world
  // rows gone — 2026-09-24 alignment evidence), while the composition itself
  // is deterministic and dumpable with the loader's own dialect (`!!js`
  // preserved via entryListSchema).
  const composed = composeEntries(profile.layers.map((l) => l.patches).concat([profile.patches, ...(opts.extraPatches ?? [])]), () => {})
  writeFileSync(
    join(profile.dir, 'cordis.yml'),
    stringifyWorldEntries(composed),
  )
  const patches: Parameters<typeof boot>[2] = []
  // RC1's configuration editor recomposes from profile layers and overlay
  // paths even when HMR is disabled. Insertions already live in cordis.yml;
  // replay only row patches to preserve the world's spawn-time posture.
  const replay = (opts.extraPatches ?? []).filter((patch) => !('insert' in patch))
  const overlayPaths = replay.length === 0 ? [] : [join(profile.dir, 'world-reconcile.patch.yml')]
  if (overlayPaths.length !== 0) writeFileSync(overlayPaths[0], stringifyWorldEntries(replay))
  if (process.env.SUPERD_TRACE === '1') {
    // Alignment diagnostics: what the world tree will actually compose.
    try {
      const rows = composed
      const pick = (id: string) => rows.find((r) => r.id === id)
      for (const id of ['webserver', 'hmr', 'web-runtime', 'client-hmr', 'modules', 'superd-world-mount', 'superd-hub', 'agent-preset-registry']) {
        const row = pick(id)
        process.stderr.write(`[spawn-world:${opts.appName}] ${id}: ${row === undefined ? 'ABSENT' : JSON.stringify({ disabled: row.disabled, inject: 'inject' in row ? row.inject : undefined, name: row.name })}\n`)
      }
      process.stderr.write(`[spawn-world:${opts.appName}] composed rows: ${rows.length}\n`)
      process.stderr.write(`[spawn-world:${opts.appName}] patches tail: ${JSON.stringify(patches.slice(-3).map((p) => p.id ?? (Array.isArray(p.insert) ? `insert(${p.insert.length})` : '?')))}\n`)
    } catch (cause) {
      process.stderr.write(`[spawn-world:${opts.appName}] trace compose failed: ${String(cause)}\n`)
    }
  }
  // Host table first (spec §2.1): publish this world as a linked root of the
  // live resolution BEFORE boot() mounts the root include — the world config's
  // bare row names then resolve through the same interception the launcher
  // uses. Fail-soft: a table-less or hostile host degrades to native
  // resolution (the world fails loudly on its first missing import, never the
  // host).
  if (opts.host !== undefined) {
    try {
      const peerNames = new Set<string>()
      for (const row of composed as ReadonlyArray<{ name?: unknown; inject?: unknown; config?: unknown }>) {
        // The adaptive picker creates one of these entries at runtime rather
        // than naming either backend in the configuration tree. Linked-world
        // resolution still needs both names at that tree's peer gate.
        if (row.name === '@deepseek-ai/dsh-host-directory-picker-auto') {
          peerNames.add('@deepseek-ai/dsh-host-directory-picker-browse')
          peerNames.add('@deepseek-ai/dsh-host-directory-picker-native')
        }
        // Configured Typert contributors resolve from the config tree even
        // when they do not have a plugin row of their own.
        const config = row.name === '@deepseek-ai/dsh-typert-loader' && row.config !== null && typeof row.config === 'object'
          ? row.config as { packages?: unknown }
          : undefined
        for (const specifier of [
          ...(typeof row.name === 'string' ? [row.name] : []),
          ...(Array.isArray(row.inject) ? row.inject.filter((s): s is string => typeof s === 'string') : []),
          ...(Array.isArray(config?.packages) ? config.packages.filter((s): s is string => typeof s === 'string') : []),
        ]) {
          const bare = barePackageNameOf(specifier)
          if (bare !== undefined) peerNames.add(bare)
        }
      }
      await publishWorldInHostResolution(opts.host, opts, profile.dir, peerNames)
    } catch (cause) {
      process.stderr.write(`[spawn-world:${opts.appName}] host table publishing failed (${String(cause)}) — falling back to native resolution\n`)
    }
  }
  // Embedding-host facts via the PUBLIC cmdline API (risk-2 probe: boot owns
  // dshHomePath, so the prepare slot is for OUR provides — cmdlineArgs is not
  // boot-provided and upstream documents the empty-args embedding path).
  // Worlds take no flags and never open a browser; exit = dispose own fiber.
  // LAN authorities for the world's trust fence (deploy-level, env-driven):
  // the world webserver must accept the Host the browser actually sends.
  // (Same derivation worldMountPatches carries into the mount row's neutral
  // webRuntime facts — one source, `superdTrustedHosts`.)
  const trusted = superdTrustedHosts(process.env.SUPERD_TRUSTED_HOSTS)
    .flatMap((h) => ['--trusted-host', h])
  let fiber: { dispose(): unknown } | undefined
  // Launcher parity (0.1.7): a profileContext-carrying tree runs the profile
  // HMR row, whose init REQUIRES the appReady service (otherwise "Profile HMR
  // requires application readiness"). The launcher owns the readiness signal
  // and commits it after boot settles — worlds do the same inline.
  let appReadyCommitted = false
  const appReadyListeners = new Set<() => void>()
  const appReady = {
    service: {
      onReady(listener: () => void): () => void {
        if (appReadyCommitted) {
          listener()
          return () => {}
        }
        appReadyListeners.add(listener)
        return () => { appReadyListeners.delete(listener) }
      },
    },
    commit(): void {
      if (appReadyCommitted) return
      appReadyCommitted = true
      for (const listener of [...appReadyListeners]) listener()
      appReadyListeners.clear()
    },
  }
  const ctxW = await boot(opts.appName, join(profile.dir, 'cordis.yml'), patches, (ctx) => {
    provideCmdline(ctx, {
      args: ['--no-open', ...trusted],
      exit: () => { void fiber?.dispose() },
      ready: appReady.service,
    })
    // This tree reads its own home from here on: sessions, settings.yaml,
    // workspace store — all under the world's nested root.
    //
    // `set` (not `provide`): boot already registered `dshHomePath` on this
    // root, and cordis refuses a second `provide` in the same scope
    // ("service … has been registered at <root>"). `set` is the documented
    // "overwrite a provided service's value" path for the owning fiber, which
    // the prepare slot is — and ADR 0008 constraint 2 prescribes exactly this
    // in-tree override (process.env is a shared resolver and must not change).
    if (opts.dataHome !== undefined) {
      const dataHome = opts.dataHome
      ctx.set('dshHomePath', (...segments: string[]) => join(dataHome, ...segments))
    }
    // 0.1.7: profile-mounted services (settings …) inject `profileContext`,
    // which only runProfile's prepare slot used to provide. Worlds boot
    // directly, so provide the equivalent here — without it every world's
    // provider row pends on `waiting for service: settings`. This also arms
    // the row-admission compatibility preflight inside world trees (it no-ops
    // without a profileContext, which would leave world rows unjudged).
    const worldProfileContext = {
      name: opts.appName,
      dir: profile.dir,
      patchPath: profile.patchPath,
      installAnchor: opts.installAnchor,
      cwd: process.cwd(),
      home: opts.home,
      startedBundles: profile.layers.map((l) => l.packageName),
      // Spawn row patches must also survive configuration editor reconciliation.
      overlayPaths,
      // rc.3 reads parsed overlays directly (`...context.overlays`). Keep its
      // documented empty input too; alpha2 consumes only overlayPaths.
      overlays: [],
      telemetryDisabledEnv: process.env.DSH_TELEMETRY_DISABLED,
    }
    ctx.provide('profileContext', worldProfileContext)
  })
  fiber = ctxW.fiber
  // Launcher parity: commit readiness only when the world tree actually
  // settled with a Loader (runProfile's same condition).
  if (ctxW.get('loader') !== undefined) appReady.commit()
  return ctxW
}
