import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { SDK_PACKAGE, ensureSdkRuntime, createSdkRuntimeDeps, loadCachedPiSdk } from '../dist/sdk-runtime.js';
const execFileAsync = promisify(execFile);

test('real npm repairs a damaged tree in a new generation and loads the registry version’s transitive exports', {timeout: 30000}, async t => {
    const root = mkdtempSync(join(tmpdir(), 'superd-pi-sdk-npm-'));
    const archives = new Map();
    for (const [version, value] of [['1.0.0', 1], ['2.0.0', 2]]) {
        const stage = join(root, version), pkg = join(stage, 'package');
        mkdirSync(join(pkg, 'dist'), {recursive: true});
        writeFileSync(join(pkg, 'package.json'), JSON.stringify({name: SDK_PACKAGE, version, type: 'module'}));
        writeFileSync(join(pkg, 'dist/leaf.js'), `export const value = ${value};`);
        writeFileSync(join(pkg, 'dist/index.js'), "import {value} from './leaf.js'; export const ModelRuntime={create(){return value}}; export function createAgentSession(){}; export class SessionManager{}");
        const archive = join(root, `sdk-${version}.tgz`);
        await execFileAsync('tar', ['-czf', archive, '-C', stage, 'package']);
        archives.set(version, readFileSync(archive));
    }
    let activeVersion = '1.0.0', requests = 0;
    const server = createServer((request, response) => {
        requests++;
        const url = new URL(request.url, 'http://localhost');
        const match = /^\/sdk-(\d+\.\d+\.\d+)\.tgz$/.exec(url.pathname);
        if (match && archives.has(match[1])) {
            response.writeHead(200, {'content-type': 'application/octet-stream'});
            response.end(archives.get(match[1])); return;
        }
        if (decodeURIComponent(url.pathname) === `/${SDK_PACKAGE}`) {
            const origin = `http://127.0.0.1:${server.address().port}`;
            const versions = Object.fromEntries([...archives.keys()].map(version => [version, {name: SDK_PACKAGE, version, dist: {tarball: `${origin}/sdk-${version}.tgz`}}]));
            response.writeHead(200, {'content-type': 'application/json', 'cache-control': 'no-store'});
            response.end(JSON.stringify({name: SDK_PACKAGE, 'dist-tags': {latest: activeVersion}, versions})); return;
        }
        response.writeHead(404); response.end();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
    const registry = `http://127.0.0.1:${server.address().port}`;
    const userconfig = join(root, 'npmrc'); writeFileSync(userconfig, '');
    const generationPaths = [], deps = {...createSdkRuntimeDeps(), log() {}, run: async (cmd, args, {cwd}) => {
        generationPaths.push(cwd);
        await execFileAsync(cmd, [...args, `--registry=${registry}`, `--cache=${join(root, 'npm-cache')}`, `--userconfig=${userconfig}`, '--fetch-retries=0', '--fetch-timeout=5000'], {cwd, maxBuffer: 4 * 1024 * 1024});
    }};
    const home = join(root, 'world');
    const first = await ensureSdkRuntime(home, deps), sdk1 = await loadCachedPiSdk(home);
    assert.equal(first.packageVersion, '1.0.0'); assert.equal(sdk1.ModelRuntime.create(), 1);
    rmSync(join(dirname(first.entryPath), 'leaf.js'));
    const sameVersionRepair = await ensureSdkRuntime(home, deps);
    assert.equal(sameVersionRepair.packageVersion, '1.0.0');
    assert.notEqual(first.entryPath, sameVersionRepair.entryPath);
    assert.equal(existsSync(join(dirname(sameVersionRepair.entryPath), 'leaf.js')), true, 'real npm restores a missing same-version payload in a fresh tree');
    assert.equal((await loadCachedPiSdk(home)).ModelRuntime.create(), 1);
    writeFileSync(sameVersionRepair.entryPath, 'export const broken = true;');
    activeVersion = '2.0.0';
    const repaired = await ensureSdkRuntime(home, deps), sdk2 = await loadCachedPiSdk(home);
    assert.equal(repaired.packageVersion, '2.0.0'); assert.equal(sdk2.ModelRuntime.create(), 2);
    assert.equal(new Set(generationPaths).size, 3); assert.equal(existsSync(first.entryPath), true);
    assert.equal(sdk1.ModelRuntime.create(), 1, 'an existing session retains its prior namespace');
    const before = requests; activeVersion = '1.0.0';
    await ensureSdkRuntime(home, deps);
    assert.equal(generationPaths.length, 3); assert.equal(requests, before, 'healthy cache makes no npm or registry requests');
});
