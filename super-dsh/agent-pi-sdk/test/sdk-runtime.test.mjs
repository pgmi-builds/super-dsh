import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, utimesSync, readdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ensureSdkRuntime, sdkRuntimeLayout, sdkRuntimeReady, sdkRuntimeIdentity, sdkInstallArgv, SDK_PACKAGE } from '../dist/sdk-runtime.js';
const pluginDir = resolve(import.meta.dirname, '..');
function fixture() {
    const home = mkdtempSync(join(tmpdir(), 'superd-pi-sdk-runtime-'));
    const deps = { pluginDir, pluginVersion: '1.0.0', log() {}, run: async () => {} };
    return { home, deps, layout: sdkRuntimeLayout(home) };
}
function installFixture(dir, version = '0.84.2', value) {
    const base = join(dir, 'node_modules', SDK_PACKAGE), entry = join(base, 'dist/index.js');
    mkdirSync(join(base, 'dist'), { recursive: true });
    writeFileSync(join(base, 'package.json'), JSON.stringify({ name: SDK_PACKAGE, version, type: 'module' }));
    if (value === undefined) {
        writeFileSync(entry, 'export const ModelRuntime = { create() {} }; export function createAgentSession() {}; export const SessionManager = {};\n');
    } else {
        writeFileSync(join(base, 'dist/leaf.js'), `export const value = ${JSON.stringify(value)};`);
        writeFileSync(entry, "import { value } from './leaf.js'; export const ModelRuntime={create(){return value}}; export function createAgentSession(){}; export class SessionManager{}");
    }
    return { dir, base, entry };
}
function installer(f, version) { f.deps.run = async (_cmd, _args, { cwd }) => { installFixture(cwd, version); }; }
function writeRecord(f, record) { writeFileSync(f.layout.marker, JSON.stringify(record)); }

