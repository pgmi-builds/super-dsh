import type { Context } from "@deepseek-ai/cordis";

export async function raceCancellation<T>(operation: PromiseLike<T> | T, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let listener: (() => void) | undefined;
  const cancelled = new Promise<never>((_resolve, reject) => {
    listener = () => reject(signal.reason);
    signal.addEventListener("abort", listener, { once: true });
  });
  try { return await Promise.race([operation, cancelled]); }
  finally { if (listener !== undefined) signal.removeEventListener("abort", listener); }
}

export async function acquireSessionData<T extends { close(): Promise<void> }>(acquire: () => Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  const pending = acquire();
  try { return await raceCancellation(pending, signal); }
  catch (error) {
    if (signal.aborted) void pending.then((data) => data.close(), () => {}).catch(() => {});
    throw error;
  }
}

export async function withStartupOwner<T>(owner: Context, caller: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const abort = new AbortController();
  owner.fiber.assertActive();
  const unfollow = owner.effect(() => () => abort.abort(new Error("agent owner disposed during setup")), "piProvider.startup");
  const signal = caller === undefined ? abort.signal : AbortSignal.any([caller, abort.signal]);
  try { signal.throwIfAborted(); return await run(signal); }
  finally { await unfollow(); }
}
