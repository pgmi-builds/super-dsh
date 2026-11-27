/** Pi-specific lazy facade over the existing OMP/Pi-family JSONL transport. */
import { OmpRpcClient } from '../../agent-omp/dist/rpc-client.js';

export interface PiRpcOptions { binary: string; args: string[]; cwd: string; }

export class PiRpcClient {
  #client: OmpRpcClient | undefined;
  #start: Promise<OmpRpcClient> | undefined;
  #closed = false;
  #listeners = new Set<(event: Record<string, unknown>) => void>();
  #failures = new Set<(error: Error) => void>();
  constructor(readonly options: PiRpcOptions) {}
  get spawned(): boolean { return this.#client !== undefined && !this.#closed; }
  on(listener: (event: Record<string, unknown>) => void): () => void {
    this.#listeners.add(listener);return () => { this.#listeners.delete(listener); };
  }
  onFailure(listener: (error: Error) => void): () => void {
    this.#failures.add(listener);return () => { this.#failures.delete(listener); };
  }
  async #ensure(): Promise<OmpRpcClient> {
    if (this.#closed) throw new Error('pi RPC client closed');
    this.#start ??= OmpRpcClient.spawn(this.options.args, this.options.cwd, {
      executable: this.options.binary, prefix: [], readiness: 'command', processGroup: false,
    }).then(client => {
      if (this.#closed) { client.close(); throw new Error('pi RPC client closed'); }
      this.#client = client;
      client.on(event => { for (const listener of this.#listeners) listener(event); });
      client.onFailure(error => {
        this.#closed = true;
        for (const listener of this.#failures) listener(error);
      });
      return client;
    }).catch(error => {
      this.#closed = true;
      throw new Error(`pi: cannot start local RPC runtime (${this.options.binary}): ${String(error)}. Install Pi locally and put pi on PATH, or set PI_BINARY.`);
    });
    return this.#start;
  }
  async request(type: string, fields: Record<string, unknown> = {}): Promise<unknown> {
    const client = await this.#ensure();
    const response = await client.send({ ...fields, type });
    if (!response.success) throw new Error(`pi: ${type} failed: ${response.error ?? 'unknown error'}`);
    return response.data;
  }
  close(): void {
    if (this.#closed) return;
    this.#closed = true;this.#client?.close();
  }
}
