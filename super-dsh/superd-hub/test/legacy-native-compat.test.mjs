import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

// Optional real installed-host matrix, never a fabricated WebServer/Connection.
// Run with SUPERD_LEGACY_DSH_ANCHOR=<rc.3 installation>/package.json.
const anchor = process.env.SUPERD_LEGACY_DSH_ANCHOR
const dist = new URL('../dist/', import.meta.url).href
function legacy(code) {
  const setup = `
    import { registerHooks } from 'node:module';
    import assert from 'node:assert/strict';
    const anchor = ${JSON.stringify(anchor ? pathToFileURL(anchor).href : '')};
    // Bind all native imports to ONE real legacy graph, including Hub imports.
    registerHooks({ resolve(specifier, context, nextResolve) {
      return nextResolve(specifier, specifier.startsWith('@deepseek-ai/') ? { ...context, parentURL: anchor } : context);
    } });
    const dist = ${JSON.stringify(dist)};
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', setup + code], { env: process.env, encoding: 'utf8', timeout: 20000 })
  assert.equal(result.status, 0, result.stderr || result.error?.message || result.stdout)
}

test('real legacy Include imports spawn-world and preserves its official !!js dialect', { skip: !anchor }, () => legacy(`
  const { stringifyWorldEntries } = await import(dist + 'spawn-world.js');
  const Include = await import('@deepseek-ai/cordis-plugin-include');
  const { createRequire } = await import('node:module');
  const yaml = createRequire(anchor)('js-yaml');
  assert.equal(typeof Include.stringifyEntryYaml, 'undefined', 'matrix must actually exercise the legacy namespace');
  const source = '- id: sample\\n  name: sample\\n  config:\\n    value: !!js process.env.SUPERD_FIXTURE_VALUE\\n';
  const entries = yaml.load(source, { schema: Include.entryListSchema });
  const dumped = stringifyWorldEntries(entries);
  assert.match(dumped, /!!js/);
  assert.deepEqual(yaml.load(dumped, { schema: Include.entryListSchema }), entries);
`))

test('real legacy world profile context supports native readProfilePatches', { skip: !anchor }, () => legacy(`
  const { spawnWorld } = await import(dist + 'spawn-world.js');
  const { readProfilePatches } = await import('@deepseek-ai/dsh-app-boot');
  const { mkdir, mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const home = await mkdtemp(join(tmpdir(), 'hub-legacy-world-'));
  let world;
  try {
    const dir = join(home, 'profiles', 'legacy-world');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'legacy-world', private: true, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base'] } } }));
    world = await spawnWorld({ appName: 'hub-legacy-world-fixture', profileName: 'legacy-world', installAnchor: fileURLToPath(anchor), home });
    const context = world.get('profileContext');
    assert.deepEqual(context.overlays, []);
    assert.deepEqual(context.overlayPaths, []);
    assert.ok(Array.isArray(readProfilePatches('legacy-world-fixture', context)));
    assert.ok(world.get('sessions'), 'real legacy base world must boot its native services');
  } finally {
    await world?.fiber.dispose();
    await rm(home, { recursive: true, force: true });
  }
`))

test('real legacy native admit owns Hub HTTP/WS, PTY and file admission; launch URL stays native', { skip: !anchor }, () => legacy(`
  const { Context } = await import('@deepseek-ai/cordis');
  const { WebServer } = await import('@deepseek-ai/dsh-host-webserver');
  const Credentials = await import('@deepseek-ai/dsh-credentials-local');
  const Connection = await import('@deepseek-ai/dsh-client-connection');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createRequire } = await import('node:module');
  const { WebSocket } = createRequire(dist + 'hub-route.js')('ws');
  const { registerHubRoute } = await import(dist + 'hub-route.js');
  const { registerPtyExecutor, PTY_EXEC_PATH } = await import(dist + 'exec-pty-rpc.js');
  const { registerRemoteFileRpc, REMOTE_FILE_PATH } = await import(dist + 'remote-file-rpc.js');
  const { pairingTokenUrl } = await import(dist + 'pairing-auth.js');
  const home = await mkdtemp(join(tmpdir(), 'hub-legacy-native-'));
  const ctx = new Context(), disposers = [];
  try {
    await ctx.plugin(Credentials.default, { path: join(home, '.credentials.yaml'), dshHome: home, watch: false }).await();
    await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 }).await();
    await ctx.plugin(Connection, { trustedHosts: [], cookieMaxAgeDays: 30 }).await();
    const real = ctx.get('webServer'), connection = ctx.get('connection');
    assert.equal(connection.authentication, undefined);
    assert.equal(typeof connection.admit, 'function');
    const origin = 'http://127.0.0.1:' + real.port;
    disposers.push(real.register({ kind: 'exact', path: '/', handler(req, res) {
      if (connection.authorizeIndex(req, res)) { res.writeHead(200); res.end('fixture'); }
    } }));
    const nativeUrl = connection.authenticatedUrl(origin + '/');
    assert.ok(pairingTokenUrl(ctx, origin) === nativeUrl, 'launch URL must come from the official legacy method');
    const minted = await fetch(nativeUrl, { redirect: 'manual' });
    assert.equal(minted.status, 303);
    const cookie = (minted.headers.get('set-cookie') ?? '').split(';')[0];
    assert.ok(cookie.startsWith('dsh-auth-'));
    const gateway = { async dispatchRpc() { return { ok: true, value: 'native-owner' } }, openWireStream() { return (async function*(){})() } };
    disposers.push(registerHubRoute({ real, admissionContext: ctx, gatewayOf: label => label === 'codex' ? { gateway } : undefined }));
    disposers.push(await registerPtyExecutor(real, { admissionContext: ctx }));
    disposers.push(await registerRemoteFileRpc(real, { admissionContext: ctx }));
    const endpoint = origin + '/hub/api/session.list?agent=codex';
    const { request } = await import('node:http');
    // node:http sends the explicitly selected Host. fetch may replace that
    // forbidden header; a malformed RPC body then misleadingly yields400.
    const post = headers => new Promise((resolve, reject) => {
      const req = request(endpoint, { method: 'POST', headers: { 'content-type': 'application/json', ...headers } }, res => {
        res.resume(); res.once('end', () => resolve(res.statusCode));
      });
      req.once('error', reject);
      req.end(JSON.stringify({ type: 'client-request', rpcId: 'legacy-fixture', method: 'session.list', payload: {} }));
    });
    for (const [headers, status] of [[{},401], [{ cookie, origin: 'https://blocked.invalid' },403], [{ cookie, host: 'blocked.invalid' },403], [{ cookie },200]]) {
      assert.equal(await post(headers), status, 'native HTTP fence for header names: ' + Object.keys(headers).join(','));
    }
    const upgrade = (path, headers) => new Promise((resolve, reject) => {
      const socket = new WebSocket(origin.replace('http:', 'ws:') + path, { headers });
      socket.on('error', reject);
      socket.once('unexpected-response', (_req, response) => { response.resume(); resolve(response.statusCode); socket.terminate() });
      socket.once('open', () => { socket.once('close', () => resolve(101)); socket.terminate() });
    });
    for (const path of ['/hub/api/remote.mux?agent=codex', PTY_EXEC_PATH, REMOTE_FILE_PATH]) {
      assert.equal(await upgrade(path, {}), 401);
      assert.equal(await upgrade(path, { cookie, origin: 'https://blocked.invalid' }), 403);
      assert.equal(await upgrade(path, { cookie, host: 'blocked.invalid' }), 403);
      assert.equal(await upgrade(path, { cookie }), 101);
    }
    const { createWorldPeers } = await import(dist + 'world-peers.js');
    const destination = new Context();
    await destination.plugin(Credentials.default, { path: join(home, 'destination.yaml'), dshHome: home, watch: false }).await();
    await destination.plugin(WebServer, { host: '127.0.0.1', port: 0 }).await();
    await destination.plugin(Connection, { trustedHosts: [], cookieMaxAgeDays: 30 }).await();
    const peers = createWorldPeers(destination.get('connection'));
    try {
      const passive = connection.createPeer({ principal: { kind: 'owner' }, interactions: 'none' });
      const lease = peers.acquire(passive);
      assert.equal(lease.peer.interactions, 'none');
      assert.equal(lease.peer.principal.kind, 'owner');
      assert.notEqual(lease.peer, passive);
      assert.equal(lease.peer.ctx.get('webServer').port, destination.get('webServer').port);
      await lease.release();
      assert.equal(lease.peer.signal.aborted, false);
      assert.equal(passive.signal.aborted, false);
      await passive.dispose();
      assert.equal(lease.peer.signal.aborted, true);
      const a = peers.acquire(connection.browserPeer), b = peers.acquire(connection.browserPeer);
      assert.equal(a.peer, b.peer);
      assert.equal(a.peer.interactions, 'answer');
      await a.release();
      assert.equal(b.peer.signal.aborted, false);
      await connection.browserPeer.dispose();
      assert.equal(b.peer.signal.aborted, true);
      await b.release();
    } finally { await peers.dispose(); await destination.fiber.dispose(); }
    assert.equal(await post({ cookie }), 401);
  } finally {
    for (const dispose of disposers.reverse()) await dispose();
    await ctx.fiber.dispose();
    await rm(home, { recursive: true, force: true });
  }
`))
