import test from 'node:test'
import assert from 'node:assert/strict'
import { getEventListeners, once } from 'node:events'
import { mkdtemp, readdir, readFile, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { createRequire } from 'node:module'
import { nativeServer } from './native-server.mjs'
import { registerPtyExecutor, PTY_EXEC_PATH } from '../dist/exec-pty-rpc.js'
import { registerRemoteFileRpc, createRemoteFileEndpoint, REMOTE_FILE_PATH, FILE_CLEANUP_MS } from '../dist/remote-file-rpc.js'

const { WebSocket } = createRequire(import.meta.url)('ws')
const eventually = async (predicate, message, timeout = 5000) => {
  const deadline = performance.now() + timeout
  do {
    if (await predicate()) return
    await delay(10)
  } while (performance.now() < deadline)
  assert.fail(message)
}
const gone = pid => {
  try { process.kill(pid, 0); return false }
  catch (error) { if (error.code === 'ESRCH') return true; throw error }
}
const missing = async path => {
  try { await access(path); return false }
  catch (error) { if (error.code === 'ENOENT') return true; throw error }
}
const connect = async (wire, path, t) => {
  const socket = new WebSocket(wire.origin.replace('http:', 'ws:') + path, { headers: { Cookie: wire.cookie } })
  socket.on('error', () => {})
  t.after(() => socket.terminate())
  await once(socket, 'open')
  return socket
}

// Observe only the worker this test's unique import destination owns. No signals
// are sent to discovered processes; the production receiver must cancel it.
async function importWorker(path) {
  for (const candidate of await readdir('/proc')) {
    if (!/^\d+$/.test(candidate)) continue
    try {
      const argv = (await readFile(`/proc/${candidate}/cmdline`)).toString().split('\0')
      if (!argv.some(arg => arg.includes('runFileWorker'))) continue
      const encoded = argv.find(arg => arg.startsWith('{'))
      if (encoded === undefined) continue
      const request = JSON.parse(encoded)
      if (request.action !== 'import' || request.path !== path) continue
      if (!(await readdir(request.root)).includes('payload')) continue
      return { pid: Number(candidate), root: request.root }
    } catch { /* a process may exit between /proc reads */ }
  }
}

test('native owner revocation closes a live PTY and kills its real pump process', { timeout: 15000 }, async t => {
  let pumpPid
  const wire = await nativeServer((server, ctx) => registerPtyExecutor(server, {
    admissionContext: ctx,
    log(_level, event, data) { if (event === 'exec.pty.start') pumpPid = data.pid },
  }))
  t.after(() => wire.close())
  const baseline = getEventListeners(wire.peer.signal, 'abort').length
  const socket = await connect(wire, PTY_EXEC_PATH, t)
  let output = ''
  socket.on('message', data => { output += String(data) })
  socket.send("printf 'REVOCATION-READY\\n'; exec sleep 60\n")
  await eventually(() => typeof pumpPid === 'number' && output.includes('REVOCATION-READY\r\n'), 'PTY command did not start')
  assert.equal(gone(pumpPid), false, 'owned PTY pump really runs before revocation')
  assert.ok(getEventListeners(wire.peer.signal, 'abort').length > baseline)
  const closed = once(socket, 'close')
  await wire.peer.dispose()
  await Promise.race([closed, delay(2000).then(() => { throw new Error('revoked PTY socket stayed open') })])
  await eventually(() => gone(pumpPid), 'revoked PTY pump process survived')
  assert.equal(getEventListeners(wire.peer.signal, 'abort').length, baseline, 'closed transport releases its lifetime subscription')
})

test('native owner revocation cancels live binary import, closes its worker and removes receiving scratch', { timeout: 15000 }, async t => {
  const home = await mkdtemp(join(tmpdir(), 'hub-revoked-file-'))
  const wire = await nativeServer((server, ctx) => registerRemoteFileRpc(server, { admissionContext: ctx }))
  t.after(async () => { await wire.close(); await rm(home, { recursive: true, force: true }) })
  const baseline = getEventListeners(wire.peer.signal, 'abort').length
  const endpoint = createRemoteFileEndpoint(() => ({ origin: wire.origin, cookie: wire.cookie }))
  const source = new PassThrough()
  t.after(() => source.destroy())
  const target = join(home, 'never-published')
  const pending = endpoint.importTree(target, source, { mkdir: true, signal: new AbortController().signal }).then(
    () => { throw new Error('revoked import unexpectedly succeeded') }, error => error,
  )
  source.write(Buffer.alloc(100))
  let worker
  await eventually(async () => { worker = await importWorker(target); return worker !== undefined }, 'actual import worker/staging did not appear')
  assert.equal(gone(worker.pid), false)
  assert.ok(getEventListeners(wire.peer.signal, 'abort').length > baseline)
  await wire.peer.dispose()
  const error = await pending
  assert.ok(error instanceof Error, 'in-flight import rejects after credential revocation')
  assert.equal(source.destroyed, true, 'client payload ownership is unwound')
  await eventually(() => gone(worker.pid), 'revoked file worker survived', FILE_CLEANUP_MS)
  await eventually(() => missing(worker.root), 'revoked import retained receiver scratch', FILE_CLEANUP_MS)
  assert.equal(await missing(target), true, 'revocation never publishes the partial destination')
  assert.equal(getEventListeners(wire.peer.signal, 'abort').length, baseline)
})

for (const [name, path, register] of [
  ['PTY', PTY_EXEC_PATH, registerPtyExecutor],
  ['file', REMOTE_FILE_PATH, registerRemoteFileRpc],
]) {
  test(`${name}: normal socket close releases the still-live native Peer's abort listener`, { timeout: 10000 }, async t => {
    const wire = await nativeServer((server, ctx) => register(server, { admissionContext: ctx }))
    t.after(() => wire.close())
    const baseline = getEventListeners(wire.peer.signal, 'abort').length
    const socket = await connect(wire, path, t)
    assert.ok(getEventListeners(wire.peer.signal, 'abort').length > baseline)
    const closed = once(socket, 'close')
    socket.close()
    await closed
    await eventually(() => getEventListeners(wire.peer.signal, 'abort').length === baseline, 'closed socket leaked its Peer lifetime subscription')
    assert.equal(wire.peer.signal.aborted, false, 'a socket does not own the reusable credential')
  })
}
