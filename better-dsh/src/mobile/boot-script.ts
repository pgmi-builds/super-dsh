/** Mobile-only boot configuration and script generation. */
import { buildZoomGuardSection } from './zoom-guard.ts'

/** Mobile page-config knobs (the `dashr-mobile` row's config shape).
 *
 * 2026-11-08 revival: the gesture knobs are back. Upstream rc.1's native
 * mobile adaptation is UI-only (no touch gestures), so the field-tested
 * swipe feature rides again — this row config resolves here and ships to
 * the client half through the `window.__DASHR_MOBILE__` page global. The
 * zero-rail CSS leg stays retired (rc.1's own drawer owns layout). */
export interface MobileConfig {
  enabled?: boolean
  /** The swipe-gesture leg's escape hatch: `'off'` plants no page global. */
  gesture?: 'on' | 'off'
  swipeDistancePx?: number
  dominanceRatio?: number
  leftEdgeBandPx?: number
  rightZoneRatio?: number
  swipeVelocityPxPerMs?: number
  /**
   * iOS focus auto-zoom suppression mode (change
   * `2026-09-03-ios-focus-zoom-suppression`): `'meta'` (default) rewrites
   * the viewport meta on iOS-class narrow viewports; `'off'` is the escape
   * hatch. `'font'` (16px floor, solution A) is a RESERVED value slot,
   * deliberately not in the schema enum — unimplemented values fail loud
   * at config load rather than no-op silently.
   */
  zoomGuard?: 'meta' | 'off'
}

function frame(body: string[]): string {
  return ['(function(){try{', ...body, '}catch(e){}})();'].join('')
}

/**
 * Build the mobile-leg script. Pure: same config in, same script out — the
 * unit tests pin the shape (page global + zoomGuard section by default,
 * per-leg escape hatches, injects nothing when both are off).
 *
 * @param mobile - the resolved mobile config.
 * @returns the script text, or `undefined` when the row is explicitly
 *   disabled or BOTH legs are off (inject nothing).
 */
export function buildMobileScript(mobile: MobileConfig | undefined): string | undefined {
  // Ship default ON (design D1): absent config or absent flag both mean
  // enabled; only an explicit `enabled: false` opts the page out.
  const mobileEnabled = mobile?.enabled !== false
  if (!mobileEnabled) return undefined
  // Two independent legs (2026-11-08 revival): the gesture config global
  // for the client half, and the self-contained zoomGuard section. Each leg
  // rides unless it is explicitly turned off — the same default-on posture
  // as the row itself; both off injects nothing at all.
  const gestureOn = mobile?.gesture !== 'off'
  const zoomOn = mobile?.zoomGuard !== 'off'
  if (!gestureOn && !zoomOn) return undefined
  const body: string[] = []
  if (gestureOn) {
    const payload = {
      enabled: true,
      ...(mobile?.swipeDistancePx !== undefined ? { swipeDistancePx: mobile.swipeDistancePx } : {}),
      ...(mobile?.dominanceRatio !== undefined ? { dominanceRatio: mobile.dominanceRatio } : {}),
      ...(mobile?.leftEdgeBandPx !== undefined ? { leftEdgeBandPx: mobile.leftEdgeBandPx } : {}),
      ...(mobile?.rightZoneRatio !== undefined ? { rightZoneRatio: mobile.rightZoneRatio } : {}),
      ...(mobile?.swipeVelocityPxPerMs !== undefined ? { swipeVelocityPxPerMs: mobile.swipeVelocityPxPerMs } : {}),
    }
    body.push(`window.__DASHR_MOBILE__=${JSON.stringify(payload)};`)
  }
  if (zoomOn) body.push(buildZoomGuardSection())
  return frame(body)
}
