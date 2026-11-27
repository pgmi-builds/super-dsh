import { PiRpcClient } from './rpc-client.js';
import type { PiSessionConfig, PiSessionLike } from './pi-client.js';

export function piBinary(): string { return process.env.PI_BINARY?.trim() || 'pi'; }

/** An ephemeral catalog query never creates or adopts a native transcript. */
export async function localPiModels(): Promise<unknown[]> {
  const rpc = new PiRpcClient({ binary: piBinary(), args: ['--mode', 'rpc', '--no-session', '--no-extensions', '--no-mcp', '--offline'], cwd: process.cwd() });
  try {
    const data = await rpc.request('get_available_models') as { models?: unknown } | undefined;
    if (!Array.isArray(data?.models)) throw new Error('pi: get_available_models returned no model array');
    return data.models;
  } finally { rpc.close(); }
}

/** Adapts official CLI commands to the existing Pi session producer seam. */
export class PiRpcSession implements PiSessionLike {
  sessionFile: string | undefined;
  sessionId = '';
  isStreaming = false;
  readonly #listeners = new Set<(event: unknown) => void>();
  readonly #rpc: PiRpcClient;
  #thinking: Promise<unknown> = Promise.resolve();

  private constructor(rpc: PiRpcClient) {
    this.#rpc = rpc;
    rpc.on(event => {
      if (event.type === 'agent_start') this.isStreaming = true;
      // Pi 1.4's low-level agent_end can be followed by automatic recovery.
      // Its documented agent_settled event is the terminal run boundary.
      if (event.type === 'agent_end') return;
      if (event.type === 'agent_settled') {
        this.isStreaming = false;
        for (const listener of this.#listeners) listener({ type: 'agent_end' });
        return;
      }
      for (const listener of this.#listeners) listener(event);
    });
  }

  static async create(config: PiSessionConfig): Promise<PiRpcSession> {
    const args = ['--mode', 'rpc'];
    if (config.mode.kind === 'resume') args.push('--session', config.mode.sessionFile);
    const tools = config.resolveTools === undefined ? config.mode.tools : config.resolveTools();
    if (tools !== undefined) {
      if (tools.length === 0) args.push('--no-tools');
      else args.push('--tools', tools.join(','));
    }
    const extension = await config.hub?.extensionPath();
    if (extension !== undefined) args.push('--extension', extension);
    const rpc = new PiRpcClient({ binary: piBinary(), args, cwd: config.cwd });
    const session = new PiRpcSession(rpc);
    try {
      const state = await rpc.request('get_state') as { sessionFile?: string; sessionId?: string; isStreaming?: boolean };
      session.sessionFile = state.sessionFile;session.sessionId = state.sessionId ?? '';
      session.isStreaming = state.isStreaming === true;
      return session;
    } catch (error) { rpc.close(); throw error; }
  }

  subscribe(listener: (event: unknown) => void): () => void {
    this.#listeners.add(listener);return () => { this.#listeners.delete(listener); };
  }
  onFailure(listener: (error: Error) => void): () => void { return this.#rpc.onFailure(listener); }
  async prompt(text: string): Promise<void> {
    await this.#thinking;
    const response = await this.#rpc.request('prompt', { message: text }) as { disposition?: string } | undefined;
    if (response?.disposition === 'handled' && !this.isStreaming) {
      // An extension may consume this input without starting a run. Check
      // state too: handlers are allowed to start independent asynchronous work.
      const state = await this.#rpc.request('get_state') as { isStreaming?: boolean };
      if (state.isStreaming !== true) for (const listener of this.#listeners) listener({ type: 'agent_end' });
    }
  }
  async steer(text: string): Promise<void> { await this.#rpc.request('steer', { message: text }); }
  async followUp(text: string): Promise<void> { await this.#rpc.request('follow_up', { message: text }); }
  async setModel(model: unknown): Promise<void> {
    const route = model as { provider: string; id: string };
    await this.#rpc.request('set_model', { provider: route.provider, modelId: route.id });
  }
  setThinkingLevel(level: string): void { this.#thinking = this.#rpc.request('set_thinking_level', { level }); void this.#thinking.catch(() => {}); }
  async compact(customInstructions?: string): Promise<unknown> { return this.#rpc.request('compact', { customInstructions }); }
  async abort(): Promise<void> { await this.#rpc.request('abort'); }
  dispose(): void { this.#rpc.close(); }
}