test('npm install resolves the bare official package without a version pin or install hooks', () => {
    assert.deepEqual(sdkInstallArgv(), ['install', '--ignore-scripts', '--omit=dev', '--omit=optional', '--no-audit', '--no-fund', '--package-lock=false', '--no-save', SDK_PACKAGE]);
});
test('first use installs a generation and commits actual version last; healthy and concurrent requests never query npm again', async () => {
    const f = fixture(); let calls = 0, release, cwd;
    f.deps.run = async (cmd, args, opts) => {
        calls++; cwd = opts.cwd;
        assert.equal(cmd, 'npm'); assert.deepEqual(args, sdkInstallArgv());
        assert.equal(dirname(cwd), f.layout.dir); assert.notEqual(cwd, f.layout.dir);
        assert.equal(existsSync(f.layout.marker), false);
        assert.deepEqual(readdirSync(cwd), ['package.json']);
        assert.equal(JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')).dependencies, undefined);
        await new Promise(r => release = r); installFixture(cwd, '8.2.0');
    };
    const first = ensureSdkRuntime(f.home, f.deps), second = ensureSdkRuntime(f.home, f.deps); release();
    const [a, b] = await Promise.all([first, second]);
    assert.deepEqual(a, b); assert.equal(a.packageVersion, '8.2.0'); assert.equal(a.generation, a.moduleKey);
    assert.equal(cwd, join(f.layout.dir, a.generation));
    assert.ok(sdkRuntimeReady(f.home, sdkRuntimeIdentity(f.deps)));
    await ensureSdkRuntime(f.home, f.deps); assert.equal(calls, 1);
});
test('failed fetch removes only its uncommitted generation and leaves trace; retry heals', async () => {
    const f = fixture(); let failedDir;
    f.deps.run = async (_cmd, _args, {cwd}) => { failedDir = cwd; throw Error('registry offline'); };
    await assert.rejects(ensureSdkRuntime(f.home, f.deps), /registry offline.*fetch-sdk-runtime.*sdk-runtime.error.log/);
    assert.equal(existsSync(f.layout.marker), false); assert.equal(existsSync(failedDir), false);
    assert.match(readFileSync(f.layout.errorLog, 'utf8'), /registry offline/); assert.equal(existsSync(f.layout.lock), false);
    installer(f); await ensureSdkRuntime(f.home, f.deps); assert.equal(existsSync(f.layout.errorLog), false);
});
test('readiness requires package name/version, identity and a confined immutable generation', async () => {
    const f = fixture(); installer(f); const record = await ensureSdkRuntime(f.home, f.deps), identity = sdkRuntimeIdentity(f.deps);
    assert.equal(sdkRuntimeReady(f.home, {...identity, packageSpec: 'other'}), undefined);
    assert.equal(sdkRuntimeReady(f.home, {...identity, pluginVersion: 'other'}), undefined);
    writeRecord(f, {...record, generation: '../outside'}); assert.equal(sdkRuntimeReady(f.home, identity), undefined);
    writeRecord(f, {...record, entryPath: join(f.layout.dir, 'node_modules', SDK_PACKAGE, 'dist/index.js')}); assert.equal(sdkRuntimeReady(f.home, identity), undefined);
    writeRecord(f, record);
    const manifest = join(dirname(record.entryPath), '../package.json');
    writeFileSync(manifest, JSON.stringify({name:'other',version:record.packageVersion})); assert.equal(sdkRuntimeReady(f.home, identity), undefined);
    writeFileSync(manifest, JSON.stringify({name:SDK_PACKAGE,version:'other'})); assert.equal(sdkRuntimeReady(f.home, identity), undefined);
    writeFileSync(manifest, JSON.stringify({name:SDK_PACKAGE,version:record.packageVersion,type:'module'}));
    rmSync(record.entryPath); assert.equal(sdkRuntimeReady(f.home, identity), undefined);
    writeFileSync(f.layout.marker, 'broken'); assert.equal(sdkRuntimeReady(f.home, identity), undefined);
});
test('a symlink outside the physical generation cannot satisfy readiness',async()=>{
    const f=fixture(); installer(f); const record=await ensureSdkRuntime(f.home,f.deps);
    const outside=mkdtempSync(join(tmpdir(),'superd-pi-external-entry-')),entry=join(outside,'entry.js');
    writeFileSync(entry,readFileSync(record.entryPath));rmSync(record.entryPath);symlinkSync(entry,record.entryPath);
    assert.equal(sdkRuntimeReady(f.home,sdkRuntimeIdentity(f.deps)),undefined);
});
test('active external lock fails actionably, abandoned lock is reclaimed', async () => {
    const f = fixture(); mkdirSync(f.layout.lock); writeFileSync(join(f.layout.lock, 'owner.json'), JSON.stringify({pid: process.pid}));
    await assert.rejects(ensureSdkRuntime(f.home, f.deps), /fetch.*progress/);
    writeFileSync(join(f.layout.lock, 'owner.json'), JSON.stringify({pid: 99999999})); utimesSync(f.layout.lock, new Date(0), new Date(0));
    installer(f); await ensureSdkRuntime(f.home, f.deps);
});
test('failed smoke import never commits a generation; retry imports a new physical tree', async () => {
    const f = fixture(); let calls=0,failedDir;
    f.deps.run=async(_cmd,_args,{cwd})=>{const files=installFixture(cwd);if(++calls===1){failedDir=cwd;writeFileSync(files.entry,'export const broken=true;')}};
    await assert.rejects(ensureSdkRuntime(f.home,f.deps),/incomplete/);
    assert.equal(existsSync(f.layout.marker),false);assert.equal(existsSync(failedDir),false);
    const record=await ensureSdkRuntime(f.home,f.deps);assert.equal(calls,2);assert.ok(sdkRuntimeReady(f.home,sdkRuntimeIdentity(f.deps)));assert.ok(record.generation);
});
test('corrupt entry repair installs a new generation and preserves the prior committed tree',async()=>{
    const f=fixture();let installs=0;f.deps.run=async(_cmd,_args,{cwd})=>{installs++;installFixture(cwd)};
    const before=await ensureSdkRuntime(f.home,f.deps);writeFileSync(before.entryPath,'export const broken=true;');
    const after=await ensureSdkRuntime(f.home,f.deps);assert.equal(installs,2);assert.notEqual(after.entryPath,before.entryPath);
    assert.equal(existsSync(before.entryPath),true);assert.ok(sdkRuntimeReady(f.home,sdkRuntimeIdentity(f.deps)));
});
test('transitive repair and registry version changes use fresh exports while live old holders retain theirs',async()=>{
    const f=fixture();let value=1,version='1.0.0';const roots=[];
    f.deps.run=async(_cmd,_args,{cwd})=>{roots.push(cwd);installFixture(cwd,version,value)};
    const first=await ensureSdkRuntime(f.home,f.deps),sdk1=await import(pathToFileURL(first.entryPath).href);
    assert.equal(sdk1.ModelRuntime.create(),1);const oldLeaf=join(dirname(first.entryPath),'leaf.js');rmSync(oldLeaf);
    value=2;version='2.0.0';const second=await ensureSdkRuntime(f.home,f.deps),sdk2=await import(pathToFileURL(second.entryPath).href);
    assert.notEqual(roots[0],roots[1]);assert.notEqual(first.entryPath,second.entryPath);assert.equal(second.packageVersion,'2.0.0');assert.equal(sdk2.ModelRuntime.create(),2);
    assert.equal(existsSync(first.entryPath),true);assert.equal(sdk1.ModelRuntime.create(),1);
});
test('failed corrupt-cache repair removes its new tree and marker, retaining old generations and unrelated data',async()=>{
    const f=fixture();installer(f);const first=await ensureSdkRuntime(f.home,f.deps);
    writeFileSync(first.entryPath,'export const broken=true;');const sentinel=join(f.home,'user-data.txt');writeFileSync(sentinel,'keep');let failedDir;
    f.deps.run=async(_cmd,_args,{cwd})=>{failedDir=cwd;throw Error('repair offline')};
    await assert.rejects(ensureSdkRuntime(f.home,f.deps),/repair offline.*fetch-sdk-runtime/);
    assert.equal(existsSync(f.layout.marker),false);assert.match(readFileSync(f.layout.errorLog,'utf8'),/repair offline/);
    assert.equal(existsSync(failedDir),false);assert.equal(existsSync(first.entryPath),true);assert.equal(readFileSync(sentinel,'utf8'),'keep');
});
test('a healthy cache keeps its observed version without consulting registry updates',async()=>{
    const f=fixture();let version='1.7.0',installs=0;
    f.deps.run=async(_cmd,_args,{cwd})=>{installs++;installFixture(cwd,version)};
    const first=await ensureSdkRuntime(f.home,f.deps);assert.equal(first.packageVersion,'1.7.0');
    version='99.1.0';await ensureSdkRuntime(f.home,f.deps);assert.equal(installs,1);
    writeFileSync(first.entryPath,'export const broken=true;');const repaired=await ensureSdkRuntime(f.home,f.deps);assert.equal(repaired.packageVersion,'99.1.0');assert.equal(installs,2);
});
