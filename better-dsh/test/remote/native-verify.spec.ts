import { expect, it } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RemoteDriver } from '../../src/remote/driver.ts'
import { localFileEndpoint } from '../../src/remote/archive.ts'

it('accepts false or omission on native copy but rejects true before executing', async () => {
  const commands: string[][] = []
  const driver = new RemoteDriver({ nativeArgvFor: argv => { commands.push(argv); return ['/bin/true'] } })
  const request = { src: '/tmp/source', dst: 'docker:fixture:/tmp/destination', mkdir: false }
  const signal = new AbortController().signal
  try {
    await expect(driver.copy({ ...request, verify: true }, signal)).rejects.toThrow(/verify.*Hub\/local/)
    expect(commands).toHaveLength(0)
    for (const verify of [false, undefined]) {
      const receipt = await driver.copy({ ...request, verify }, signal)
      expect(receipt).toMatchObject({ ok: true, route: 'docker-cp', verification: 'native-exit-only', exits: [0] })
    }
    expect(commands).toHaveLength(2)
  } finally {
    await driver.dispose()
  }
})

it('preserves Hub staged verification defaults and explicit options', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'hub-verify-'))
  const hub = { protocol: 1, fileEndpoint: () => localFileEndpoint(), releaseOwner: async () => {} }
  const driver = new RemoteDriver({ getHub: () => hub as never })
  try {
    const src = join(directory, 'source')
    await writeFile(src, 'payload')
    for (const [index, verify] of [undefined, true, false].entries()) {
      const dst = join(directory, `destination-${index}`)
      const receipt = await driver.copy({ src: `hub:peer:${src}`, dst, verify }, new AbortController().signal)
      expect(receipt).toMatchObject({ ok: true, route: 'hub-staged', verification: verify === false ? 'not-applicable' : 'sha256' })
      expect(await readFile(dst, 'utf8')).toBe('payload')
    }
  } finally {
    await driver.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})
