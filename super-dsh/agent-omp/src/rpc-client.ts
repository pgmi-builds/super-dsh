/**
 * OmpRpcClient — NDJSON client over `omp --mode rpc` stdio (RPC transport line).
 *
 * Ported from `git show 6d2fbe1:apps/multi-agent/agent-omp/src/rpc.ts`.
 *
 * Protocol: `ready` is a plain event; the current binary announces
 * `{type:"ready",protocolVersion:1,supportedProtocolVersions:[1,2],
 *   maxFrameBytes:1048576,maxReassembledFrameBytes:67108864}`.
 * We deliberately DO NOT call `negotiate_protocol`: v1 is plain NDJSON, which
 * is exactly what this reader implements. Negotiating 2 would switch the peer
 * to >1MiB frame chunking and require a reassembler (registered gap, spec §4).
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type {
  RpcEvent,
  RpcResponse,
  RpcExtensionUiRequest,
  OmpState,
  OmpMessage,
  OmpSessionStats,
} from "./rpc-types.js";

/** `$OMP_EXECUTABLE` wins; else PATH, else the common native-installer spots. */
export function resolveOmpExecutable(): string {
  const configured = process.env.OMP_EXECUTABLE?.trim();
  if (configured !== undefined && configured !== "") return configured;
  for (const dir of (process.env.PATH ?? "").split(":").filter(Boolean)) {
    if (existsSync(join(dir, "omp"))) return "omp";
  }
  for (const candidate of [join(homedir(), ".local/bin/omp"), "/usr/local/bin/omp"]) {
    if (existsSync(candidate)) return candidate;
  }
  return "omp";
}

/**
 * Readiness deadline: bound the `ready` handshake so a broken spawn fails
 * instead of hanging the caller forever. OMP can take a long time to emit
 * `ready` while it performs MCP server connection and model discovery — a
 * localhost model provider that drops (rather than rejects) the connection can
 * hang until its own timeout, and a cold `npx` MCP server can take tens of
 * seconds to spawn. The default is therefore generous; `0` disables the
 * deadline. Override with `OMP_READY_TIMEOUT_MS`.
 */
const READY_TIMEOUT_MS = parseTimeout(process.env.OMP_READY_TIMEOUT_MS, 120_000);

/**
 * Per-command response deadline: bound every blocking request so an
 * unresponsive OMP (e.g. a hung `get_messages` during resume) fails within a
 * fixed window instead of stalling the caller indefinitely. `0` disables the
 * deadline. Override with `OMP_COMMAND_TIMEOUT_MS`.
 */
const COMMAND_TIMEOUT_MS = parseTimeout(process.env.OMP_COMMAND_TIMEOUT_MS, 30_000);

