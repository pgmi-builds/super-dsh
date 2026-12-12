import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Context } from "@deepseek-ai/cordis";
import SessionStore from "@deepseek-ai/dsh-session-store";
import { MemorySessionDataService, mountAgentLoopTestDependencies } from "@deepseek-ai/dsh-agent-loop-testkit";
import * as JsonlPersistence from "@deepseek-ai/dsh-session-persistence-jsonl";
import { PiProvider } from "../dist/index.js";

async function context() {
  const ctx = new Context();
  ctx.provide("dshHomePath", mkdtempSync(join(tmpdir(), "pi-lifecycle-")));
  ctx.provide("agents", { setFactory() {}, enter() { return () => {}; }, async announce() {} });
  await ctx.plugin(MemorySessionDataService);
  await ctx.plugin(SessionStore);
  return ctx;
}

test("real SessionStore permits setup to append after announcement", async () => {
  const ctx = await context();
  const provider = new PiProvider(ctx);
  const data = await ctx.sessionData.create("pi-test", { cwd: process.cwd() });
  let observed = false;
  const handle = await provider.createFromData(ctx, data, { mode: "create", setup: (_ctx, agent) => {
    agent.model.select({ provider: "pi", model: "test-model" });
    observed = true;
  } });
  assert.equal(observed, true);
  assert.ok((await data.readEvents()).some((event) => event.type === "model/selection"));
  await handle.dispose();
  await ctx.fiber.dispose();
});

test("abort during setup removes the announced session and ignores a late commit", async () => {
  const ctx = await context();
  const provider = new PiProvider(ctx);
  const data = await ctx.sessionData.create("pi-setup-abort", { cwd: process.cwd() });
  const controller = new AbortController();
  let resolve, entered;
  const started = new Promise((done) => { entered = done; });
  const pending = new Promise((done) => { resolve = done; });
  let commits = 0;
  const result = provider.createFromData(ctx, data, { mode: "create", signal: controller.signal, setup: () => { entered(); return pending; } });
  await started;
  controller.abort(new Error("setup cancelled"));
  await assert.rejects(result, /setup cancelled/);
  assert.equal(ctx.sessions.get("pi-setup-abort"), undefined);
  resolve({ commit: () => { commits++; } });
  await new Promise((done) => setImmediate(done));
  assert.equal(commits, 0);
  await ctx.fiber.dispose();
});

for (const kind of ["abort", "owner"]) {
  test(`${kind} cancellation closes a data acquisition that completes late`, async () => {
    const ctx = new Context();
    ctx.provide("dshHomePath", mkdtempSync(join(tmpdir(), "pi-late-")));
    ctx.provide("agents", { setFactory() {} });
    ctx.provide("sessionPersistence", {});
    let resolve;
    const pending = new Promise((done) => { resolve = done; });
    ctx.provide("sessionData", { create: () => pending });
    const provider = new PiProvider(ctx);
    const controller = new AbortController();
    const result = provider.createAgent(ctx, { sessionId: "pi-late", signal: controller.signal });
    await new Promise((done) => setImmediate(done));
    if (kind === "abort") controller.abort(new Error("cancelled"));
    else await ctx.fiber.dispose();
    await assert.rejects(result, /cancelled|owner disposed/);
    let closed = 0;
    resolve({ close: async () => { closed++; } });
    await new Promise((done) => setImmediate(done));
    assert.equal(closed, 1);
    if (kind === "abort") await ctx.fiber.dispose();
  });
}

const completedTurn = [
  { type: "turn/start", seq: 0, time: 0, data: { turn: 1 } },
  { type: "turn/end", seq: 1, time: 1, data: { turn: 1, reason: { kind: "completed" } } },
];

for (const entry of ["createAgent", "createFromData"]) {
  test(`${entry} preserves a non-fork seed in real JSONL`, async () => {
    const home = mkdtempSync(join(tmpdir(), "pi-jsonl-"));
    const ctx = new Context();
    ctx.provide("dshHomePath", home);
    await mountAgentLoopTestDependencies(ctx);
    await ctx.plugin(JsonlPersistence, { root: join(home, "sessions"), compression: "none" });
    const provider = new PiProvider(ctx);
    try {
      const id = `pi-seed-${entry}`;
      const handle = entry === "createAgent"
        ? await provider.createAgent(ctx, { sessionId: id, meta: { cwd: home }, seed: completedTurn })
        : await provider.createFromData(ctx, await ctx.sessionData.create(id, { cwd: home }, { seed: completedTurn }), { mode: "create" });
      assert.deepEqual(handle.agent.session.snapshotEvents().slice(0, 2), completedTurn);
      await handle.dispose();
      const reader = await ctx.sessionPersistence.open(id, "read");
      try { assert.deepEqual((await reader.read()).events.slice(0, 2), completedTurn); }
      finally { await reader.close(); }
    } finally { await ctx.fiber.dispose(); }
  });
}


test("JSONL conversation without a native mapping remains an orphan", async () => {
  const home = mkdtempSync(join(tmpdir(), "pi-orphan-jsonl-"));
  const ctx = new Context();
  ctx.provide("dshHomePath", home);
  await mountAgentLoopTestDependencies(ctx);
  await ctx.plugin(JsonlPersistence, { root: join(home, "sessions"), compression: "none" });
  const provider = new PiProvider(ctx);
  try {
    const data = await ctx.sessionData.create("pi-orphan-jsonl", { cwd: home }, { seed: completedTurn });
    await data.flush();
    await data.close();
    const reopened = await ctx.sessionData.open("pi-orphan-jsonl", { mode: "write" });
    let closes = 0;
    const close = reopened.close.bind(reopened);
    reopened.close = async () => { closes++; return close(); };
    await assert.rejects(provider.createFromData(ctx, reopened, { mode: "restore" }), /no pi session is recorded/);
    assert.equal(closes, 1);
    const reader = await ctx.sessionPersistence.open("pi-orphan-jsonl", "read");
    try { assert.deepEqual((await reader.read()).events.slice(0, 2), completedTurn); }
    finally { await reader.close(); }
  } finally { await ctx.fiber.dispose(); }
});


test("fork headers remain rejected with real session data", async () => {
  const home = mkdtempSync(join(tmpdir(), "pi-fork-jsonl-"));
  const ctx = new Context();
  ctx.provide("dshHomePath", home);
  await mountAgentLoopTestDependencies(ctx);
  await ctx.plugin(JsonlPersistence, { root: join(home, "sessions"), compression: "none" });
  const provider = new PiProvider(ctx);
  try {
    await assert.rejects(provider.createAgent(ctx, { sessionId: "pi-fork-create", meta: { cwd: home, parentSession: "parent" } }), /no native session fork/);
    const data = await ctx.sessionData.create("pi-fork-data", { cwd: home, parentSession: "parent" });
    let closes = 0;
    const close = data.close.bind(data);
    data.close = async () => { closes++; return close(); };
    await assert.rejects(provider.createFromData(ctx, data, { mode: "create" }), /no native session fork/);
    assert.equal(closes, 1);
  } finally { await ctx.fiber.dispose(); }
});
