import assert from 'node:assert/strict'
import test from 'node:test'
import { nativeWebArgs } from '../super-dsh/test/native-web-args.mjs'

const hosts = args => args.flatMap((value, index) => value === '--trusted-host' ? [args[index + 1]] : [])

test('test deployment declares only its canonical domain and exact LAN entrance', () => {
  const args = nativeWebArgs({ port: 4999, lanIp: '192.0.2.40', publicUrl: 'https://test.pc.internal.test' })
  assert.deepEqual(hosts(args), ['192.0.2.40:4999', 'test.pc.internal.test'])
  assert.deepEqual(args.slice(-4), ['--host', '127.0.0.1', '--public-url', 'https://test.pc.internal.test'])
})

test('standalone and target deployments use their own explicitly configured domains', () => {
  for (const port of [4998, 5099]) {
    const args = nativeWebArgs({ port, publicUrl: 'https://staging.dev3.internal.test:9443', extraAuthorities: ['192.0.2.41:5099'] })
    assert.deepEqual(hosts(args), ['staging.dev3.internal.test:9443', '192.0.2.41:5099'])
    assert.ok(!hosts(args).includes('test.pc.internal.test'))
  }
})

test('other ports do not implicitly trust the main test domain', () => {
  const args = nativeWebArgs({ port: 4997, lanIp: '192.0.2.40' })
  assert.deepEqual(hosts(args), ['192.0.2.40:4997'])
  assert.ok(!args.includes('--public-url'))
})

test('main test default is precise; a configured WAN hostname also sets the matching public URL', () => {
  assert.deepEqual(hosts(nativeWebArgs({ port: 4999 })), ['test.pc.internal.test'])
  const args = nativeWebArgs({ port: 4999, wanHost: 'other.internal.test' })
  assert.deepEqual(hosts(args), ['other.internal.test'])
  assert.equal(args.at(-1), 'https://other.internal.test')
})

test('rejects conflicting public and WAN authorities rather than trusting both', () => {
  assert.throws(() => nativeWebArgs({ port: 4999, wanHost: 'one.internal.test', publicUrl: 'https://two.internal.test' }), /disagree/)
})

test('refuses wildcard grants, credentials, URL parts and non-loopback listeners', () => {
  for (const authority of ['*', '*.internal.test', 'https://host.test', 'user@host.test', 'host.test/path', 'host.test?x=1', 'host.test#x', 'host.test other.test']) {
    assert.throws(() => nativeWebArgs({ port: 4999, extraAuthorities: [authority] }), /precise/)
  }
  for (const publicUrl of ['ftp://host.test', 'https://user:secret@host.test', 'https://host.test/path', 'https://host.test/?token=secret']) {
    assert.throws(() => nativeWebArgs({ port: 4999, publicUrl }), /public URL/)
  }
  assert.throws(() => nativeWebArgs({ port: 4999, bind: '0.0.0.0' }), /loopback/)
})

test('deduplicates explicit authorities without adding discovery or suffix matching', () => {
  const args = nativeWebArgs({ port: 4999, publicUrl: 'https://test.pc.internal.test', extraAuthorities: ['test.pc.internal.test', 'only.internal.test:8443'] })
  assert.deepEqual(hosts(args), ['test.pc.internal.test', 'only.internal.test:8443'])
})
