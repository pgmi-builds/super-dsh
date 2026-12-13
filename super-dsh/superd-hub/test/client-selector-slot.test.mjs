import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { fileURLToPath } from 'node:url'

test('delivered Hub selector occupies the row trailing slot, not its glyph slot', () => {
  let client
  const styles = []
  const cleanups = []
  let styleRemoved = false
  const script = readFileSync(fileURLToPath(new URL('../lib/client/index.js', import.meta.url)), 'utf8')
  runInNewContext(script, {
    __SUPERD_UI_FUSION__: true,
    document: {
      createElement() { return { textContent: '', remove() { styleRemoved = true } } },
      head: { append(style) { styles.push(style.textContent) } },
    },
    window: { __ModuleLoader__: { load({ factory }) {
      client = factory((id) => {
        if (id === 'react' || id === 'react/jsx-runtime' || id === '@deepseek-ai/dsh-client-ui-primitives') return {}
        throw new Error(`unexpected external: ${id}`)
      })
    } } },
  })
  const registrations = []
  const scope = {
    slots: {
      inject(_slot, callback) { return callback() },
      register(def, component) { registrations.push({ slot: def.name, id: def.id, component: component.name }); return () => {} },
    },
    effect(callback) {
      const cleanup = callback()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
  }
  client.apply({ inject(names, callback) { if (names.length === 1 && names[0] === 'slots') callback(scope) } })
  assert.deepEqual(registrations.filter(row => row.id === 'hub'), [
    { slot: 'sidebar.panellist', id: 'hub', component: 'HubPanelIcon' },
    { slot: 'sidebar.panellist.trailing', id: 'hub', component: 'HubPanelSelector' },
  ])
  assert.equal(styles.length, 1)
  assert.match(styles[0], /button:has\(\[data-superd-hub-selector\]\) \{\s*padding-right: 38px !important/)
  assert.match(styles[0], /button:has\(\[data-superd-hub-selector\]\) > span:last-child \{\s*opacity: 1 !important/)
  assert.match(styles[0], /\[data-superd-hub-selector\]:focus-visible \{\s*outline: 2px solid currentColor/)
  for (const cleanup of cleanups) cleanup()
  assert.equal(styleRemoved, true, 'the scoped style is removed with its Cordis effect')
})
