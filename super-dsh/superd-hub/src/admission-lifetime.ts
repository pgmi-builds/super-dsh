import type { Socket } from 'node:net'

/** Bind a private upgrade's transport to the admitted credential lifetime.
 * Native authentication does not own third-party route sockets. Closing the
 * transport drives each lane's existing process/worker cancellation path.
 * @returns false if revocation or socket closure already won the handoff.
 */
export function bindAdmissionLifetime(socket: Pick<Socket, 'destroy' | 'destroyed' | 'once' | 'removeListener'>, signal: AbortSignal): boolean {
  const revoke = (): void => { socket.destroy() }
  const cleanup = (): void => {
    signal.removeEventListener('abort', revoke)
    socket.removeListener('close', cleanup)
  }
  if (socket.destroyed || signal.aborted) {
    revoke()
    return false
  }
  socket.once('close', cleanup)
  signal.addEventListener('abort', revoke, { once: true })
  // Cover revocation between admission and listener installation.
  if (signal.aborted || socket.destroyed) {
    cleanup()
    revoke()
    return false
  }
  return true
}
