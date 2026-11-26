import test from 'node:test'
import assert from 'node:assert/strict'
import { pairingTokenUrl } from '../dist/pairing-auth.js'
import { mintCookie } from '../dist/mesh-link.js'

const context = entries => ({ get: () => 'server', emit(subject, event, origin, target) {
  assert.equal(event, 'webserver/entry-url')
  assert.equal(origin, 'https://peer')
  target.push(...entries.map(url => ({ label: 'provider', url, open: true })))
} })

test('machine pairing collects native launch-token entry without accessing secrets', () => {
  assert.equal(pairingTokenUrl(context(['https://peer/?token=T']), 'https://peer'), 'https://peer/?token=T')
})

test('browser pairing URLs, invalid authorities and ambiguous providers are not machine credentials', () => {
  for (const entries of [[], ['https://peer/pair?phrase=words'], ['https://other/?token=T'],
    ['https://peer/?token='], ['https://peer/?token=T&token=U'], ['https://peer/?token=T&next=/'],
    ['https://peer/?token=T', 'https://peer/?token=U']]) {
    assert.equal(pairingTokenUrl(context(entries), 'https://peer'), undefined)
  }
})

test('machine cookie mint uses native root token exchange only', async () => {
  const calls = []
  const cookie = await mintCookie('http://peer', 'T', async url => {
    calls.push(url)
    return new Response(null, {status:303, headers:{'set-cookie':'dsh-auth-x=ok; Path=/'}})
  })
  assert.equal(cookie, 'dsh-auth-x=ok')
  assert.deepEqual(calls, ['http://peer/?token=T'])
})

test('missing native cookie fails without probing a removed password-auth route', async () => {
  const calls = []
  await assert.rejects(mintCookie('http://peer', 'T', async url => {
    calls.push(url)
    return new Response('no exchange')
  }), /no dsh-auth/)
  assert.deepEqual(calls, ['http://peer/?token=T'])
})
