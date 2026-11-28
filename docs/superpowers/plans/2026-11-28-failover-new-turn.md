# Failed-turn provider recovery implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task in the current checkout. The user authorized planning and continued implementation; do not stop at an execution-choice menu.

**Goal:** Make configured provider failover recover through a new native turn.

**Architecture:** Replace the deprecated request-rewrite waterfall with a
fiber-owned recovery coordinator. Capture terminal model failures, wait for a
durable failed turn and idle, then validate/select a fallback under maintenance,
inject a truthful notice and enqueue an empty automatic retry. Keep chain state
bounded and preserve manual intent and cancellation.

**Tech Stack:** TypeScript, Cordis, native AgentLoop/Session/inbox, Vitest.

**Spec:** `docs/specs/failover-new-turn/spec.md`.

## Global constraints

- Upstream source remains unchanged; public Agent APIs only.
- Two volatile fallback settings remain the configuration surface.
- No production home/listener changes, no npm publication.
- Tests use 4999 and retained credentials; no remote Hub rig.
- Package pair versions stay synchronized. Local candidates are 0.3.6-d.local.N;
  they do not consume registry letters.
- Preserve the original untracked same-step diagnostic and unrelated reports.

## Files and responsibilities

- `better-dsh/src/failover/index.ts`: settings schema and plugin composition.
- `better-dsh/src/failover/config.ts`: route and normalized failure policy.
- `better-dsh/src/failover/recovery.ts`: event/lifetime coordination and chain state.
- `better-dsh/src/failover/context.ts`: owned source types, notice and empty wake.
- `better-dsh/test/failover.spec.ts`: maintained real-loop behavior regressions.
- `better-dsh/test/helpers/failover-harness.ts`: real native services; scripted I/O.
- `docs/test-reports/2026-11-28-failover-new-turn.md`: installed acceptance evidence.

## Task 1: Establish the new native-turn regression

**Consumes:** `installFailover(ctx, config): void` and the real native services.
**Produces:** a failing test for the approved behavior, without private state mocks.

- [x] Replace waterfall-only tests with a real-loop harness. Keep only provider
  I/O scripted using the official MockAdapter.
- [x] Add AUTH primary -> successful fallback assertions:

```ts
expect(turnEndReasons).toEqual(['error', 'completed'])
expect(humanMessages).toHaveLength(1)
expect(emptyAutomaticTriggers).toHaveLength(1)
expect(fallbackRequest.provider).toBe('fallback')
expect(fallbackRequest.tools.map(tool => tool.name)).toEqual(['fallback_only'])
```

- [x] Run `node_modules/.bin/vitest run test/failover.spec.ts` from better-dsh;
  capture RED from the existing request-rewrite implementation.

## Task 2: Implement bounded recovery and semantic context

**Consumes:** public request-error, agent/error/status/inbox, Session events,
`runMaintenance`, `model.select`, `inject`, `followup` and `llm.resolveCallConfig`.
**Produces:** `installRecovery(ctx, readConfig): void` and owned context builders.

- [x] Add normalized permanent/transient failure policy including ACCOUNT_QUOTA.
- [x] Remove the old agent/request rewrite. A prepended permanent-error handler
  allows the native turn to fail; terminal agent/error arms recovery.
- [x] On idle, confirm the ending/selection/input still match the plan. In a
  maintenance task validate the next candidate, select it, inject a notice, then
  follow up with an empty retry carrying bounded logical-chain metadata.
- [x] Route selection uses only provider/model for fallback so A's reasoning
  effort is not inherited. Native preparation resolves B's defaults.
- [x] Implement cancellation/manual-choice/lifetime guards, per-Agent serialized
  maintenance, recovery-id deduplication and primary restoration.
- [x] Extend RED/GREEN tests for A->B->C, duplicate/self routes, exhausted/invalid
  fallbacks, restored primary, user selection, queued human work, user cancel,
  native retry exhaustion and pending-maintenance disposal.
- [x] Run focused tests and actual type/build checks, correcting causes rather
  than weakening behavioral expectations.

## Task 3: Review and installed Kimi -> GLM acceptance

**Consumes:** built independent Better/Super tarballs and existing 4999 launcher.
**Produces:** browser/model evidence and a report, with the test line left running.

- [x] Request an independent review of implementation, tests and spec; fix material
  findings before accepting the package.
- [x] Find the existing Kimi credential without printing it, configure the private
  test provider through native settings and select its actual model id. Set the
  fallback to `zai-plan/glm-5.3` through native failover settings.
- [x] Build a synchronized local candidate with canonical `node super-dsh/scripts/pack.mjs`;
  install both independently through native dsh plugin add and restart via 4999 launcher.
- [x] Submit a real task in the browser. Verify Kimi's actual failure, failed turn,
  visible recovery notice, empty wake, GLM answer and correct provider attribution.
- [x] Verify a real read-only model tool call and cold resume. Preserve the signing
  seed and existing browser cookie. Restore the acceptance session's primary choice.
- [x] Run focused/full relevant regressions, whitespace and leak checks. Report the
  exact observed Kimi response, artifacts, tests and remaining limits. Keep 4999 up.

## Integration checkpoint

Do not publish or create a release commit as a side effect of implementation.
The original same-step diagnostic remains an unmodified local characterization of
the old requirement; new maintained tests assert the approved failed-turn behavior.

## Execution result

Completed on 2026-11-28. Installed local candidate `0.3.6-d.local.1` passed real
Kimi quota -> GLM 5.3 tool execution and cold-resume acceptance. Focused regressions
22 passed; Better aggregate coverage 999 passed / 9 skipped after correcting the
Chrome path for the one browser-device file; root contracts 49 passed. Host/client
type checks, package build, review and leak checks passed. See the
[acceptance report](../../test-reports/2026-11-28-failover-new-turn.md). The checkout
and 4999 line are retained for user review; no release integration was performed.
