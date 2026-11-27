/** Lazy Pi SDK tree. Only first real use or the explicit prewarm script downloads.
 * The official package resolves from npm without a version pin or lifecycle hooks; native Pi
 * state remains in ~/.pi. Successful imports commit the completion marker last.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
export const SDK_PACKAGE = '@earendil-works/pi-coding-agent';
export interface SdkRuntimeLayout {
    dir: string;
    marker: string;
    lock: string;
    errorLog: string;
}
export function sdkRuntimeLayout(worldHome: string): SdkRuntimeLayout {
    const home = resolve(worldHome), dir = join(home, 'sdk-runtime');
    return { dir, marker: join(home, 'sdk-runtime.json'), lock: join(home, 'sdk-runtime.lock'), errorLog: join(home, 'sdk-runtime.error.log') };
}
export interface SdkRuntimeIdentity {
    pluginVersion: string;
    packageSpec: string;
}
export interface SdkRuntimeRecord extends SdkRuntimeIdentity {
    /** Observed npm result, never an adapter version constraint. */
    packageVersion: string;
    /** An immutable physical npm tree; old successful trees stay available. */
    generation: string;
    entryPath: string;
    installedAt: string;
    moduleKey?: string;
}
export interface SdkRuntimeDeps {
    pluginDir: string;
    pluginVersion: string;
    log(line: string): void;
    run(cmd: string, args: string[], options: {
        cwd: string;
    }): Promise<void>;
}
const pluginRoot = dirname(dirname(fileURLToPath(import.meta.url)));
export function sdkRuntimeIdentity(deps: Pick<SdkRuntimeDeps, 'pluginDir' | 'pluginVersion'>): SdkRuntimeIdentity {
    return { pluginVersion: deps.pluginVersion, packageSpec: SDK_PACKAGE };
}
export function readSdkRuntimeRecord(worldHome: string): SdkRuntimeRecord | undefined {
    try {
        return JSON.parse(readFileSync(sdkRuntimeLayout(worldHome).marker, 'utf8')) as SdkRuntimeRecord;
    }
    catch {
        return undefined;
    }
}
const GENERATION_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
function generationLayout(root: string, generation: string): { dir: string; manifest: string; entry: string } {
    const dir = join(root, generation);
    return { dir, manifest: join(dir, 'package.json'), entry: join(dir, 'node_modules', SDK_PACKAGE, 'dist/index.js') };
}
export function sdkRuntimeReady(worldHome: string, identity: SdkRuntimeIdentity): SdkRuntimeRecord | undefined {
    const layout = sdkRuntimeLayout(worldHome), record = readSdkRuntimeRecord(worldHome);
    if (!record || record.pluginVersion !== identity.pluginVersion || record.packageSpec !== identity.packageSpec || typeof record.packageVersion !== 'string' || record.packageVersion.length === 0 || typeof record.generation !== 'string' || !GENERATION_ID.test(record.generation)) return undefined;
    const generation = generationLayout(layout.dir, record.generation);
    if (record.entryPath !== generation.entry || record.moduleKey !== record.generation) return undefined;
    try {
        // Reject marker traversal and symlinks that escape the owned generation.
        // Legacy fixed-path or pinned markers deliberately cannot pass this check.
        const root = realpathSync(layout.dir);
        const dir = realpathSync(generation.dir);
        const manifest = join(generation.dir, 'node_modules', SDK_PACKAGE, 'package.json');
        if (dir !== join(root, record.generation) || !realpathSync(generation.entry).startsWith(dir + sep) || !realpathSync(manifest).startsWith(dir + sep)) return undefined;
        const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
        if (pkg.name !== SDK_PACKAGE || pkg.version !== record.packageVersion) return undefined;
    } catch { return undefined; }
    return record;
}
export function sdkInstallArgv(): string[] { return ['install', '--ignore-scripts', '--omit=dev', '--omit=optional', '--no-audit', '--no-fund', '--package-lock=false', '--no-save', SDK_PACKAGE]; }
const execFileAsync = promisify(execFile);
export function createSdkRuntimeDeps(pluginDir = pluginRoot): SdkRuntimeDeps {
    const pkg = JSON.parse(readFileSync(join(pluginDir, 'package.json'), 'utf8')) as {
        version: string;
    };
    return { pluginDir, pluginVersion: pkg.version, log: line => process.stderr.write(`[agent-pi-sdk] ${line}\n`), run: async (cmd, args, options) => { await execFileAsync(cmd, args, { ...options, maxBuffer: 64 * 1024 * 1024 }); } };
}
export function hasCachedPiSdk(worldHome: string): boolean { const deps = createSdkRuntimeDeps(); return sdkRuntimeReady(worldHome, sdkRuntimeIdentity(deps)) !== undefined; }
const inflight = new Map<string, Promise<SdkRuntimeRecord>>();
export function ensureSdkRuntime(worldHome: string, deps: SdkRuntimeDeps): Promise<SdkRuntimeRecord> {
    return ensureRuntime(worldHome, deps, false);
}
function ensureRuntime(worldHome: string, deps: SdkRuntimeDeps, forceReinstall: boolean): Promise<SdkRuntimeRecord> {
    const home = resolve(worldHome), identity = sdkRuntimeIdentity(deps), key = `${home}:${JSON.stringify(identity)}`;
    const existing = inflight.get(key);
    if (existing)
        return existing;
    const promise = installRuntime(home, deps, identity, forceReinstall);
    inflight.set(key, promise);
    void promise.finally(() => { if (inflight.get(key) === promise)
        inflight.delete(key); }).catch(() => { });
    return promise;
}
function acquireLock(layout: SdkRuntimeLayout, deps: SdkRuntimeDeps): void {
    for (;;) {
        try {
            mkdirSync(layout.lock);
            writeFileSync(join(layout.lock, 'owner.json'), JSON.stringify({ pid: process.pid }));
            return;
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST')
                throw error;
        }
        let age: number;
        try {
            age = Date.now() - statSync(layout.lock).mtimeMs;
        }
        catch {
            continue;
        }
        let alive = true;
        try {
            const { pid } = JSON.parse(readFileSync(join(layout.lock, 'owner.json'), 'utf8'));
            if (Number.isInteger(pid) && pid > 0) {
                try {
                    process.kill(pid, 0);
                }
                catch (error) {
                    if ((error as NodeJS.ErrnoException).code === 'ESRCH')
                        alive = false;
                }
            }
        }
        catch {
            alive = false;
        }
        if (age > 30 * 60 * 1000 && !alive) {
            deps.log('reclaiming abandoned SDK fetch lock');
            rmSync(layout.lock, { recursive: true, force: true });
            continue;
        }
        throw Error(`pi-sdk: another SDK runtime fetch is in progress (${layout.lock}). Retry when it finishes; remove this directory only if no fetch is running.`);
    }
}
async function importSdkEntry(entry: string, moduleKey?: string): Promise<PiSdkModule> {
    const url = pathToFileURL(entry);
    // Every committed install has a unique physical generation, so both the
    // entry and all relative/transitive imports get a fresh ESM identity.
    // The marker key also keeps all users of one generation on one namespace.
    if (moduleKey !== undefined) url.searchParams.set('superd-runtime', moduleKey);
    const sdk = await import(url.href) as PiSdkModule;
    assertSdkNamespace(sdk, entry);
    return sdk;
}
function assertSdkNamespace(sdk: PiSdkModule, entry: string): void {
    if (typeof sdk.ModelRuntime?.create !== 'function' || typeof sdk.createAgentSession !== 'function' || !['object', 'function'].includes(typeof sdk.SessionManager))
        throw Error(`Pi SDK at ${entry} is incomplete (expected ModelRuntime, createAgentSession and SessionManager)`);
}
/** A fresh process sees current files, including transitive imports. Node's
 * successful ESM cache in this process cannot detect a later disk corruption.
 * Only explicit prewarm/session startup calls this; boot/model lists do not. */
