import test from "node:test";
import assert from "node:assert/strict";
import { Context } from "@deepseek-ai/cordis";
import { Session } from "@deepseek-ai/dsh-session";
import { OmpAgent } from "../dist/agent.js";

const fallback = { provider: "default-provider", model: "default-model" };
const recorded = { provider: "recorded-provider", model: "recorded-model" };
const override = { provider: "selected-provider", model: "selected-model" };
const message = { id: "input", role: "user", content: [{ type: "text", text: "hello" }], source: { kind: "user" } };

// The public Agent path and real DSH Session/dispatch run here; only the OMP
// transport and host contributions are fakes. No CLI, model request or fetch.
function fixture(t, { resumed = false, assemble, request } = {}) {
  const seed = resumed ? [
    { type: "turn/start", seq: 0, time: 1, data: { turn: 1 } },
    { type: "step/start", seq: 1, time: 1, data: { turn: 1, step: 1 } },
    { type: "request/header", seq: 2, time: 1, data: { header: { config: recorded }, reason: "initial" } },
    { type: "step/end", seq: 3, time: 1, data: { turn: 1, step: 1 } },
    { type: "turn/end", seq: 4, time: 1, data: { turn: 1, reason: { kind: "completed" } } },
  ] : undefined;
  const session = Session.create("omp-assembly", seed);
  const ctx = new Context();
  ctx.provide("agentDefaultModel", { currentSelection: () => fallback });
  const calls = [];
  if (assemble) ctx.provide("systemPrompt", { assemble: async context => {
    calls.push(["assemble", context]);
    return assemble(context);
  } });
  ctx.on("agent/request", async (payload, next) => {
    const base = await next();
    calls.push(["request", payload, base]);
    return request ? request(base) : base;
  });
  const listeners = [];
  let delivered;
  const prompted = new Promise(resolve => { delivered = resolve; });
  const rpc = {
    spawned: false,
    on: fn => listeners.push(fn), onTitle() {}, onFailure() {},
    async ensureStarted() { calls.push(["start"]); this.spawned = true; },
    async getSystemPrompt() { return undefined; },
    async getState() { return { isStreaming: false }; },
    async getSessionStats() { return null; },
    async setModel(provider, model) { calls.push(["model", { provider, model }]); },
    async prompt(text) {
      calls.push(["prompt", text]);
      listeners.forEach(fn => fn({ type: "agent_end" }));
      delivered();
    },
    close() {},
  };
  const agent = new OmpAgent(ctx, session.id, {}, session, rpc);
  t.after(async () => { await agent.dispose(); await ctx.fiber.dispose(); });
  return { agent, session, rpc, calls, prompted };
}

for (const resumed of [false, true]) {
  test(`${resumed ? "resumed recorded" : "fresh"} selection assembles the live Session, agent and scope before dispatch`, { timeout: 3000 }, async t => {
    let selected;
    const f = fixture(t, {
      resumed,
      assemble: async context => {
        // Session-dependent contributions must not silently become registry-only.
        selected = context.session.requestHeader()?.config ?? override;
      },
      request: base => selected ?? base,
    });
    assert.equal(f.agent.session, f.session, "assembly must receive the live object, not a wrapper");
    assert.equal(f.rpc.spawned, false);
    assert.deepEqual(f.calls, [], "construction is inert, including prompt assembly");
    f.agent.followup(message);
    await f.prompted;
    await f.agent.whenIdle();
    const context = f.calls.find(([kind]) => kind === "assemble")[1];
    assert.equal(context.session, f.session);
    assert.equal(context.agent, f.agent, "older supported hosts still consume context.agent");
    assert.equal(context.scope, f.agent);
    assert.deepEqual(f.calls.map(([kind]) => kind), ["start", "assemble", "request", "model", "prompt"]);
    assert.deepEqual(f.calls.find(([kind]) => kind === "model")[1], resumed ? recorded : override);
    assert.deepEqual(f.calls.find(([kind]) => kind === "request")[2], resumed ? recorded : fallback);
  });
}

for (const requestFails of [false, true]) {
  test(`assembly failure still ${requestFails ? "falls back when the request waterfall fails" : "runs the selection waterfall"}`, { timeout: 3000 }, async t => {
    const f = fixture(t, {
      resumed: true,
      assemble: async () => { throw new Error("assembly failed"); },
      request: () => {
        if (requestFails) throw new Error("request failed");
        return override;
      },
    });
    f.agent.followup(message);
    await f.prompted;
    await f.agent.whenIdle();
    assert.deepEqual(f.calls.map(([kind]) => kind), ["start", "assemble", "request", "model", "prompt"]);
    assert.deepEqual(f.calls.find(([kind]) => kind === "model")[1], requestFails ? recorded : override);
    assert.equal(f.session.snapshotEvents().at(-1).data.reason.kind, "completed");
  });
}

test("a pending assembly is awaited before model sync or prompt delivery", { timeout: 3000 }, async t => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  t.after(() => release.resolve());
  const f = fixture(t, { assemble: async () => {
    entered.resolve();
    await release.promise;
  } });
  f.agent.followup(message);
  await entered.promise;
  assert.deepEqual(f.calls.map(([kind]) => kind), ["start", "assemble"]);
  release.resolve();
  await f.prompted;
  await f.agent.whenIdle();
  assert.deepEqual(f.calls.map(([kind]) => kind), ["start", "assemble", "request", "model", "prompt"]);
});
