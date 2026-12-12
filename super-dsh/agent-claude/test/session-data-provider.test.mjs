import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit';
import * as JsonlPersistence from '@deepseek-ai/dsh-session-persistence-jsonl';
import { ClaudeProvider } from '../dist/index.js';
import { setClaudeFactory } from '../dist/claude-client.js';
import { upsertSession } from '../dist/session-map.js';

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'claude-data-test-'));
  setClaudeFactory(() => ({ supportedModels: async () => [], close() {}, [Symbol.asyncIterator]() { return (async function* () {})(); } }));
  const ctx = new Context();
  ctx.provide('dshHomePath', home);
  await mountAgentLoopTestDependencies(ctx);
  await ctx.plugin(JsonlPersistence, { root: join(home, 'sessions'), compression: 'none' });
  ctx.provide('agentDefaultModel', {});
  ctx.provide('settings', {});
  const fiber = await ctx.plugin(ClaudeProvider);
  return { ctx, provider: ctx.get('claudeProvider'), home, fiber };
}

test('real handed-over data flushes before setup and closes on teardown', async () => {
  const { ctx, provider, home } = await fixture();
  const id = 'session-01a04826-6d1d-701f-adc3-b834dffc82c5';
  try {
    const data = await ctx.sessionData.create(id, { cwd: home });
    const order = []; const flush = data.flush.bind(data); const close = data.close.bind(data);
    data.flush = async () => { order.push('flush'); return flush(); };
    data.close = async () => { order.push('close'); return close(); };
    ctx.on('session/created', () => { order.push('session'); });
    ctx.on('agent/created', () => { order.push('agent'); });
    const handle = await provider.createFromData(ctx, data, { mode: 'create', setup: () => { order.push('setup'); } });
    assert.deepEqual(order.slice(0, 4), ['flush', 'session', 'setup', 'agent']);
    await Promise.all([handle.dispose(), handle.dispose()]);
    assert.equal(order.filter((item) => item === 'close').length, 1);
  } finally { await ctx.fiber.dispose(); }
});

test('created persisted session resumes without starting a turn', async () => {
  const { ctx, provider, home } = await fixture();
  const id = 'session-01a04826-6d1d-701f-adc3-b834dffc82c7';
  try {
    const created = await provider.createAgent(ctx, { sessionId: id, meta: { cwd: home } });
    created.agent.session.append('model/selection', { provider: 'test', model: 'model' });
    await created.dispose();
    const restored = await provider.resume(ctx, { resumeSessionId: id });
    assert.equal(restored.agent.id, id);
    await restored.dispose();
  } finally { await ctx.fiber.dispose(); }
});

test('resume repairs an interrupted turn through SessionData', async () => {
  const { ctx, provider, home } = await fixture();
  const id = 'session-01a04826-6d1d-701f-adc3-b834dffc82cb';
  try {
    const data = await ctx.sessionData.create(id, { cwd: home }, { seed: [{ type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } }] });
    await data.flush(); await data.close();
    upsertSession(home, id, { claudeSessionId: '01a04826-6d1d-701f-adc3-b834dffc82cb', claudeMode: 'default', cwd: home, createdAt: Date.now(), preset: null });
    const handle = await provider.resume(ctx, { resumeSessionId: id });
    await handle.dispose();
    const reader = await ctx.sessionPersistence.open(id, 'read');
    try { assert.ok((await reader.read()).events.some((event) => event.type === 'turn/end')); }
    finally { await reader.close(); }
  } finally { await ctx.fiber.dispose(); }
});

test('data acquired after cancellation is closed', async () => {
  const { ctx, provider, home } = await fixture();
  const id = 'session-01a04826-6d1d-701f-adc3-b834dffc82cc';
  const service = ctx.sessionData; const create = service.create;
  try {
    let release; const delayed = new Promise((resolve) => { release = resolve; });
    let closed = 0; const late = { close: async () => { closed++; } };
    service.create = () => delayed;
    const controller = new AbortController();
    const creating = provider.createAgent(ctx, { sessionId: id, meta: { cwd: home }, signal: controller.signal });
    controller.abort(new Error('acquisition cancelled'));
    await assert.rejects(creating, /acquisition cancelled/);
    release(late);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(closed, 1);
  } finally { service.create = create; await ctx.fiber.dispose(); }
});