async function validateInstalledEntry(entry: string, moduleKey?: string): Promise<void> {
    const source = `const entry = process.argv[1]; const sdk = await import(entry); (${assertSdkNamespace.toString()})(sdk, entry);`;
    await execFileAsync(process.execPath, ['--input-type=module', '--eval', source, pathToFileURL(entry).href], { maxBuffer: 4 * 1024 * 1024 });
    await importSdkEntry(entry, moduleKey);
}
async function installRuntime(home: string, deps: SdkRuntimeDeps, identity: SdkRuntimeIdentity, forceReinstall: boolean): Promise<SdkRuntimeRecord> {
    const layout = sdkRuntimeLayout(home);
    mkdirSync(home, { recursive: true });
    let locked = false;
    let uncommittedDir: string | undefined;
    let temporaryMarker: string | undefined;
    try {
        acquireLock(layout, deps);
        locked = true;
        const ready = sdkRuntimeReady(home, identity);
        if (ready !== undefined && !forceReinstall) {
            try {
                await validateInstalledEntry(ready.entryPath, ready.moduleKey);
                return ready;
            } catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                deps.log(`cached runtime failed validation; resolving the npm package again: ${detail}`);
                appendFileSync(layout.errorLog, `[${new Date().toISOString()}] cached runtime validation failed: ${detail}\n`);
            }
        }
        // An invalid or incompatible cache must not keep a success marker.
        // Preserve every previously committed physical tree for live sessions.
        rmSync(layout.marker, { force: true });
        mkdirSync(layout.dir, { recursive: true });
        const moduleKey = randomUUID();
        const generation = generationLayout(layout.dir, moduleKey);
        mkdirSync(generation.dir);
        uncommittedDir = generation.dir;
        writeFileSync(generation.manifest, JSON.stringify({ name: 'superd-pi-sdk-runtime', private: true, version: '0.0.0' }) + '\n');
        deps.log(`installing ${SDK_PACKAGE} from npm into ${generation.dir} (no version pin)`);
        // A fresh directory makes npm resolve a new tree and restores damaged
        // files. Reusing a prior node_modules lets npm skip corrupt payloads.
        await deps.run('npm', sdkInstallArgv(), { cwd: generation.dir });
        const pkg = JSON.parse(readFileSync(join(generation.dir, 'node_modules', SDK_PACKAGE, 'package.json'), 'utf8'));
        if (pkg.name !== SDK_PACKAGE || typeof pkg.version !== 'string' || pkg.version.length === 0)
            throw Error('npm installed no identifiable official Pi SDK package');
        await validateInstalledEntry(generation.entry, moduleKey);
        const record = { ...identity, packageVersion: pkg.version as string, generation: moduleKey, entryPath: generation.entry, installedAt: new Date().toISOString(), moduleKey };
        temporaryMarker = `${layout.marker}.${process.pid}.${moduleKey}.tmp`;
        writeFileSync(temporaryMarker, JSON.stringify(record, null, 2) + '\n');
        renameSync(temporaryMarker, layout.marker);
        temporaryMarker = undefined;
        uncommittedDir = undefined;
        rmSync(layout.errorLog, { force: true });
        deps.log(`runtime ready at ${generation.dir}`);
        return record;
    }
    catch (error) {
        if (locked) rmSync(layout.marker, { force: true });
        const detail = error instanceof Error ? error.message : String(error);
        try {
            appendFileSync(layout.errorLog, `[${new Date().toISOString()}] ${detail}\n`);
        }
        catch { }
        throw Error(`pi-sdk: could not fetch ${SDK_PACKAGE} from npm: ${detail}. Prewarm with npm run fetch-sdk-runtime -- <DSH-home>. Trace: ${layout.errorLog}`);
    }
    finally {
        // Only this attempt's never-committed generation is disposable. Native
        // Pi state and previous successful generations are never removed.
        if (uncommittedDir !== undefined) rmSync(uncommittedDir, { recursive: true, force: true });
        if (temporaryMarker !== undefined) rmSync(temporaryMarker, { force: true });
        if (locked)
            rmSync(layout.lock, { recursive: true, force: true });
    }
}
/** Structural boundary checked against the actual installed namespace. No SDK
 * compile-time module or declaration is fabricated in the adapter package. */
