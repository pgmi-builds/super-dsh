/**
 * dsh-omp-provider (SDK face) — OMP provider plugin for DeepSeek Harness.
 *
 * Replaces the built-in agent loop with an `AgentFactory` that hosts sessions in
 * ONE bun sidecar embedding the OMP core (SDK transport: `LazyOmpRpc` →
 * `OmpSdkClient` over `sidecar/main.ts`) and bridges its event stream into the
 * Dash Agent/Session contracts.
 *
 * Difference from the RPC line (`@pgmi-builds/agent-omp`): the runtime is NOT on
 * the operator's machine. This package declares no coding-agent/bun dependency;
 * the durable runtime (bun + the pinned package + this package's sidecar) is
 * fetched into the world home on the FIRST real dispatch. Nothing here fetches
 * or spawns before that: this provider is constructed by the world plugin (which
 * itself only reports a missing runtime), and every passive path — cold list,
 * replay, model catalog — answers from disk.
 *
 * Mirrors `@deepseek-ai/dsh-agent-loop`'s creation transaction
 * (prepare → setup → publish) so the session + agent publish as one ordered
 * lifecycle.
 *
 * Phase 3 adds resume:
 *   - `createAgent` records the Dash→OMP session identity in `OmpSessionIndex`
 *     (OMP owns the transcript, Dash owns the live identity).
 *   - `resume` re-attaches the OMP session file through the sidecar (`--resume`)
 *     and restores the persisted Dash session log (`sessionPersistence.prepare`),
 *     so the Web UI's cold listing/history/follow-up path (`session.list`,
 *     `session.history`, `session.prompt` → `agents.resume`) reopens the exact
 *     transcript it rendered before the restart. The OMP transcript is replayed
 *     (`get_messages`) only when no Dash log was persisted.
 */
import { realpathSync, statSync } from "node:fs";
import { Context, Service } from "@deepseek-ai/cordis";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  Agent,
  AgentFactory,
  AgentHandle,
  AgentOptions,
  AgentSetup,
  CreateAgentOptions,
  CreateAgentFromDataOptions,
  ResumeAgentOptions,
} from "@deepseek-ai/dsh-agent";
import type { LlmRuntime } from "@deepseek-ai/dsh-llm";
import { type Session, type SessionEvent, type SessionHeader, type SessionId } from "@deepseek-ai/dsh-session";
import { SessionPreparation } from "@deepseek-ai/dsh-session-store";
import type { SessionData } from "@deepseek-ai/dsh-session-data";
import { LazyOmpRpc, type OmpAgentRpc } from "./lazy-rpc.js";
import { createOmpSdkTransport, type OmpSdkTransport } from "./transport.js";
import type { OmpSdkClient } from "./sdk-client.js";
import { OmpAgent } from "./agent.js";
import { OmpLlmAdapter } from "./adapter.js";
import { registerOmpPreset } from "./agent-preset-omp.js";
import { resolveEntryById } from "./pairing.js";
import { cwdFromSessionFile, foreignWriterPid, OMP_SESSIONS_ROOT, parseSelector as parseModelSelector, readOmpDefaultModelFromConfig, sessionHeaderId } from "./omp-store.js";
import { ompModelRoles, ompSetModelRoles } from "./omp-cli.js";
import { loadOmpModels, ompProviderIds, refreshOmpModelsCli } from "./models.js";
import { OMP_NATIVE_HOME, STORAGE_RECONCILE_INTERVAL_MS } from "./knobs.js";
import { defaultPermissionPreset, envApprovalMode, resolveSpawnPermission } from "./permission.js";
import { closeBridgeStore, getBridgeStore, initBridgeStore } from "./store/index.js";
import { prepareIndex, upsertCreated } from "./store/reconcile.js";
import { installOmpDiscovery } from "./discovery.js";

/** Realpath of a recorded cwd, accepted only when it names an existing directory. */
function validatedCwd(cwd: string | undefined): string | undefined {
  if (cwd === undefined) return undefined;
  try {
    const canonical = realpathSync(cwd);
    return statSync(canonical).isDirectory() ? canonical : undefined;
  } catch {
    return undefined;
  }
}

/** Diagnostic trace (OMP_TRACE=1 on the dsh process enables stderr tracing). */
const trace = (...parts: unknown[]): void => {
  if (process.env.OMP_TRACE === "1") process.stderr.write(`[omp-sdk-provider ${Date.now() % 1_000_000}] ${parts.join(" ")}\n`);
};

