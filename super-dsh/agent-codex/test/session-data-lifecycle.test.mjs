import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { acquireSessionData, raceCancellation } from '../src/session-data-lifecycle.ts';

const source = await readFile(new URL('../src/index.ts', import.meta.url), 'utf8');

test('Codex delegates owned session data creation, restore and handover to RC1 services', () => {
  assert.match(source, /\bcreateFromData\(/, 'AgentFactory must accept data handover');
  assert.match(source, /sessionData\.create\(/);
  assert.match(source, /sessionData\.open\(/);
  assert.doesNotMatch(source, /sessions\.prepare\(id\s*,/);
  assert.doesNotMatch(source, /interruptedTurnClosers/);
  assert.doesNotMatch(source, /persistence\.open\(id,\s*["']write["']/);
});

test('cancelled acquisition closes data that arrives late', async () => {
  const controller = new AbortController();
  let resolve;
  const pending = new Promise((done) => { resolve = done; });
  let closes = 0;
  const result = acquireSessionData(() => pending, controller.signal);
  const reason = new Error('owner disposed');
  controller.abort(reason);
  await assert.rejects(result, (error) => error === reason);
  resolve({ close: async () => { closes++; } });
  await new Promise((done) => setImmediate(done));
  assert.equal(closes, 1);
});

test('acquisition returns data without closing it and rejects pre-aborted work', async () => {
  const controller = new AbortController();
  let called = false;
  const data = { close: async () => { throw new Error('must not close'); } };
  assert.equal(await acquireSessionData(async () => data, controller.signal), data);
  controller.abort(new Error('cancelled'));
  await assert.rejects(acquireSessionData(async () => { called = true; return data; }, controller.signal), /cancelled/);
  assert.equal(called, false);
});

test('in-flight setup observes cancellation promptly', async () => {
  const controller = new AbortController();
  const running = raceCancellation(new Promise(() => {}), controller.signal);
  controller.abort(new Error('unloaded'));
  await assert.rejects(running, /unloaded/);
});