export interface PiSdkModule {
    ModelRuntime: {
        create(options?: unknown): Promise<import('./models.js').PiModelRuntimeLike>;
    };
    createAgentSession(options: unknown): Promise<{
        session: import('./pi-client.js').PiSessionLike;
    }>;
    SessionManager: {
        create(cwd: string, sessionDir?: string, options?: unknown): unknown;
        open(path: string, sessionDir?: string, cwdOverride?: string): unknown;
    };
    DefaultResourceLoader: new (options: {
        cwd: string;
        agentDir: string;
        additionalExtensionPaths: string[];
    }) => {
        reload(): Promise<void>;
    };
    getAgentDir(): string;
}
export async function loadPiSdk(worldHome: string): Promise<PiSdkModule> {
    const deps = createSdkRuntimeDeps();
    const record = await ensureSdkRuntime(worldHome, deps);
    try {
        return await importSdkEntry(record.entryPath, record.moduleKey);
    } catch (error) {
        // Protect the small race between validation and the session's import.
        // The forced repair owns the lock and invalidates the marker before npm.
        deps.log(`SDK import failed after validation; repairing once: ${String(error)}`);
        const repaired = await ensureRuntime(worldHome, deps, true);
        return importSdkEntry(repaired.entryPath, repaired.moduleKey);
    }
}
/** Cached loading is read-only: boot/catalog callers cannot accidentally fetch. */
export async function loadCachedPiSdk(worldHome: string): Promise<PiSdkModule> {
    const record = sdkRuntimeReady(worldHome, sdkRuntimeIdentity(createSdkRuntimeDeps()));
    if (record === undefined) throw Error('pi-sdk: runtime is not cached; send a prompt or run fetch-sdk-runtime');
    return importSdkEntry(record.entryPath, record.moduleKey);
}