async function raceAbort<T>(pending: PromiseLike<T> | T, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let rejectAbort: (reason: unknown) => void = () => {};
  const cancelled = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
  const onAbort = (): void => rejectAbort(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  try { return await Promise.race([pending, cancelled]); }
  finally { signal.removeEventListener("abort", onAbort); }
}

async function acquireData(owner: Context, signal: AbortSignal | undefined, acquire: (signal: AbortSignal) => Promise<SessionData>): Promise<SessionData> {
  owner.fiber.assertActive();
  const ownerAbort = new AbortController();
  const unfollow = owner.effect(() => () => ownerAbort.abort(new Error("agent owner disposed during data acquisition")));
  const combined = signal === undefined ? ownerAbort.signal : AbortSignal.any([signal, ownerAbort.signal]);
  let pending: Promise<SessionData> | undefined;
  try {
    combined.throwIfAborted();
    pending = Promise.resolve().then(() => acquire(combined));
    const data = await raceAbort(pending, combined);
    combined.throwIfAborted();
    return data;
  } catch (error) {
    if (combined.aborted && pending !== undefined) void pending.then(data => data.close().catch(() => {}), () => {});
    throw error;
  } finally { await unfollow(); }
}
/**
 * Whether any live OMP session currently holds the SDK transport's child.
 *
 * The reconcile tick's catalog read is a real `omp models --json` subprocess,
 * so this gate is load-bearing (AGENTS.md §五·五: the periodic tick never
 * materializes a runtime). For this line the periodic path does NOT touch the
 * sidecar at all — the data plane is the CLI — but the tick must still pull
 * zero children, and the SDK wrapper's `spawned` is the honest fact to gate on.
 * Sessions count only once they actually spawned: a draft session holds a
 * `LazyOmpRpc` with no child (and no fetched runtime) yet.
 * Exported beside the plugin (the cordis surface itself is unchanged) so the
 * no-sidecar guard can pin this gate's truth table behaviourally — a shape
 * regex alone cannot see an empty input set.
 */
export function liveOmpSessionExists(sessions: Iterable<OmpAgentRpc>): boolean {
  for (const rpc of sessions) {
    if (rpc.spawned) return true;
  }
  return false;
}

/** The slice of `ctx.workspaceRegistry` the boot workspace-reconcile reads. */
interface WorkspaceEntitySlice {
  readonly id: string;
  readonly path: string;
  readonly sessionIds: readonly string[];
  attachSession(sessionId: string): Promise<void>;
}
interface WorkspaceRegistrySlice {
  resolveByPath(path: string): Promise<WorkspaceEntitySlice | undefined>;
  create(path: string, title?: string): Promise<WorkspaceEntitySlice>;
  list(): WorkspaceEntitySlice[];
}

export class OmpProvider extends Service implements AgentFactory {
  /**
   * `agentDefaultModel` is load-bearing, not decorative: the harness owns the
   * "default for new sessions" selection there (`@deepseek-ai/dsh-agent-default-model`,
   * mounted by dsh-base with a hard-coded `deepseek-official/deepseek-flash`),
   * and this bridge is the only thing that feeds it OMP's configured default.
   * Without the inject the context cannot resolve the service, every
   * `saveSelection` in #syncModelDefaultTick silently no-ops, and a fresh
   * session inherits the unserved native default → `session/model-unavailable`.
   */
  static inject: string[] = ["agents", "sessions", "sessionData", "llm", "agentDefaultModel", "settings"];

  /** Plain holder — prevents Cordis re-tracing the factory's ctx through a caller shadow. */
  private readonly runtime: { ctx: Context };
  /**
   * The SDK transport (one sidecar pool per provider = per dsh process). Built
   * here, but CONSTRUCTION-FREE: the pool is inert until the first session's
   * first prompt reaches `OmpSdkSidecar#start()`.
   */
  private readonly transport: OmpSdkTransport;
  /** Live SDK-backed agents by dash id, for avoidance hand-off. */
  private readonly heldAgents = new Map<string, AgentHandle>();
  /**
   * Live transport wrappers by dash id — the reconcile tick's liveness gate
   * (AGENTS.md §五·五): a draft session counts as live only once its
   * `spawned` flips, which is exactly when the runtime fetch + sidecar start
   * have happened. Entries are dropped with the handle.
   */
  private readonly liveSessions = new Set<OmpAgentRpc>();
  /**
   * Persist the default selection into the settings section.
   *
   * `ctx.agentDefaultModel.saveSelection()` cannot do it: the harness service
   * installs the section from an `inject(["settings"], …)` callback but then
   * writes through `this.ctx.get("settings")?.replace(…)` on its UNSCOPED
   * context, where `settings` is not injected — so the optional chain swallows
   * the lookup and the call is a silent no-op (verified: it returns undefined
   * and the settings file is untouched). We therefore write the installed
   * section directly through our own injected `settings` service; the harness
   * still reads it back through `installSection`'s fold, so behaviour is
   * unchanged for every other consumer.
   */
  async #saveDefaultSelection(selection: { provider: string; model: string }): Promise<void> {
    const settings = this.runtime.ctx.get("settings") as
      | { replace?: (namespace: string, value: unknown) => Promise<unknown> }
      | undefined;
    await settings?.replace?.("agent-default-model", {
      provider: selection.provider,
      model: selection.model,
    });
  }

  /** Shadow of OMP's `modelRoles.default` (`provider/model`) seen last tick. */
  #ompDefaultKey = "";
  /** Shadow of DSH's agentDefaultModel selection (`provider/model`) seen last tick. */
  #dshSelectionKey = "";

  constructor(ctx: Context) {
    super(ctx, "ompProvider");
    this.runtime = { ctx };
    // NOTE: constructing the transport fetches nothing and spawns nothing —
    // it only wires the pool the first dispatch will drive.
    this.transport = createOmpSdkTransport();
    ctx.effect(() => ctx.agents.setFactory(this), "ompProvider.setFactory()");
    // Native-home ruling (2026-09-17): the sidecar runs on the operator's
    // native OMP home (`~/.omp`; $OMP_HOME overrides in tests) — no app-home
    // bootstrap, no config seeding. The world DSH home only holds DSH state,
    // and the world home holds the lazily fetched SDK runtime.
    this.#registerModelCatalog();
    // Boot the centralized index BEFORE any service reads session state: warm
    // pass + migration, so the first landing sees real titles/models (D5.1).
    initBridgeStore();
    void this.#syncModelDefaultTick();
    // dsh-shape-session-log: the native jsonl backend (re-enabled in the patch)
    // is the sole `sessionPersistence` — the plugin no longer provides a union
    // persistence. Session list/page/replay come from native components; agent-omp
    // is only the producer (writes the dsh session log on live turns).
    // 0.1.7: roster/selection/document RPC + the `agentPreset` session
    // projection all live in the host AgentPresetRegistry (mounted by the
    // dsh-web-app bundle's `agent-preset-registry` row; the adapter patch pins
    // its `default` to the OMP preset). The bridge only registers its one
    // fixed preset into the registry — no service of its own anymore.
    registerOmpPreset(ctx);
    ctx.effect(() => () => closeBridgeStore(), "ompProvider.storeClose()");
    this.#reconcileWorkspaces();
    // OMP skills + slash commands into the host's `skills`/`commands` seams.
    installOmpDiscovery(ctx);
  }

  /**
   * Two-way default-model sync, evaluated once per reconcile tick (and once
   * at boot): OMP's `modelRoles.default` (CLI) ↔ DSH's `agentDefaultModel`
   * selection. TUI semantics on both sides — a default write survives
   * sessions. Direction is decided by shadow keys: whichever side moved
   * since the last tick wins, and an echo (same value round-tripping back)
   * is a no-op.
   */
  async #syncModelDefaultTick(): Promise<void> {
    const service = this.runtime.ctx.get("agentDefaultModel") as
      | {
          currentSelection?: () => { provider: string; model: string };
          saveSelection?: (selection: { provider: string; model: string }) => Promise<unknown>;
        }
      | undefined;
    // Source of truth is OMP's config.yml ON DISK, never the live transport:
    // the `omp` child is cold at boot and this tick must publish OMP's default
    // to `ctx.agentDefaultModel` immediately (archived default-model contract).
    const ompParsed = readOmpDefaultModelFromConfig();
    const ompKey = ompParsed === undefined ? undefined : `${ompParsed.provider}/${ompParsed.model}`;
    const dsh = service?.currentSelection?.();
    const dshKey = dsh === undefined ? undefined : `${dsh.provider}/${dsh.model}`;
    try {
      if (ompKey !== undefined && ompKey !== this.#ompDefaultKey) {
        // OMP side moved (TUI default switch or config edit): carry it into
        // the store and the DSH default so new Web sessions inherit it.
        this.#ompDefaultKey = ompKey;
        if (ompParsed !== undefined) {
          getBridgeStore()?.setOmpDefaultModel(ompParsed.provider, ompParsed.model);
          await this.#saveDefaultSelection(ompParsed);
          this.#dshSelectionKey = ompKey;
          this.runtime.ctx.logger.info(`omp-provider: default model ← OMP: ${ompKey}`);
        }
      } else if (dshKey !== undefined && dshKey !== this.#dshSelectionKey) {
        // DSH side moved (Web UI selector switch): propagate into OMP's
        // modelRoles.default through the CLI so TUI sessions inherit it.
        this.#dshSelectionKey = dshKey;
        if (dsh !== undefined && dshKey !== this.#ompDefaultKey) {
          // Guard: never write a selection OMP cannot serve into the operator's
          // native config (e.g. dash's built-in `deepseek-official`, which no
          // adapter serves) — that would poison `~/.omp/agent/config.yml`.
          const served = loadOmpModels().some(
            (candidate) => candidate.provider === dsh.provider && candidate.id === dsh.model,
          );
          if (!served) {
            this.runtime.ctx.logger.warn(`omp-provider: refusing to write an unserved selection → OMP: ${dshKey}`);
            return;
          }
          const next = { ...((await ompModelRoles()) ?? {}), default: `${dsh.provider}/${dsh.model}` };
          if (await ompSetModelRoles(next)) {
            this.#ompDefaultKey = dshKey;
            this.runtime.ctx.logger.info(`omp-provider: default model → OMP: ${dshKey}`);
          } else {
            this.runtime.ctx.logger.warn(`omp-provider: default model → OMP write failed: ${dshKey}`);
          }
        }
      }
    } catch (error) {
      this.runtime.ctx.logger.warn(`omp-provider: default model sync failed: ${String(error)}`);
    }
  }


  /**
   * Reconcile the Web UI workspace sidebar against the scanned OMP store.
   *
   * The upstream workspace registry (`dsh-workspace`) only auto-groups by cwd
   * on its FIRST boot (`bootstrap`); every session appearing later is grouped
   * solely by `workspace.attachSession`, which the apiproxy calls only during
   * `create`. TUI-born OMP sessions never pass through `create`, so without
   * this pass they land in the "Ungrouped" bucket even though their cwd is
   * durable in the transcript. Attach each scanned session by its DASH-facing
   * id (dev_0.0.3 §11: OMP ids never cross the bridge boundary) to the
   * workspace owning its canonical cwd — idempotent, fail-soft, every boot.
   */
  #reconcileWorkspaces(): void {
    this.runtime.ctx.inject(["workspaceRegistry"], (wctx) => {
      const registry = wctx.get("workspaceRegistry") as WorkspaceRegistrySlice | undefined;
      if (registry === undefined) return;
      const run = (): void => {
        const store = getBridgeStore();
        if (store !== undefined) prepareIndex(store);
        void this.#syncModelDefaultTick();
        // AGENTS.md §五·五 "tick 永不 spawn": the catalog refresh runs a real
        // `omp models --json` subprocess, so it may only fire while an OMP
        // session is live. An idle daemon's tick pulls ZERO children; the
        // on-disk model cache (models.ts) keeps serving the boot catalog.
        if (liveOmpSessionExists(this.liveSessions)) void refreshOmpModelsCli();
        void this.#attachScannedSessions(registry);
      };
      run();
      // The registry groups by cwd only at ITS boot, so TUI-side sessions
      // created later (the store gains files at any time) would sit in
      // "Ungrouped" forever. Re-attach periodically: idempotent, fail-soft,
      // and the scan is a stat pass over the store.
      const timer = setInterval(run, STORAGE_RECONCILE_INTERVAL_MS);
      timer.unref();
      wctx.effect(() => () => clearInterval(timer), "ompProvider.reconcileTimer()");
    });
  }

  /** One idempotent attach pass: every scanned session joins the workspace owning its canonical cwd. */
  async #attachScannedSessions(registry: WorkspaceRegistrySlice): Promise<void> {
    try {
      const excluded = new Set<string>();
      for (const home of [
        OMP_NATIVE_HOME,
        process.env.DSH_HOME ?? join(homedir(), ".omp", "dsh"),
      ]) {
        try {
          excluded.add(realpathSync(home));
        } catch {
          // Unresolvable home: nothing to exclude.
        }
      }
      const groups = new Map<string, string[]>();
      const store = getBridgeStore();
      if (store === undefined) return;
      for (const row of store.list()) {
        const cwd = validatedCwd(row.cwd ?? undefined);
        if (cwd === undefined || excluded.has(cwd)) continue;
        const id = row.dsh_session_id;
        const ids = groups.get(cwd);
        if (ids === undefined) groups.set(cwd, [id]);
        else if (!ids.includes(id)) ids.push(id);
      }
      for (const [path, ids] of groups) {
        const workspace = (await registry.resolveByPath(path)) ?? (await registry.create(path));
        for (const id of ids) {
          if (!workspace.sessionIds.includes(id)) await workspace.attachSession(id);
        }
      }
    } catch (error) {
      this.runtime.ctx.logger.warn(`omp-provider: workspace reconciliation failed: ${String(error)}`);
    }
  }

  /**
   * Register the OMP-backed LLM adapter so the browser model selector (an RPC
   * round-trip through the apiproxy reading `ctx.llm.*`) advertises OMP's real
   * providers and models. The registration is tied to the LLM runtime's own
   * lifecycle, mirroring `llm-deepseek`/`llm-pi-ai` (which the profile disables).
   */
  #registerModelCatalog(): void {
    const llm = this.runtime.ctx.get("llm") as LlmRuntime | undefined;
    if (llm === undefined) return;
    const providers = ompProviderIds();
    if (providers.length === 0) {
      this.runtime.ctx.logger.warn("omp-provider: no OMP models discovered; the model selector will be empty");
      return;
    }
    llm.registerAdapter(providers, new OmpLlmAdapter());
  }

  async createAgent(ownerCtx: Context, options: CreateAgentOptions): Promise<AgentHandle> {
    if (options.meta?.parentSession !== undefined) throw new Error(`cannot fork session "${options.meta.parentSession}" onto the OMP provider: OMP has no native session fork`);
    const data = await acquireData(ownerCtx, options.signal, signal => this.runtime.ctx.sessionData.create(options.sessionId, options.meta, { ...options, signal }));
    return this.createFromData(ownerCtx, data, { mode: "create", agentOptions: options.agentOptions, setup: options.setup, signal: options.signal });
  }

  async resume(ownerCtx: Context, options: ResumeAgentOptions): Promise<AgentHandle> {
    const loopCtx = this.runtime.ctx;
    if (loopCtx.get("sessionPersistence") === undefined) throw new Error(`cannot resume session "${options.resumeSessionId}": session persistence is not configured`);
    const data = await acquireData(ownerCtx, options.signal, signal => loopCtx.sessionData.open(options.resumeSessionId, { mode: "write", signal }));
    return this.createFromData(ownerCtx, data, { mode: "restore", agentOptions: options.agentOptions, setup: options.setup, signal: options.signal });
  }

  async createFromData(ownerCtx: Context, data: SessionData, options: CreateAgentFromDataOptions): Promise<AgentHandle> {
    const loopCtx = this.runtime.ctx;
    const id = data.header.id;
    let preparation: SessionPreparation | undefined;
    let rpc: LazyOmpRpc | undefined;
    const ownerAbort = new AbortController();
    let unfollowOwner: (() => Promise<void> | void) | undefined;
    try {
      ownerCtx.fiber.assertActive();
      unfollowOwner = ownerCtx.effect(() => () => ownerAbort.abort(new Error(`agent "${id}" owner disposed during setup`)));
      const signal = options.signal === undefined ? ownerAbort.signal : AbortSignal.any([options.signal, ownerAbort.signal]);
      if (options.mode === "create" && (data.header.isSeeded || data.header.parentSession !== undefined)) {
        throw new Error(`cannot fork session "${data.header.parentSession}" onto the OMP provider: OMP has no native session fork`);
      }
      // An already-cancelled handover still constructs restore markers in memory.
      const events = signal.aborted ? await data.readEvents() : await raceAbort(data.readEvents(), signal);
      const record = options.mode === "restore" ? resolveEntryById(id) : undefined;
      const hasContent = events.some((event) => event.type === "turn/start" || event.type === "user/message" || event.type === "assistant/message");
      if (options.mode === "restore" && record === undefined && hasContent) {
        throw new Error(`cannot resume session "${id}": no OMP session is recorded for this Dash session id`);
      }
      preparation = SessionPreparation.create(loopCtx.sessions.prepare(data, { mode: options.mode }));
      if (options.mode === "restore" && !signal.aborted) await data.flush();
      signal.throwIfAborted();
      const ompFile = record?.ompSessionFile;
      const spawnCwd = validatedCwd(record?.cwd) ?? validatedCwd(data.header.cwd);
      const rowPreset = (): string | undefined => getBridgeStore()?.byDshId(String(id))?.permission_preset ?? undefined;
      const session = preparation.session;
      const spawnPermission = (): { approvalMode: string; preset: string | undefined } =>
        resolveSpawnPermission(session.snapshotEvents(), options.mode === "create" ? defaultPermissionPreset(loopCtx) : rowPreset(), envApprovalMode());
      rpc = this.transport.create({
        spawnArgs: () => ["--approval-mode", spawnPermission().approvalMode, ...(ompFile === undefined ? [] : ["--resume", ompFile])],
        cwd: spawnCwd,
      });
      if (ompFile === undefined) rpc.onSpawned((client) => { void adoptSpawnedChild(id, data.header, client, spawnPermission().preset); });
      const handle = await setupAndPublish(loopCtx, ownerCtx, id, options.agentOptions ?? {}, options.setup, session, rpc, options.mode === "create" ? "startup" : "resume", { enterSession: true, preparation, data, signal });
      return this.registerHeld(id, ompFile ?? "", handle, rpc);
    } catch (error) {
      preparation?.[Symbol.dispose]();
      rpc?.close();
      await data.close().catch(() => {});
      throw error;
    } finally { await unfollowOwner?.(); }
  }
  /**
   * Track a published RPC-backed agent, register its transport wrapper with the
   * tick's liveness gate, and hand the session to the supervisor as held. Arrow
   * FIELD (not a `#` method): the provider is exposed through a Cordis tracing
   * proxy, and hard-private methods fail their brand check on the proxy receiver
   * (the same reason setupAndPublish is module-level).
   */
  private readonly registerHeld = (id: SessionId, file: string, handle: AgentHandle, rpc: OmpAgentRpc): AgentHandle => {
    const wrapped: AgentHandle = {
      agent: handle.agent,
      dispose: async () => {
        this.heldAgents.delete(String(id));
        this.liveSessions.delete(rpc);
        await handle.dispose();
      },
    };
    this.heldAgents.set(String(id), wrapped);
    // Populate the tick's liveness gate: without this the gate is a constant
    // false and the catalog refresh never runs (dead-input regression).
    this.liveSessions.add(rpc);
    return wrapped;
  };


}