test('already-cancelled restore constructs marker without flushing', async () => {
  const { ctx, provider, home } = await fixture();
  const id = 'session-01a04826-6d1d-701f-adc3-b834dffc82cd';
  try {
    const data = await ctx.sessionData.create(id, { cwd: home });
    const before = data.seq;
    let flushed = 0, closed = 0;
    const close = data.close.bind(data);
    data.flush = async () => { flushed++; };
    data.close = async () => { closed++; return close(); };
    await assert.rejects(provider.createFromData(ctx, data, { mode: 'restore', signal: AbortSignal.abort(new Error('cancelled')) }), /cancelled/);
    assert.ok(data.seq > before);
    assert.equal(flushed, 0);
    assert.equal(closed, 1);
  } finally { await ctx.fiber.dispose(); }
});

test('setup failure closes handed-over data and removes session', async () => {
  const { ctx, provider, home } = await fixture();
  const id = 'session-01a04826-6d1d-701f-adc3-b834dffc82c6';
  try {
    const data = await ctx.sessionData.create(id, { cwd: home });
    let closed = 0; const close = data.close.bind(data);
    data.close = async () => { closed++; return close(); };
    await assert.rejects(provider.createFromData(ctx, data, { mode: 'create', setup: () => { throw new Error('setup failed'); } }), /setup failed/);
    assert.equal(closed, 1);
    assert.equal(ctx.sessions.get(id), undefined);
  } finally { await ctx.fiber.dispose(); }
});

test('cancelled pending setup removes the session and closes data', async () => {
  const { ctx, provider, home } = await fixture();
  const id = 'session-01a04826-6d1d-701f-adc3-b834dffc82c8';
  try {
    const data = await ctx.sessionData.create(id, { cwd: home });
    let closed = 0; const close = data.close.bind(data);
    data.close = async () => { closed++; return close(); };
    const controller = new AbortController();
    let ready; const started = new Promise((resolve) => { ready = resolve; });
    const pending = provider.createFromData(ctx, data, { mode: 'create', signal: controller.signal, setup: () => { ready(); return new Promise(() => {}); } });
    await started; controller.abort(new Error('setup cancelled'));
    await assert.rejects(pending, /setup cancelled/);
    assert.equal(closed, 1);
    assert.equal(ctx.sessions.get(id), undefined);
  } finally { await ctx.fiber.dispose(); }
});

test('provider unload disposes its live agent', async () => {
  const { ctx, provider, home, fiber } = await fixture();
  const id = 'session-01a04826-6d1d-701f-adc3-b834dffc82c9';
  try {
    const data = await ctx.sessionData.create(id, { cwd: home });
    let closed = 0; const close = data.close.bind(data);
    data.close = async () => { closed++; return close(); };
    await provider.createFromData(ctx, data, { mode: 'create' });
    await fiber.dispose();
    assert.equal(ctx.sessions.get(id), undefined);
    assert.equal(closed, 1);
  } finally { await ctx.fiber.dispose(); }
});

test('provider unload aborts pending setup and closes data', async () => {
  const { ctx, provider, home, fiber } = await fixture();
  const id = 'session-01a04826-6d1d-701f-adc3-b834dffc82ca';
  try {
    const data = await ctx.sessionData.create(id, { cwd: home });
    let closed = 0; const close = data.close.bind(data);
    data.close = async () => { closed++; return close(); };
    let ready; const started = new Promise((resolve) => { ready = resolve; });
    const creating = provider.createFromData(ctx, data, { mode: 'create', setup: () => { ready(); return new Promise(() => {}); } });
    const rejected = assert.rejects(creating, /Claude provider unloaded/);
    await started;
    await fiber.dispose();
    await rejected;
    assert.equal(ctx.sessions.get(id), undefined);
    assert.equal(closed, 1);
  } finally { await ctx.fiber.dispose(); }
});
