// HermesProvider identity contract (2026-09-17 "mapping only" model):
//  - create/resume REQUIRE the upstream sessionPersistence service;
//  - resume fails CLOSED when the DSH session id has no recorded Hermes gateway
//    session (unknown id, or a gateway session that never materialized), and
//    never spawns a client.
// The provider is constructed over a minimal stub Context: the identity checks
// run before any client spawn, so no gateway child is ever touched here.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { Context } from "@deepseek-ai/cordis";

const { HermesProvider } = await import("../dist/index.js");
const { upsertSession, sessionRecord } = await import("../dist/hermes-store.js");
/** A stub Context carrying only the services the provider's boot touches. */
function providerContext(home, { persistence = true } = {}) {
  const ctx = new Context();
  ctx.provide("dshHomePath", home);
  ctx.provide("agents", { setFactory() { } });
  if (persistence) {
    ctx.provide("sessionPersistence", {
      open: async () => { throw new Error("stub persistence: open() must not be reached"); },
      create: async () => { throw new Error("stub persistence: create() must not be reached"); },
    });
  }
  return ctx;
}

test("resume fails closed when the DSH session id has no recorded Hermes gateway session", async () => {
  const home = mkdtempSync(join(tmpdir(), "superd-hermes-provider-"));
  const ctx = providerContext(home);
  const provider = new HermesProvider(ctx);
  await assert.rejects(
    () => provider.resume(ctx, { resumeSessionId: "session-unknown" }),
    /no Hermes gateway session is recorded for this Dash session id/,
  );
});