/**
 * Shared creation/resume transaction: build the agent over the prepared
 * session, run unpublished setup, and publish both in order. Kept as a
 * module-level function (not a private method) because Cordis exposes the
 * provider through a tracing proxy, which breaks hard-private (`#`) receivers.
 */
/**
 * First-spawn adoption for a lazily created session: the OMP child exists only
 * from the first prompt on, so the bridge index row and the supervisor's held
 * baseline are written HERE instead of at create time. The row copies the
 * prepared header's created_at/cwd verbatim — v2 folds header identity across
 * live/listed/loaded observations, and an independent timestamp would make
 * session/query throw SOURCE_CONFLICT for the id. Fail-soft: an adoption
 * failure degrades that session's metadata (the next reconcile pass retries
 * against the transcript), never the prompt itself.
 */
async function adoptSpawnedChild(
  id: SessionId,
  header: SessionHeader,
  client: OmpSdkClient,
  preset: string | undefined,
): Promise<void> {
  try {
    const state = await client.getState();
    const file = state.sessionFile;
    if (file === undefined || file === "") return;
    const store = getBridgeStore();
    const ompId = state.sessionId ?? sessionHeaderId(file);
    if (store !== undefined && ompId !== undefined) {
      upsertCreated(store, {
        ompSessionId: ompId,
        sessionFile: file,
        dshSessionId: String(id),
        createdAt: header.createdAt,
        cwd: header.cwd,
        ...(preset === undefined ? {} : { preset }),
      });
    }
    trace(`adoptSpawnedChild id=${id} file=${file}`);
  } catch (error) {
    trace(`adoptSpawnedChild id=${id} failed: ${String(error)}`);
  }
}

