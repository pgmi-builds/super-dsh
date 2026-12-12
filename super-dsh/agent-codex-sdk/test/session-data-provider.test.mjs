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
  const home = await mkdtemp(join(tmpdir(), 'codex-sdk-data-test-'));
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

test('setup appends through the live session into persistent data', async () => {
  const { ctx, provider, home } = await fixture(true);
  try {
    const handle = await provider.createAgent(ctx, { sessionId: 'sdk-setup-append', meta: { cwd: home }, setup: (_ctx, agent) => {
      agent.session.append('model/selection', { provider: 'test', model: 'during-setup' });
    } });
    await handle.dispose();
    const reader = await ctx.sessionPersistence.open('sdk-setup-append', 'read');
    try {
      const { events } = await reader.read(0);
      assert.ok(events.some(event => event.type === 'model/selection' && event.data.model === 'during-setup'));
    } finally { await reader.close(); }
  } finally { await ctx.fiber.dispose(); }
});

for (const cancel of ['caller', 'owner']) {
  test(`${cancel} abort closes late acquired session data`, async () => {
    const { ctx, provider, home } = await fixture(true);
    try {
      let resolve, started, closed;
      const ready = new Promise(done => { started = done; });
      const closedPromise = new Promise(done => { closed = done; });
      const original = ctx.sessionData.create.bind(ctx.sessionData);
      ctx.sessionData.create = async (...args) => {
        const data = await original(...args);
        const close = data.close.bind(data);
        data.close = async () => { try { await close(); } finally { closed(); } };
        started();
        return await new Promise(done => { resolve = () => done(data); });
      };
      let owner;
      const ownerFiber = await ctx.plugin({ name: 'test-owner', apply(c) { owner = c; } });
      const controller = new AbortController();
      const result = provider.createAgent(owner, { sessionId: `sdk-late-${cancel}`, meta: { cwd: home }, signal: controller.signal });
      await ready;
      const rejected = assert.rejects(result, cancel === 'caller' ? /caller cancelled/ : /owner disposed/);
      if (cancel === 'caller') controller.abort(new Error('caller cancelled'));
      else await ownerFiber.dispose();
      await rejected;
      resolve();
      await closedPromise;
    } finally { await ctx.fiber.dispose(); }
  });
}
