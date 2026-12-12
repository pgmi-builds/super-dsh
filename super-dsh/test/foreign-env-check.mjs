// Fail-closed test-only dotenv key scanner. Values are never retained or printed.
import { closeSync, constants, lstatSync, openSync, readSync } from 'node:fs'

const allowed = new Set(['DEEPSEEK_API_KEY', 'ZAI_PLAN_API_KEY'])
function check(path) {
  let stat
  try { stat = lstatSync(path) } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  if (!stat.isFile()) throw new Error('dotenv must be a regular file, not a symlink')
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  const byte = Buffer.alloc(1)
  let state = 'prefix', prefix = '', quote = ''
  try {
    while (readSync(fd, byte, 0, 1, null) === 1) {
      const c = String.fromCharCode(byte[0])
      if (state === 'quoted') {
        if (c === quote) state = 'rest'
        continue
      }
      if (state === 'rest') {
        if (c === '\n') { state = 'prefix'; prefix = '' }
        continue
      }
      if (state === 'value-start') {
        if (c === ' ' || c === '\t' || c === '\r') continue
        if (c === '"' || c === "'" || c === '`') { quote = c; state = 'quoted' }
        else if (c === '\n') { state = 'prefix'; prefix = '' }
        else state = 'rest'
        continue
      }
      if (c === '\n') {
        if (prefix.trim() && !prefix.trimStart().startsWith('#')) throw new Error('invalid dotenv declaration')
        prefix = ''
      } else if (c === '#' && prefix.trim() === '') {
        state = 'rest'; prefix = ''
      } else if (c === '=') {
        const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(prefix)
        if (!match) throw new Error('invalid dotenv declaration')
        if (!allowed.has(match[1])) throw new Error(`dotenv key not allowed: ${match[1]}`)
        state = 'value-start'; prefix = ''
      } else {
        prefix += c
        if (prefix.length > 256) throw new Error('invalid dotenv declaration')
      }
    }
    if (state === 'quoted' || (state === 'prefix' && prefix.trim() && !prefix.trimStart().startsWith('#'))) {
      throw new Error('invalid dotenv declaration')
    }
  } finally { closeSync(fd) }
}
try {
  for (const path of process.argv.slice(2)) check(path)
} catch (error) {
  console.error(`foreign test environment refused: ${error.message}`)
  process.exitCode = 1
}
