import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit';
import * as JsonlPersistence from '@deepseek-ai/dsh-session-persistence-jsonl';
import { CodexProvider } from '../dist/index.js';
import { upsertSession } from '../dist/session-map.js';

async function fixture(persistent = false) {
  const home = await mkdtemp(join(tmpdir(), 'codex-data-test-'));
  process.env.CODEX_HOME = home;
  const ctx = new Context();
  ctx.provide('dshHomePath', home);
  await mountAgentLoopTestDependencies(ctx);
  if (persistent) await ctx.plugin(JsonlPersistence, { root: join(home, 'sessions'), compression: 'none' });
  ctx.provide('agentDefaultModel', {});
  ctx.provide('settings', {});
  const fiber = await ctx.plugin(CodexProvider);
  const provider = ctx.get('codexProvider');
  return { ctx, provider, home, fiber };
}

test('handed-over real SessionData flushes before session setup and closes on teardown', async () => {
  const { ctx, provider, home } = await fixture();
  try {
    const data = await ctx.sessionData.create('codex-data-create', { cwd: home });
    const order = [];
    const flush = data.flush.bind(data);
    const close = data.close.bind(data);
    data.flush = async () => { order.push('flush'); return flush(); };
    data.close = async () => { order.push('close'); return close(); };
    ctx.on('session/created', () => { order.push('session'); });
    ctx.on('agent/created', () => { order.push('agent'); });
    const handle = await provider.createFromData(ctx, data, { mode: 'create', setup: () => { order.push('setup'); } });
    assert.deepEqual(order.slice(0, 4), ['flush', 'session', 'setup', 'agent']);
    assert.equal(ctx.sessions.get('codex-data-create'), handle.agent.session);
    await Promise.all([handle.dispose(), handle.dispose()]);
    assert.equal(order.filter((item) => item === 'close').length, 1);
    assert.equal(ctx.sessions.get('codex-data-create'), undefined);
  } finally {
    await ctx.fiber.dispose();
  }
});

test('restore reuses the paired blank session and closes its write owner', async () => {
  const { ctx, provider, home } = await fixture(true);
  try {
    const created = await provider.createAgent(ctx, { sessionId: 'codex-data-restore', meta: { cwd: home } });
    created.agent.session.append('model/selection', { provider: 'test', model: 'model' });
    await created.dispose();
    const restored = await provider.resume(ctx, { resumeSessionId: 'codex-data-restore' });
    assert.equal(restored.agent.id, 'codex-data-restore');
    await restored.dispose();
    const reader = await ctx.sessionPersistence.open('codex-data-restore', 'read');
    await reader.close();
  } finally {
    await ctx.fiber.dispose();
  }
});

test('restore uses SessionData to repair an interrupted turn before refusing an unpaired native thread', async () => {
  const { ctx, provider, home } = await fixture(true);
  try {
    const id = 'codex-data-interrupted';
    const data = await ctx.sessionData.create(id, { cwd: home }, {
      seed: [{ type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } }],
    });
    await data.flush();
    await data.close();
    upsertSession(home, id, { threadId: null, cwd: home, createdAt: Date.now(), preset: null });
    await assert.rejects(provider.resume(ctx, { resumeSessionId: id }), (error) => error.code === 'NATIVE_THREAD_NEVER_STARTED');
    const reader = await ctx.sessionPersistence.open(id, 'read');
    try {
      const events = (await reader.read()).events;
      assert.ok(events.some((event) => event.type === 'turn/end'));
    } finally { await reader.close(); }
  } finally { await ctx.fiber.dispose(); }
});

test('aborting pending setup rolls back the live session', async () => {
  const { ctx, provider, home } = await fixture();
  try {
    const data = await ctx.sessionData.create('codex-data-abort', { cwd: home });
    const controller = new AbortController();
    let started;
    const ready = new Promise((resolve) => { started = resolve; });
    const creating = provider.createFromData(ctx, data, { mode: 'create', signal: controller.signal, setup: () => { started(); return new Promise(() => {}); } });
    await ready;
    controller.abort(new Error('setup cancelled'));
    await assert.rejects(creating, /setup cancelled/);
    assert.equal(ctx.sessions.get('codex-data-abort'), undefined);
  } finally {
    await ctx.fiber.dispose();
  }
});

test('failed setup closes real handed-over data and removes the session', async () => {
  const { ctx, provider, home } = await fixture();
  try {
    const data = await ctx.sessionData.create('codex-data-fail', { cwd: home });
    let closed = 0;
    const close = data.close.bind(data);
    data.close = async () => { closed++; return close(); };
    await assert.rejects(provider.createFromData(ctx, data, { mode: 'create', setup: () => { throw new Error('setup failed'); } }), /setup failed/);
    assert.ok(closed >= 1);
    assert.equal(ctx.sessions.get('codex-data-fail'), undefined);
  } finally {
    await ctx.fiber.dispose();
  }
});

test('unloading the provider disposes an agent owned by the parent context', async () => {
  const { ctx, provider, home, fiber } = await fixture();
  try {
    const data = await ctx.sessionData.create('codex-data-unload', { cwd: home });
    await provider.createFromData(ctx, data, { mode: 'create' });
    assert.ok(ctx.sessions.get('codex-data-unload'));
    await fiber.dispose();
    assert.equal(ctx.sessions.get('codex-data-unload'), undefined);
  } finally {
    await ctx.fiber.dispose();
  }
});

test('provider unload aborts and drains pending setup', async () => {
  const { ctx, provider, home, fiber } = await fixture();
  try {
    const data = await ctx.sessionData.create('codex-data-unload-pending', { cwd: home });
    let ready;
    const started = new Promise((resolve) => { ready = resolve; });
    const creating = provider.createFromData(ctx, data, { mode: 'create', setup: () => { ready(); return new Promise(() => {}); } });
    const rejected = assert.rejects(creating, /Codex provider unloaded/);
    await started;
    await fiber.dispose();
    await rejected;
    assert.equal(ctx.sessions.get('codex-data-unload-pending'), undefined);
  } finally {
    await ctx.fiber.dispose();
  }
});

test('synchronous recursive disposal closes data once', async () => {
  const { ctx, provider, home } = await fixture();
  try {
    const data = await ctx.sessionData.create('codex-data-reentrant', { cwd: home });
    let closes = 0;
    const close = data.close.bind(data);
    data.close = async () => { closes++; await close(); };
    const handle = await provider.createFromData(ctx, data, { mode: 'create' });
    const disposeAgent = handle.agent.dispose.bind(handle.agent);
    let reentered = false;
    handle.agent.dispose = async () => {
      if (!reentered) { reentered = true; void handle.dispose(); }
      await disposeAgent();
    };
    await handle.dispose();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(closes, 1);
  } finally { await ctx.fiber.dispose(); }
});