test("resume fails closed when the record has no durable gateway session id and no assistant output (cold-start failure)", async () => {
  const home = mkdtempSync(join(tmpdir(), "superd-hermes-provider-"));
  upsertSession(home, "session-blank", { gatewaySessionId: null, gatewayStoredSessionId: null, cwd: home, createdAt: Date.now(), preset: null });
  const ctx = providerContext(home, {persistence:false});
  ctx.provide("sessionPersistence", { open: async () => ({ read: async () => ({events:[{type:"user/message",data:{}}]}), close: async()=>{} }) });
  const provider = new HermesProvider(ctx);
  await assert.rejects(
    () => provider.resume(ctx, { resumeSessionId: "session-blank" }),
    /no durable gateway session id is recorded \(the Hermes gateway failed before this session was created/,
  );
});

test("resume fails closed when a pre-capture record has completed turns (assistant output present)", async () => {
  const home = mkdtempSync(join(tmpdir(), "superd-hermes-provider-"));
  upsertSession(home, "session-old", { gatewaySessionId: null, gatewayStoredSessionId: null, cwd: home, createdAt: Date.now(), preset: null });
  const ctx = providerContext(home, {persistence:false});
  ctx.provide("sessionPersistence", { open: async () => ({ read: async () => ({events:[{type:"user/message",data:{}},{type:"assistant/message",data:{}}]}), close: async()=>{} }) });
  const provider = new HermesProvider(ctx);
  await assert.rejects(
    () => provider.resume(ctx, { resumeSessionId: "session-old" }),
    /no durable gateway session id is recorded \(this record predates durable-id capture/,
  );
});

test("resume requires session persistence once the gateway session is known", async () => {
  const home = mkdtempSync(join(tmpdir(), "superd-hermes-provider-"));
  upsertSession(home, "session-known", { gatewaySessionId: "deadbeef12345678", gatewayStoredSessionId: "20260917_084602_389e64", cwd: home, createdAt: Date.now(), preset: "danger-full-access" });
  const ctx = providerContext(home, { persistence: false });
  const provider = new HermesProvider(ctx);
  await assert.rejects(
    () => provider.resume(ctx, { resumeSessionId: "session-known" }),
    /cannot resume a Hermes session: session persistence is not configured/,
  );
});

test("create requires session persistence before anything is spawned", async () => {
  const home = mkdtempSync(join(tmpdir(), "superd-hermes-provider-"));
  const ctx = providerContext(home, { persistence: false });
  const provider = new HermesProvider(ctx);
  await assert.rejects(
    () => provider.createAgent(ctx, { sessionId: "session-new" }),
    /cannot create a Hermes session: session persistence is not configured/,
  );
});

test("resume re-validates the recorded cwd and refuses a vanished directory", async () => {
  const home = mkdtempSync(join(tmpdir(), "superd-hermes-provider-"));
  upsertSession(home, "session-gone", {
    gatewaySessionId: "deadbeef12345678",
    gatewayStoredSessionId: "20260917_084602_389e64",
    cwd: join(home, "no-such-directory"),
    createdAt: Date.now(),
    preset: null,
  });
  const ctx = providerContext(home);
  const provider = new HermesProvider(ctx);
  await assert.rejects(
    () => provider.resume(ctx, { resumeSessionId: "session-gone" }),
    /its recorded working directory no longer exists/,
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// M1 (2026-09-17): stored_session_id DRIFT tolerance — the identity map always
// tracks the latest adopted pair (the gateway may remint the durable key on
// resume). followGatewaySessionId is TS-private → runtime-accessible here.
// ─────────────────────────────────────────────────────────────────────────────

function adoptionClient({ liveId = null, storedId = null } = {}) {
  const adoptedListeners = new Set();
  const client = {
    get sessionId() { return liveId; },
    get storedSessionId() { return storedId; },
    setLive(value) { liveId = value; },
    setStored(value) { storedId = value; },
    adopt(l, s) {
      client.setLive(l);
      client.setStored(s);
      for (const listener of [...adoptedListeners]) listener({ session_id: l, stored_session_id: s });
    },
    on() { return () => { }; },
    onFailure() { return () => { }; },
    onAdopted(listener) {
      adoptedListeners.add(listener);
      return () => adoptedListeners.delete(listener);
    },
    _adoptedCount: () => adoptedListeners.size,
  };
  return client;
}

test("adopted gateway session ids are upserted into the map (create path)", async () => {
  const home = mkdtempSync(join(tmpdir(), "superd-hermes-follow-"));
  // The real create flow persists the record (with cwd) before following.
  upsertSession(home, "session-follow", { gatewaySessionId: null, gatewayStoredSessionId: null, cwd: home, createdAt: Date.now(), preset: null });
  const ctx = providerContext(home);
  const provider = new HermesProvider(ctx);
  const client = adoptionClient();
  provider.followGatewaySessionId("session-follow", client);

  client.adopt("live-1", "stored-1");
  const record = sessionRecord(home, "session-follow");
  assert.equal(record.gatewaySessionId, "live-1");
  assert.equal(record.gatewayStoredSessionId, "stored-1");
});

test("stored_session_id drift: a reminted durable key REPLACES the map entry", async () => {
  const home = mkdtempSync(join(tmpdir(), "superd-hermes-drift-"));
  upsertSession(home, "session-drift", {
    gatewaySessionId: "old-live",
    gatewayStoredSessionId: "old-stored",
    cwd: home,
    createdAt: Date.now(),
    preset: null,
  });
  const ctx = providerContext(home);
  const provider = new HermesProvider(ctx);
  const client = adoptionClient();
  provider.followGatewaySessionId("session-drift", client);

  // Resume adopts with a REMINTED durable key — the map must follow it.
  client.adopt("new-live", "new-stored");
  const record = sessionRecord(home, "session-drift");
  assert.equal(record.gatewaySessionId, "new-live", "live id refreshed");
  assert.equal(record.gatewayStoredSessionId, "new-stored", "reminted durable key replaces the stored one");
  // cwd/createdAt/preset survive the merge (upsert patch semantics)
  assert.equal(record.cwd, home);
  assert.equal(record.preset, null);
});

test("followGatewaySessionId unsubscribes after the first adoption (one materialization per client)", async () => {
  const home = mkdtempSync(join(tmpdir(), "superd-hermes-unsub-"));
  upsertSession(home, "session-unsub", { gatewaySessionId: null, gatewayStoredSessionId: null, cwd: home, createdAt: Date.now(), preset: null });
  const ctx = providerContext(home);
  const provider = new HermesProvider(ctx);
  const client = adoptionClient();
  provider.followGatewaySessionId("session-unsub", client);
  assert.equal(client._adoptedCount(), 1, "subscribed once");
  client.adopt("live-1", "stored-1");
  assert.equal(client._adoptedCount(), 0, "unsubscribed after the first adoption");
  // a second adoption (impossible on a single-session client, but defensively) does not rewrite
  client.adopt("live-2", "stored-2");
  const record = sessionRecord(home, "session-unsub");
  assert.equal(record.gatewayStoredSessionId, "stored-1");
});

 test("persisted blank draft without native id reaches lazy write adoption", async () => {
 const home=mkdtempSync(join(tmpdir(),"blank-adopt-"));
 upsertSession(home,"session-draft",{gatewaySessionId:null, gatewayStoredSessionId:null,cwd:home,createdAt:Date.now(),preset:null});
 const ctx=providerContext(home,{persistence:false});
 ctx.provide("sessionPersistence",{open:async ()=>({read:async()=>({events:[{type:"model/selection",data:{provider:"p",model:"m"}}]}),close:async()=>{}})});
 ctx.provide("sessionData",{open:async (_id,options)=>{assert.equal(options.mode,"write");throw new Error("blank write adoption reached");}});
 const provider=new HermesProvider(ctx);
 await assert.rejects(provider.resume(ctx,{resumeSessionId:"session-draft"}),/blank write adoption reached/);
 });

test("create and restore close owned data when preparation fails", async () => {
  for (const mode of ["create", "restore"]) {
    const home = mkdtempSync(join(tmpdir(), "hermes-data-"));
    const ctx = providerContext(home);
    let closed = 0;
    const data = { close: async () => { closed++; } };
    ctx.provide("sessionData", {
      create: async (id) => { assert.equal(id, "session-data"); return data; },
      open: async (id, options) => { assert.equal(id, "session-data"); assert.equal(options.mode, "write"); return data; },
    });
    ctx.provide("sessions", { prepare(received, options) {
      assert.equal(received, data);
      assert.equal(options.mode, mode);
      throw new Error("preparation failed");
    } });
    const provider = new HermesProvider(ctx);
    if (mode === "restore") upsertSession(home, "session-data", {
      gatewaySessionId: "live", gatewayStoredSessionId: "stored", cwd: home, createdAt: Date.now(), preset: "danger-full-access",
    });
    const operation = mode === "create"
      ? provider.createAgent(ctx, { sessionId: "session-data", meta: { cwd: home } })
      : provider.resume(ctx, { resumeSessionId: "session-data" });
    await assert.rejects(operation, /preparation failed/);
    assert.equal(closed, 1);
  }
});

test("unsupported createFromData closes caller-owned data", async () => {
  const home = mkdtempSync(join(tmpdir(), "hermes-data-"));
  const ctx = providerContext(home);
  const provider = new HermesProvider(ctx);
  let closed = 0;
  await assert.rejects(provider.createFromData(ctx, { close: async () => { closed++; } }, { mode: "create" }), /no native session fork or import/);
  assert.equal(closed, 1);
});

test("late create and open data are closed after signal or owner cancellation", async () => {
  for (const mode of ["create", "restore"]) for (const cancellation of ["signal", "owner"]) {
    const home = mkdtempSync(join(tmpdir(), "hermes-late-"));
    const ctx = providerContext(home);
    let resolveData;
    let entered;
    const started = new Promise(resolve => { entered = resolve; });
    const pending = new Promise(resolve => { resolveData = resolve; });
    ctx.provide("sessionData", {
      create: () => { entered(); return pending; },
      open: () => { entered(); return pending; },
    });
    let disposeOwner;
    const owner = { effect(register) { disposeOwner = register(); return () => {}; } };
    const controller = new AbortController();
    const provider = new HermesProvider(ctx);
    if (mode === "restore") upsertSession(home, "session-late", {
      gatewaySessionId: "live", gatewayStoredSessionId: "stored", cwd: home, createdAt: Date.now(), preset: "danger-full-access",
    });
    const result = mode === "create"
      ? provider.createAgent(owner, { sessionId: "session-late", meta: { cwd: home }, signal: controller.signal })
      : provider.resume(owner, { resumeSessionId: "session-late", signal: controller.signal });
    await started;
    if (cancellation === "signal") controller.abort(new Error("cancelled by caller"));
    else disposeOwner();
    await assert.rejects(result, /cancelled by caller|owner disposed/);
    let closed = 0;
    resolveData({ close: async () => { closed++; } });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(closed, 1, `${mode} ${cancellation}`);
  }
});

test("setup failure closes acquired session data", async () => {
  const home = mkdtempSync(join(tmpdir(), "hermes-setup-"));
  const ctx = providerContext(home);
  let closed = 0;
  const data = { close: async () => { closed++; }, flush: async () => {} };
  const session = { id: "session-setup", snapshotEvents: () => [], append: () => {} };
  ctx.provide("sessionData", { create: async () => data });
  ctx.provide("sessions", { prepare: () => session, enter: () => () => {}, announce: () => {} });
  const provider = new HermesProvider(ctx);
  provider.catalog = async () => ({ models: [], provider: "hermes" });
  await assert.rejects(provider.createAgent(ctx, {
    sessionId: "session-setup", meta: { cwd: home }, setup: async () => { throw new Error("setup failed"); },
  }), /setup failed/);
  assert.equal(closed, 1);
});

test("cancelled pending setup closes data and never commits its late result", async () => {
  const home = mkdtempSync(join(tmpdir(), "hermes-setup-abort-"));
  const ctx = providerContext(home);
  let closed = 0, commits = 0, resolveSetup, setupStarted;
  const started = new Promise(resolve => { setupStarted = resolve; });
  const pending = new Promise(resolve => { resolveSetup = resolve; });
  const data = { close: async () => { closed++; }, flush: async () => {} };
  const session = { id: "session-setup-abort", snapshotEvents: () => [], append: () => {} };
  ctx.provide("sessionData", { create: async () => data });
  ctx.provide("sessions", { prepare: () => session, enter: () => () => {}, announce: () => {} });
  const provider = new HermesProvider(ctx);
  provider.catalog = async () => ({ models: [], provider: "hermes" });
  const controller = new AbortController();
  const result = provider.createAgent(ctx, {
    sessionId: "session-setup-abort", meta: { cwd: home }, signal: controller.signal,
    setup: () => { setupStarted(); return pending; },
  });
  await started;
  controller.abort(new Error("cancelled setup"));
  await assert.rejects(result, /cancelled setup/);
  assert.equal(closed, 1);
  resolveSetup({ commit() { commits++; } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(commits, 0);
});

test("setup writes to a real announced Session and cleanup removes it", async () => {
  const { MemorySessionDataService } = await import("@deepseek-ai/dsh-agent-loop-testkit");
  const { default: SessionStore } = await import("@deepseek-ai/dsh-session-store");
  const home = mkdtempSync(join(tmpdir(), "hermes-real-session-"));
  const ctx = new Context();
  ctx.provide("dshHomePath", home);
  ctx.provide("sessionPersistence", {});
  ctx.provide("agents", { setFactory() {}, enter: () => () => {}, announce: async () => {} });
  await ctx.plugin(MemorySessionDataService);
  await ctx.plugin(SessionStore);
  const provider = await new Promise(resolve => {
    ctx.inject(["sessions", "sessionData"], inner => { resolve(new HermesProvider(inner)); });
  });
  provider.catalog = async () => ({ models: [], provider: "hermes" });
  let observed;
  const handle = await provider.createAgent(ctx, {
    sessionId: "session-setup-real", meta: { cwd: home },
    setup: async (_ctx, agent) => {
      observed = agent.session.append("model/selection", { provider: "hermes", model: "example" });
    },
  });
  assert.equal(observed.type, "model/selection");
  assert.equal(ctx.sessions.get("session-setup-real"), handle.agent.session);
  assert.equal(handle.agent.session.snapshotEvents().at(-1).type, "model/selection");
  await handle.dispose();
  assert.equal(ctx.sessions.get("session-setup-real"), undefined);
  await ctx.fiber.dispose();
});

test("agent creation listener receives cancellation and rolls back real registries", async () => {
  const { MemorySessionDataService } = await import("@deepseek-ai/dsh-agent-loop-testkit");
  const { default: SessionStore } = await import("@deepseek-ai/dsh-session-store");
  const { default: SessionProjectionRegistry } = await import("@deepseek-ai/dsh-session-projection");
  const { default: AgentRegistry } = await import("@deepseek-ai/dsh-agent");
  let closes = 0;
  class TrackingData extends MemorySessionDataService {
    async create(...args) {
      const data = await super.create(...args);
      const close = data.close.bind(data);
      data.close = async () => { closes++; return close(); };
      return data;
    }
  }
  const home = mkdtempSync(join(tmpdir(), "hermes-announce-abort-"));
  const ctx = new Context();
  ctx.provide("dshHomePath", home);
  ctx.provide("sessionPersistence", {});
  await ctx.plugin(TrackingData);
  await ctx.plugin(SessionStore);
  await ctx.plugin(SessionProjectionRegistry);
  await ctx.plugin(AgentRegistry);
  let listenerStarted;
  const started = new Promise(resolve => { listenerStarted = resolve; });
  ctx.on("agent/created", async ({ signal }) => {
    listenerStarted();
    if (!signal) return await new Promise(() => {});
    if (signal.aborted) return;
    await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
  });
  const provider = await new Promise(resolve => {
    ctx.inject(["agents", "sessions", "sessionData"], inner => { resolve(new HermesProvider(inner)); });
  });
  provider.catalog = async () => ({ models: [], provider: "hermes" });
  const controller = new AbortController();
  const result = provider.createAgent(ctx, { sessionId: "session-announce", meta: { cwd: home }, signal: controller.signal });
  await started;
  controller.abort(new Error("announce cancelled"));
  const outcome = await Promise.race([
    result.then(() => "resolved", error => error.message),
    new Promise(resolve => setTimeout(() => resolve("TIMEOUT"), 100)),
  ]);
  assert.equal(outcome, "announce cancelled");
  assert.equal(ctx.agents.get("session-announce"), undefined);
  assert.equal(ctx.sessions.get("session-announce"), undefined);
  assert.equal(closes, 1);
  await ctx.fiber.dispose();
});