async function setupAndPublish(
  loopCtx: Context,
  ownerCtx: Context,
  id: SessionId,
  agentOptions: AgentOptions,
  setup: AgentSetup | undefined,
  session: Session,
  rpc: OmpAgentRpc,
  source: "startup" | "resume",
  opts: { enterSession: boolean; preparation?: SessionPreparation; data: SessionData; signal?: AbortSignal },
): Promise<AgentHandle> {
  let detachSession: (() => void) | undefined;
  let detachAgent: (() => void) | undefined;
  let agent: OmpAgent | undefined;
  // Late-bound teardown the agent triggers itself after its idle window
  // expires (see OmpAgent's idle exit) — defined only after publication.
  let idleExit: (() => void) | undefined;
  try {
    // Build the agent shim over the session and the live RPC client. For a
    // promoted shadow the session is already entered+announced; enterSession
    // is false and the projection is reused (seq-continuous promotion).
    agent = new OmpAgent(loopCtx, id, agentOptions, session, rpc, () => idleExit?.());

    // The live system prompt is NOT stamped here anymore: the eager append
    // turned the UI's new-session draft into a non-blank session and broke
    // the composer. It is committed on the first turn by OmpAgent's
    // #bootstrapSessionIdentity, after the lazy child spawns — surface node 0
    // ahead of turn/start, the native loop's step() ordering. A replayed or
    // resumed session seeds its own system/message from the transcript.

    await opts.data.flush();
    opts.signal?.throwIfAborted();

    if (opts.enterSession) {
      detachSession = agent.ctx.sessions.enter(session);
      agent.ctx.sessions.announce(session);
    }
    opts.signal?.throwIfAborted();
    // Setup may append events only after session/created opens the write gate.
    const commit = await raceAbort(setup?.(agent.ctx, agent), opts.signal!);
    opts.signal?.throwIfAborted();
    commit?.commit();
    opts.signal?.throwIfAborted();
    detachAgent = loopCtx.agents.enter(agent);
    // 0.1.6: announce(agent, source) is required, async, and emits agent/created
    // itself — the manual agent/session-start emission is gone upstream.
    await loopCtx.agents.announce(agent, source, opts.signal);
    opts.signal?.throwIfAborted();

    let disposed = false;
    let unfollowOwner: (() => void) | undefined;
    const dispose = async (): Promise<void> => {
      if (disposed) return;
      disposed = true;
      trace(`dispose() called for agent ${id} (source=${source}) stack=${new Error().stack?.split("\n").slice(1, 4).join(" <- ")}`);
      unfollowOwner?.();
      try {
        await agent?.dispose();
      } finally {
        await opts.data.close().catch(() => {});
        detachAgent?.();
        detachSession?.();
      }
    };
    idleExit = () => void dispose();

    // Follow the owner: a caller-fiber unload tears this agent down.
    unfollowOwner = ownerCtx.effect(() => () => {
      void dispose();
    }, `ompProvider.lifecycle(${id})`);

    return { agent, dispose };
  } catch (error) {
    // Unwind the half-published transaction. A failure between `enter` and
    // the announcements (e.g. a persistence listener rejecting the session)
    // must not leave a live-but-dead entry the API resolver would serve.
    trace(`setupAndPublish ${id} FAILED: ${String(error)}`);
    await agent?.dispose().catch(() => {});
    detachAgent?.();
    detachSession?.();
    rpc.close();
    throw error;
  } finally {
    // Release the preparation's per-id reservation on every path (mirrors
    // the reference loop's unconditional dispose): the session it seeded is
    // already published above, so a same-process re-resume of this id can
    // prepare again instead of colliding with a leaked reservation. Promotion
    // has no preparation (the shadow's projection persists across the call).
    opts.preparation?.[Symbol.dispose]();
  }
}

export default OmpProvider;
