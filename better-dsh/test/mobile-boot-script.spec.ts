import { describe, expect, it } from 'vitest'
import { buildMobileScript } from '../src/mobile/boot-script.ts'
import { Config as MobileRowConfig, apply } from '../src/mobile/plugin.ts'

/** Evaluate the built script exactly as a page would (head inline script). */
function runScript(text: string, sandbox: Record<string, unknown>): Record<string, unknown> {
  const window = sandbox.window as Record<string, unknown>
  // eslint-disable-next-line no-new-func
  const fn = new Function('window', 'location', text)
  fn(window, sandbox.location)
  return window
}

describe('mobile leg (buildMobileScript)', () => {
  it('ships the page global and the zoomGuard section by default (2026-11-08 revival)', () => {
    const enabled = buildMobileScript({})!
    expect(enabled).toContain('maximum-scale')
    const window = runScript(enabled, { window: {}, location: { hostname: 'x' } })
    expect(window.__DASHR_MOBILE__).toEqual({ enabled: true })
  })

  it('serializes tuned thresholds into the global verbatim', () => {
    const text = buildMobileScript({ swipeDistancePx: 60, dominanceRatio: 1.5, leftEdgeBandPx: 90, rightZoneRatio: 0.3, swipeVelocityPxPerMs: 0.2 })!
    const window = runScript(text, { window: {}, location: { hostname: 'x' } })
    expect(window.__DASHR_MOBILE__).toEqual({
      enabled: true,
      swipeDistancePx: 60,
      dominanceRatio: 1.5,
      leftEdgeBandPx: 90,
      rightZoneRatio: 0.3,
      swipeVelocityPxPerMs: 0.2,
    })
  })

  it('each leg has its own escape hatch; both off (or the row off) injects nothing', () => {
    expect(buildMobileScript({ enabled: false })).toBeUndefined()
    expect(buildMobileScript({ gesture: 'off', zoomGuard: 'off' })).toBeUndefined()
    const zoomOnly = buildMobileScript({ gesture: 'off' })!
    expect(zoomOnly).toContain('var ZI=')
    expect(zoomOnly).not.toContain('__DASHR_MOBILE__')
    const gestureOnly = buildMobileScript({ zoomGuard: 'off' })!
    expect(gestureOnly).toContain('__DASHR_MOBILE__')
    expect(gestureOnly).not.toContain('var ZI=')
  })
})

describe('mobile row config', () => {
  it('dashr-mobile resolves both knobs with the defaults', () => {
    const resolve = MobileRowConfig as unknown as (v?: unknown) => Record<string, unknown>
    expect(resolve({})).toEqual({
      enabled: true,
      gesture: 'on',
      swipeDistancePx: 40,
      dominanceRatio: 1.3,
      leftEdgeBandPx: 120,
      rightZoneRatio: 0.25,
      swipeVelocityPxPerMs: 0.15,
      zoomGuard: 'meta',
    })
  })

  it('dashr-mobile rejects the reserved zoomGuard value loudly', () => {
    const resolve = MobileRowConfig as unknown as (v?: unknown) => Record<string, unknown>
    expect(() => resolve({ zoomGuard: 'font' })).toThrow()
  })
})

describe('independent mobile injection', () => {
  it('requests only webServer and never grants transport ownership', () => {
    const dependencies: string[][] = []
    const listeners: ((table: { kind: string; placement: string; text: string }[]) => void)[] = []
    const ctx = {
      inject(names: string[], mount: () => void) { dependencies.push(names); mount() },
      on(event: string, listener: typeof listeners[number]) {
        expect(event).toBe('webserver/index-inject')
        listeners.push(listener)
      },
    }
    apply(ctx as unknown as Parameters<typeof apply>[0], {})
    expect(dependencies).toEqual([['webServer']])
    const table: { kind: string; placement: string; text: string }[] = []
    for (const listener of listeners) listener(table)
    expect(table).toHaveLength(1)
    expect(table[0]).toMatchObject({ kind: 'script', placement: 'head' })
    expect(table[0]!.text).not.toMatch(/__DSH_TRANSPORT__|ownsHost/)
    const window = runScript(table[0]!.text, { window: {}, location: { hostname: 'unlisted.example' } })
    expect(window.__DASHR_MOBILE__).toEqual({ enabled: true })
    expect(window.__DSH_TRANSPORT__).toBeUndefined()
  })
})