/** Parse a non-negative millisecond timeout; empty/missing → `fallback`, invalid → `fallback`. */
function parseTimeout(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/**
 * Grace period between SIGTERM and the SIGKILL escalation that guarantees a
 * stubborn `omp` (and its tool subprocesses) never survives teardown.
 */
const KILL_GRACE_MS = 2_000;

/** One in-flight command awaiting its `response` record. */
type PendingCommand = {
  resolve: (r: RpcResponse) => void;
  reject: (e: Error) => void;
  /** Cancel the command's response deadline timer. */
  clear: () => void;
};

/** Pi shares this protocol but acknowledges readiness via a command, not an OMP ready event. */
export interface RpcLaunchOptions {
  executable?: string;
  prefix?: string[];
  readiness?: 'event' | 'command';
  processGroup?: boolean;
}

export class OmpRpcClient {
  readonly #proc: ChildProcessWithoutNullStreams;
  readonly #listeners = new Set<(event: RpcEvent) => void>();
  readonly #titleListeners = new Set<(title: string) => void>();
  readonly #failureListeners = new Set<(error: Error) => void>();
  readonly #pending = new Map<string, PendingCommand>();
  readonly #ready: Promise<void>;
  #readyResolve!: () => void;
  #readyReject!: (error: Error) => void;
  #nextId = 0;
  #buffer = "";
  #closed = false;
  #killed = false;
  #killTimer: NodeJS.Timeout | null = null;
  #failure: Error | null = null;

  /** Spawn `omp --mode rpc` and resolve once the `ready` handshake arrives. */
  static async spawn(args: string[] = [], cwd?: string, options: RpcLaunchOptions = {}): Promise<OmpRpcClient> {
    const client = new OmpRpcClient(args, cwd, options);
    if (options.readiness === 'command') {
      // Observe readiness rejection even if launch fails before send resolves.
      void client.#ready.catch(() => {});
      try {
        const response = await client.send({ type: 'get_state' });
        if (!response.success) throw new Error(`RPC readiness failed: ${response.error ?? 'get_state rejected'}`);
        client.#readyResolve();
      } catch (error) {
        client.close();
        throw error;
      }
    }
    await client.#ready;
    return client;
  }

  private constructor(args: string[], cwd?: string, private readonly launch: RpcLaunchOptions = {}) {
    this.#proc = spawn(launch.executable ?? resolveOmpExecutable(), [...(launch.prefix ?? ["--mode", "rpc"]), ...args], {
      stdio: ["pipe", "pipe", "pipe"],
      // Own process group so teardown can signal omp AND its tool subprocesses.
      detached: launch.processGroup !== false,
      ...(cwd === undefined ? {} : { cwd }),
    });

    this.#ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#fail(new Error("omp --mode rpc: timed out waiting for the `ready` event"));
      }, READY_TIMEOUT_MS);
      this.#readyResolve = () => {
        clearTimeout(timer);
        resolve();
      };
      this.#readyReject = (error: Error) => {
        clearTimeout(timer);
        reject(error);
      };
    });

    this.#proc.stdout.setEncoding("utf8");
    this.#proc.stdout.on("data", (chunk: string) => this.#onData(chunk));
    this.#proc.stderr.setEncoding("utf8");
    this.#proc.stderr.on("data", (chunk: string) => {
      // OMP writes diagnostics to stderr; surface them for debugging.
      process.stderr.write(chunk);
    });
    this.#proc.on("error", (error) => this.#fail(error));
    this.#proc.on("exit", (code) => {
      if (this.#killTimer !== null) {
        clearTimeout(this.#killTimer);
        this.#killTimer = null;
      }
      if (!this.#closed) this.#fail(new Error(`omp --mode rpc exited unexpectedly (code ${code})`));
    });
  }

  /** Register an event listener; returns the unsubscriber. */
  on(listener: (event: RpcEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Register a failure listener invoked when the child exits or errors. Returns the unsubscriber. */
  onFailure(listener: (error: Error) => void): () => void {
    this.#failureListeners.add(listener);
    return () => {
      this.#failureListeners.delete(listener);
    };
  }

  /**
   * Write one fire-and-forget command that must NOT carry a correlation id.
   * `extension_ui_response` keys its `id` to the originating UI request, so the
   * correlation-adding `send()` would clobber it.
   */
  sendRaw(command: Record<string, unknown>): void {
    if (this.#failure !== null || this.#closed) return;
    try {
      this.#proc.stdin.write(JSON.stringify(command) + "\n");
    } catch (error) {
      process.stderr.write(`omp rpc write error: ${String(error)}\n`);
    }
  }
  /**
   * Send one command and resolve with its `response`. Fire-and-forget callers
   * may ignore the promise. A per-command deadline (see COMMAND_TIMEOUT_MS)
   * rejects the request if OMP never answers, so blocking callers
   * (`getMessages`) can't stall indefinitely; pass `timeoutMs` to override,
   * or `0` to disable the deadline.
   */
  send(command: Record<string, unknown>, timeoutMs: number = COMMAND_TIMEOUT_MS): Promise<RpcResponse> {
    if (this.#failure !== null) return Promise.reject(this.#failure);
    if (this.#closed) return Promise.reject(new Error("omp rpc client is closed"));
    const id = `omp-${++this.#nextId}`;
    return new Promise<RpcResponse>((resolve, reject) => {
      const pending: PendingCommand = {
        resolve,
        reject,
        clear: () => {},
      };
      if (timeoutMs > 0) {
        const timer = setTimeout(() => {
          if (this.#pending.delete(id)) {
            reject(new Error(`omp rpc command timed out after ${timeoutMs}ms`));
          }
        }, timeoutMs);
        pending.clear = () => clearTimeout(timer);
      }
      this.#pending.set(id, pending);
      try {
        this.#proc.stdin.write(JSON.stringify({ ...command, id }) + "\n");
      } catch (error) {
        this.#pending.delete(id);
        pending.clear();
        reject(error);
      }
    });
  }

  /** Query `get_state`; returns the state payload. */
  async getState(): Promise<OmpState> {
    const response = await this.send({ type: "get_state" });
    if (!response.success) throw new Error(`omp get_state failed: ${String(response.error ?? "unknown error")}`);
    return (response.data ?? { isStreaming: false }) as OmpState;
  }

  /** Query `get_messages`; returns the full conversation. */
  async getMessages(): Promise<OmpMessage[]> {
    const response = await this.send({ type: "get_messages" });
    if (!response.success) throw new Error(`omp get_messages failed: ${String(response.error ?? "unknown error")}`);
    const data = response.data as { messages?: OmpMessage[] } | undefined;
    return data?.messages ?? [];
  }
  /** Query `get_session_stats`; live token/context/cost accounting (live sessions only). */
  async getSessionStats(): Promise<OmpSessionStats> {
    const response = await this.send({ type: "get_session_stats" });
    if (!response.success) throw new Error(`omp get_session_stats failed: ${String(response.error ?? "unknown error")}`);
    return (response.data ?? {}) as OmpSessionStats;
  }
  /** Query `get_subagents`; live subagent registry (fail-soft: [] when unavailable). */
  async getSubagents(): Promise<unknown[]> {
    try {
      const response = await this.send({ type: "get_subagents" });
      if (!response.success) return [];
      const data = response.data as { subagents?: unknown[] } | undefined;
      return data?.subagents ?? [];
    } catch {
      return [];
    }
  }

  /**
   * Start a turn with a user prompt. On an idle session `prompt` wakes the
   * agent and starts a fresh turn. Never send this while OMP is streaming:
   * without `streamingBehavior` OMP rejects it, and `prompt` with
   * `streamingBehavior: "followUp"` queues with `resumeIfIdle: false` (delivered
   * as a user message on idle, never auto-generating a turn).
   */
  prompt(message: string): Promise<RpcResponse> {
    return this.send({ type: "prompt", message });
  }

  /**
   * Queue a follow-up on a busy session. OMP delivers it as the next turn's
   * user message once the current turn ends AND auto-generates that turn —
   * the dedicated `follow_up` command's connection layer hardcodes
   * `resumeIfIdle: true` (unlike `prompt` + streamingBehavior). Verified
   * empirically: docs/probe-omp-followup.mjs.
   */
  followUp(message: string): Promise<RpcResponse> {
    return this.send({ type: "follow_up", message });
  }

  /** Steer an in-flight turn with a user message. */
  steer(message: string): Promise<RpcResponse> {
    return this.send({ type: "steer", message });
  }

  /** Select the active model by provider + model id (e.g. `deepseek`/`deepseek-v4-pro`). */
  setModel(provider: string, modelId: string): Promise<RpcResponse> {
    return this.send({ type: "set_model", provider, modelId });
  }

  /** Abort the current streaming run. */
  abort(): Promise<RpcResponse> {
    return this.send({ type: "abort" });
  }

  /** Discard the current conversation and start a fresh OMP session. */
  newSession(): Promise<RpcResponse> {
    return this.send({ type: "new_session" });
  }

  /** Title frames (OMP `session_info_update.title`, plus `setTitle` when the
   *  child runs with `PI_RPC_EMIT_TITLE=1`). Returns the unsubscriber. */
  onTitle(listener: (title: string) => void): () => void {
    this.#titleListeners.add(listener);
    return () => { this.#titleListeners.delete(listener); };
  }

  /** System prompt as OMP renders it (v18 `get_state.systemPrompt`). */
  async getSystemPrompt(): Promise<string | undefined> {
    try {
      const state = await this.getState();
      const prompt: unknown = (state as { systemPrompt?: unknown }).systemPrompt;
      if (typeof prompt === "string") return prompt;
      if (Array.isArray(prompt) && prompt.every(part => typeof part === "string")) return prompt.join("\n\n");
      return undefined;
    } catch {
      return undefined;
    }
  }

  /** Context-usage snapshot for pre/post compact metering (fail-soft). */
  async contextUsage(): Promise<{ tokens?: number; percent?: number } | undefined> {
    try {
      const state = await this.getState();
      return (state as { contextUsage?: { tokens?: number; percent?: number } }).contextUsage;
    } catch {
      return undefined;
    }
  }

  /** Compact the live conversation (RPC `compact` command). */
  compact(customInstructions?: string): Promise<RpcResponse> {
    return this.send(
      customInstructions === undefined
        ? { type: "compact" }
        : { type: "compact", customInstructions },
    );
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    if (process.env.OMP_TRACE === "1") {
      process.stderr.write(`[omp-rpc ${Date.now() % 1_000_000}] close() stack=${new Error().stack?.split("\n").slice(1, 6).join(" <- ")}\n`);
    }
    this.#kill();
    this.#fail(new Error("omp rpc client closed"));
  }

  /** SIGTERM the process group, escalating to SIGKILL if it lingers. */
  #kill(): void {
    if (this.#killed) return;
    this.#killed = true;
    const pid = this.#proc.pid;
    if (pid === undefined) return;
    if (this.launch.processGroup === false) {
      // Pi's adapter owns this child only; do not signal an inherited group.
      if (this.#proc.exitCode !== null || this.#proc.signalCode !== null) return;
      this.#proc.stdin.end();
      this.#proc.kill('SIGTERM');
      this.#killTimer = setTimeout(() => {
        this.#killTimer = null;
        if (this.#proc.exitCode === null && this.#proc.signalCode === null) this.#proc.kill('SIGKILL');
      }, KILL_GRACE_MS);
      this.#killTimer.unref();
      return;
    }
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      return; // group already gone
    }
    this.#killTimer = setTimeout(() => {
      this.#killTimer = null;
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        // already dead
      }
    }, KILL_GRACE_MS);
  }

  #onData(chunk: string): void {
    this.#buffer += chunk;
    let index: number;
    while ((index = this.#buffer.indexOf("\n")) >= 0) {
      let line = this.#buffer.slice(0, index);
      this.#buffer = this.#buffer.slice(index + 1);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (line.trim() === "") continue;
      this.#onLine(line);
    }
    }

  #onLine(line: string): void {
    let record: RpcEvent;
    try {
      record = JSON.parse(line) as RpcEvent;
    } catch {
      return; // ignore malformed lines
    }
    if (record.type === "ready") {
      this.#readyResolve();
      return;
    }
    if (record.type === "session_info_update" && typeof record.title === "string" && record.title !== "") {
      for (const listener of [...this.#titleListeners]) {
        try { listener(record.title); } catch { /* contained */ }
      }
    }
    if (record.type === "setTitle" && typeof record.title === "string" && record.title !== "") {
      for (const listener of [...this.#titleListeners]) {
        try { listener(record.title); } catch { /* contained */ }
      }
    }
    if (record.type === "response") {
      const response = record as unknown as RpcResponse;
      if (response.id !== undefined) {
        const pending = this.#pending.get(response.id);
        if (pending !== undefined) {
          this.#pending.delete(response.id);
          pending.clear();
          pending.resolve(response);
        }
      }
      return;
    }
    for (const listener of [...this.#listeners]) {
      try {
        listener(record);
      } catch (error) {
        // Listener failures are contained — one bad observer must not break the stream.
        process.stderr.write(`omp rpc listener error: ${String(error)}\n`);
      }
    }
  }

  #fail(error: Error): void {
    if (this.#failure !== null) return;
    this.#failure = error;
    // Reject an in-flight handshake immediately (fix: not just via the 30s timeout).
    this.#readyReject(error);
    for (const pending of this.#pending.values()) {
      pending.clear();
      pending.reject(error);
    }
    this.#pending.clear();
    // Any failure path (ready-timeout, pre-ready exit, spawn error) must also
    // terminate the child so no orphan keeps the session file held.
    this.#kill();
    for (const listener of [...this.#failureListeners]) {
      try {
        listener(error);
      } catch (listenerError) {
        process.stderr.write(`omp rpc failure listener error: ${String(listenerError)}\n`);
      }
    }
  }
}
