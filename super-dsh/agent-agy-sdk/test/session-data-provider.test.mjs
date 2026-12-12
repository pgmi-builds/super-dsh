import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit';
import * as JsonlPersistence from '@deepseek-ai/dsh-session-persistence-jsonl';
import { AgyProvider } from '../dist/index.js';
import { acquireSessionData } from '../dist/session-data-lifecycle.js';

async function fixture(persistent = false) {
  const home = await mkdtemp(join(tmpdir(), 'agy-data-test-'));
  const ctx = new Context();
  ctx.provide('dshHomePath', home);
  await mountAgentLoopTestDependencies(ctx);
  if (persistent) await ctx.plugin(JsonlPersistence, { root: join(home, 'sessions'), compression: 'none' });
  ctx.provide('agentDefaultModel', {});
  ctx.provide('settings', {});
  const fiber = await ctx.plugin(AgyProvider, { nativeHome: home, realHome: home });
  return { ctx, provider: ctx.get('agyProvider'), home, fiber };
}

const completedTurn = [
  { type: 'turn/start', seq: 0, time: 0, data: { turn: 1 } },
  { type: 'turn/end', seq: 1, time: 1, data: { turn: 1, reason: { kind: 'completed' } } },
];

for (const entry of ['createAgent', 'createFromData']) {
  test(`${entry} preserves a non-fork conversation seed`, async () => {
    const { ctx, provider, home } = await fixture(true);
    try {
      const id = `agy-seed-${entry}`;
      const handle = entry === 'createAgent'
        ? await provider.createAgent(ctx, { sessionId: id, meta: { cwd: home }, seed: completedTurn })
        : await provider.createFromData(ctx, await ctx.sessionData.create(id, { cwd: home }, { seed: completedTurn }), { mode: 'create' });
      assert.deepEqual(handle.agent.session.snapshotEvents().slice(0, 2), completedTurn);
      await handle.dispose();
      const reader = await ctx.sessionPersistence.open(id, 'read');
      try { assert.deepEqual((await reader.read()).events.slice(0, 2), completedTurn); }
      finally { await reader.close(); }
    } finally { await ctx.fiber.dispose(); }
  });
}

test('createFromData still rejects a fork header and closes data', async () => {
  const { ctx, provider, home } = await fixture();
  try {
    const data = await ctx.sessionData.create('agy-fork', { cwd: home, parentSession: 'parent' });
    let closes = 0;
    const close = data.close.bind(data);
    data.close = async () => { closes++; return close(); };
    await assert.rejects(provider.createFromData(ctx, data, { mode: 'create' }), /no native session fork/);
    assert.equal(closes, 1);
  } finally { await ctx.fiber.dispose(); }
});

test('flush, session announcement, setup, and agent announcement are ordered', async () => {
  const { ctx, provider, home } = await fixture();
  try {
    const data = await ctx.sessionData.create('agy-order', { cwd: home });
    const order = [];
    const flush = data.flush.bind(data), close = data.close.bind(data);
    data.flush = async () => { order.push('flush'); return flush(); };
    data.close = async () => { order.push('close'); return close(); };
    ctx.on('session/created', () => order.push('session'));
    ctx.on('agent/created', () => order.push('agent'));
    const handle = await provider.createFromData(ctx, data, { mode: 'create', setup: () => { order.push('setup'); } });
    assert.deepEqual(order.slice(0, 4), ['flush', 'session', 'setup', 'agent']);
    await Promise.all([handle.dispose(), handle.dispose()]);
    assert.equal(order.filter((x) => x === 'close').length, 1);
    assert.equal(ctx.sessions.get('agy-order'), undefined);
  } finally { await ctx.fiber.dispose(); }
});

test('create and resume a blank session without native spawn', async () => {
  const { ctx, provider, home } = await fixture(true);
  try {
    const first = await provider.createAgent(ctx, { sessionId: 'agy-restore', meta: { cwd: home } });
    await first.dispose();
    const restored = await provider.resume(ctx, { resumeSessionId: 'agy-restore' });
    assert.equal(restored.agent.id, 'agy-restore');
    await restored.dispose();
    const reader = await ctx.sessionPersistence.open('agy-restore', 'read');
    await reader.close();
  } finally { await ctx.fiber.dispose(); }
});

test('failed or aborted setup closes data and removes session', async () => {
  const { ctx, provider, home } = await fixture();
  try {
    for (const abort of [false, true]) {
      const id = `agy-fail-${abort}`;
      const data = await ctx.sessionData.create(id, { cwd: home });
      let closes = 0;
      const close = data.close.bind(data);
      data.close = async () => { closes++; return close(); };
      const controller = new AbortController();
      let start;
      const ready = new Promise((resolve) => { start = resolve; });
      const creating = provider.createFromData(ctx, data, { mode: 'create', signal: controller.signal, setup: () => {
        start();
        if (!abort) throw new Error('setup failed');
        return new Promise(() => {});
      } });
      await ready;
      if (abort) controller.abort(new Error('setup aborted'));
      await assert.rejects(creating, /setup (failed|aborted)/);
      assert.equal(closes, 1);
      assert.equal(ctx.sessions.get(id), undefined);
    }
  } finally { await ctx.fiber.dispose(); }
});

test('provider disposal aborts pending setup and releases data', async () => {
  const { ctx, provider, home, fiber } = await fixture();
  try {
    const data = await ctx.sessionData.create('agy-unload', { cwd: home });
    let start;
    const ready = new Promise((resolve) => { start = resolve; });
    const creating = provider.createFromData(ctx, data, { mode: 'create', setup: () => { start(); return new Promise(() => {}); } });
    const rejected = assert.rejects(creating, /Agy provider disposed/);
    await ready;
    await fiber.dispose();
    await rejected;
    assert.equal(ctx.sessions.get('agy-unload'), undefined);
  } finally { await ctx.fiber.dispose(); }
});

test('owner disposal aborts pending setup', async () => {
  const { ctx, provider, home } = await fixture();
  try {
    let owner;
    const fiber = await ctx.plugin((child) => { owner = child; });
    const data = await ctx.sessionData.create('agy-owner', { cwd: home });
    let start;
    const ready = new Promise((resolve) => { start = resolve; });
    const creating = provider.createFromData(owner, data, { mode: 'create', setup: () => { start(); return new Promise(() => {}); } });
    const rejected = assert.rejects(creating, /Agy owner disposed/);
    await ready;
    await fiber.dispose();
    await rejected;
    assert.equal(ctx.sessions.get('agy-owner'), undefined);
  } finally { await ctx.fiber.dispose(); }
});

test('cancelled acquisition closes data delivered after cancellation', async () => {
  const controller = new AbortController();
  let resolve;
  const pending = new Promise((done) => { resolve = done; });
  let closed = 0;
  const acquiring = acquireSessionData(() => pending, controller.signal);
  controller.abort(new Error('cancelled'));
  await assert.rejects(acquiring, /cancelled/);
  resolve({ close: async () => { closed++; } });
  await new Promise((done) => setImmediate(done));
  assert.equal(closed, 1);
});

test('provider disposal closes already published agents', async () => {
  const { ctx, provider, home, fiber } = await fixture();
  try {
    const data = await ctx.sessionData.create('agy-unload-live', { cwd: home });
    let closed = 0;
    const close = data.close.bind(data);
    data.close = async () => { closed++; return close(); };
    await provider.createFromData(ctx, data, { mode: 'create' });
    await fiber.dispose();
    assert.equal(closed, 1);
    assert.equal(ctx.sessions.get('agy-unload-live'), undefined);
  } finally { await ctx.fiber.dispose(); }
});
