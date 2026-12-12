import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Context } from '@deepseek-ai/cordis';
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit';
import * as JsonlPersistence from '@deepseek-ai/dsh-session-persistence-jsonl';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const owner = { fiber: { assertActive() {} }, effect: () => () => {} };

test('factory uses RC1 session data ownership', () => {
  const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
  assert.match(source, /async createFromData\(/);
  assert.match(source, /sessionData\.create\(/);
  assert.match(source, /sessionData\.open\(/);
  assert.match(source, /sessions\.prepare\(data, \{ mode:/);
  assert.match(source, /await data\.flush\(\)/);
  assert.match(source, /data\.close\(\)/);
});

test('failed session preparation closes handed-over data', async () => {
  const { OmpProvider } = await import('../dist/index.js');
  let closed = 0;
  const data = { header: { id: 's', isSeeded: false }, readEvents: async () => [], close: async () => { closed++; } };
  const factory = { runtime: { ctx: { sessions: { prepare() { throw new Error('prepare failed'); } } } } };
  await assert.rejects(OmpProvider.prototype.createFromData.call(factory, owner, data, { mode: 'create' }), /prepare failed/);
  assert.equal(closed, 1);
});

test('fork data is rejected and closed before preparing a session', async () => {
  const { OmpProvider } = await import('../dist/index.js');
  let closed = 0;
  const data = { header: { id: 'fork', isSeeded: true }, close: async () => { closed++; } };
  await assert.rejects(OmpProvider.prototype.createFromData.call({ runtime: { ctx: {} } }, owner, data, { mode: 'create' }), /no native session fork/);
  assert.equal(closed, 1);
});

test('owner disposal during acquisition closes late data', async () => {
  const { OmpProvider } = await import('../dist/index.js');
  let disposeOwner, finish, closes = 0;
  const owned = { fiber: { assertActive() {} }, effect(fn) { disposeOwner = fn(); return () => {}; } };
  const factory = { runtime: { ctx: { sessionData: { create: () => new Promise(resolve => { finish = resolve; }) } } } };
  const pending = OmpProvider.prototype.createAgent.call(factory, owned, { sessionId: 'late' });
  await Promise.resolve();
  disposeOwner();
  await assert.rejects(pending, /owner disposed/);
  finish({ close: async () => { closes++; } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closes, 1);
});

test('setup can append to the real announced RC1 session', async t => {
  const { OmpProvider } = await import('../dist/index.js');
  const ctx = new Context();
  await mountAgentLoopTestDependencies(ctx);
  const root = await mkdtemp(join(tmpdir(), 'omp-sdk-data-unit-'));
  await ctx.plugin(JsonlPersistence, { root, compression: 'none' });
  t.after(() => ctx.fiber.dispose());
  const factory = Object.create(OmpProvider.prototype);
  const scoped = await new Promise(resolve => ctx.inject(['sessions', 'agents'], resolve));
  factory.runtime = { ctx: scoped };
  factory.transport = { create: () => ({ spawned: false, on() {}, onTitle() {}, onFailure() {}, onSpawned() {}, close() {} }) };
  factory.registerHeld = (_id, _file, handle) => handle;
  const data = await ctx.sessionData.create('omp-sdk-setup');
  const handle = await factory.createFromData(ctx, data, { mode: 'create', setup(_ctx, agent) {
    agent.session.append('model/selection', { provider: 'test', model: 'selected' });
  } });
  assert.equal(handle.agent.session.snapshotEvents().at(-1).type, 'model/selection');
  await handle.dispose();
  const reader = await ctx.sessionPersistence.open('omp-sdk-setup', 'read');
  assert.equal((await reader.read()).events.at(-1).type, 'model/selection');
  await reader.close();
  const failed = await ctx.sessionData.create('omp-sdk-failed-setup');
  let closes = 0;
  const close = failed.close.bind(failed);
  failed.close = async () => { closes++; await close(); };
  await assert.rejects(factory.createFromData(ctx, failed, { mode: 'create', setup(_ctx, agent) {
    agent.session.append('model/selection', { provider: 'test', model: 'selected' });
    throw new Error('setup failed');
  } }), /setup failed/);
  assert.equal(closes, 1);
  assert.equal(ctx.sessions.get('omp-sdk-failed-setup'), undefined);
  const aborted = await ctx.sessionData.create('omp-sdk-aborted-setup');
  const controller = new AbortController();
  let ready;
  const started = new Promise(resolve => { ready = resolve; });
  const pending = factory.createFromData(ctx, aborted, { mode: 'create', signal: controller.signal, setup() {
    ready(); return new Promise(() => {});
  } });
  await started;
  controller.abort(new Error('setup cancelled'));
  await assert.rejects(pending, /setup cancelled/);
  assert.equal(ctx.sessions.get('omp-sdk-aborted-setup'), undefined);
  let disposeOwner;
  const owned = { fiber: { assertActive() {} }, effect(fn) { disposeOwner = fn(); return () => {}; } };
  const unloaded = await ctx.sessionData.create('omp-sdk-unloaded-setup');
  let readyOwner;
  const ownerStarted = new Promise(resolve => { readyOwner = resolve; });
  const ownerPending = factory.createFromData(owned, unloaded, { mode: 'create', setup() {
    readyOwner(); return new Promise(() => {});
  } });
  await ownerStarted;
  disposeOwner();
  await assert.rejects(ownerPending, /owner disposed/);
  assert.equal(ctx.sessions.get('omp-sdk-unloaded-setup'), undefined);
  const announced = await ctx.sessionData.create('omp-sdk-aborted-announce');
  let enterListener, releaseListener;
  const listening = new Promise(resolve => { enterListener = resolve; });
  const gate = new Promise(resolve => { releaseListener = resolve; });
  ctx.on('agent/created', async ({ agent, signal }) => {
    if (agent.id === 'omp-sdk-aborted-announce') {
      enterListener();
      await Promise.race([gate, new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }))]);
    }
  });
  const announceAbort = new AbortController();
  const announcing = factory.createFromData(ctx, announced, { mode: 'create', signal: announceAbort.signal, setup(_ctx, agent) {
    agent.session.append('model/selection', { provider: 'test', model: 'selected' });
  } });
  await listening;
  announceAbort.abort(new Error('announce cancelled'));
  const result = await Promise.race([
    announcing.then(() => 'resolved', () => 'rejected'),
    new Promise(resolve => setTimeout(() => resolve('timeout'), 100)),
  ]);
  releaseListener();
  await announcing.catch(() => {});
  assert.equal(result, 'rejected');
  assert.equal(ctx.sessions.get('omp-sdk-aborted-announce'), undefined);
  assert.equal(ctx.agents.get('omp-sdk-aborted-announce'), undefined);
  const reopened = await ctx.sessionData.open('omp-sdk-aborted-announce', { mode: 'write' });
  await reopened.close();
  let listenerReady, unblock;
  const readyListener = new Promise(resolve => { listenerReady = resolve; });
  const blockListener = new Promise(resolve => { unblock = resolve; });
  ctx.on('agent/created', async ({ agent }) => {
    if (agent.id === 'omp-sdk-late-announce') { listenerReady(); await blockListener; }
  });
  const late = await ctx.sessionData.create('omp-sdk-late-announce');
  const lateAbort = new AbortController();
  const latePending = factory.createFromData(ctx, late, { mode: 'create', signal: lateAbort.signal });
  await readyListener;
  lateAbort.abort(new Error('late abort'));
  unblock();
  await assert.rejects(latePending, /late abort/);
  assert.equal(ctx.sessions.get('omp-sdk-late-announce'), undefined);
  assert.equal(ctx.agents.get('omp-sdk-late-announce'), undefined);
});
