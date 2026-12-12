import type { SessionData } from "@deepseek-ai/dsh-session-data";

/** Race acquisition against cancellation and close any late-acquired data. */
export async function acquireSessionData(
  acquire: () => Promise<SessionData>,
  signal: AbortSignal,
): Promise<SessionData> {
  signal.throwIfAborted();
  const pending = acquire();
  try {
    return await raceCancellation(pending, signal);
  } catch (error) {
    if (signal.aborted) void pending.then((data) => data.close(), () => {}).catch(() => {});
    throw error;
  }
}

/** Reject an in-flight operation as soon as its owner or caller cancels it. */
export async function raceCancellation<T>(operation: PromiseLike<T> | T, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  let listener: (() => void) | undefined;
  const cancelled = new Promise<never>((_resolve, reject) => {
    listener = () => reject(signal.reason);
    signal.addEventListener("abort", listener, { once: true });
  });
  try {
    return await Promise.race([operation, cancelled]);
  } finally {
    if (listener !== undefined) signal.removeEventListener("abort", listener);
  }
}
