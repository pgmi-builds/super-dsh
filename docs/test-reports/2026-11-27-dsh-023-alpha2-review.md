# DSH 0.2.3-alpha.2 alignment review

Date: 2026-11-27, Asia/Hong_Kong. Review of the uncommitted alignment against workspace HEAD `0df702e9`.

**Assessment: two high-priority correctness/security findings remain in foreign-world admission. Alignment is not ready for release acceptance.** Native login and foreign-world navigation work on the running 4999 consumer. However, Hub routing replaces the admitted caller with the world's shared browser Peer, losing caller-specific interaction policy and HTTP revocation semantics. Both differences were reproduced against the real alpha.2 gateway with harmless, ephemeral fixtures. No implementation fixes, publication, service restarts, or production changes were made during this review.

## Scope and baseline

The user requested review of Super D alignment to upstream DSH 0.2.3-alpha.2, already running on port 4999. Scope included the current diff, relevant official source, installed consumer identity, browser login/navigation, and focused native admission regressions. The reproductions use ephemeral loopback listeners and an owned in-memory counter; they do not exercise production hosts or operating-system command execution.

- Upstream checkout: exact tag `dsh-v0.2.3-alpha.2`, commit `4b399c39a6d1479cd84ca591b4d7c88e24d38a96`. Its only working-tree change is the pre-existing `pnpm-workspace.yaml` build patch.
- Running unit: `superd-4999-test`, isolated Node `v26.13.1`, source-built alpha.2 CLI, profile `alpha2-acceptance` in the retained test home.
- Installed consumer: physical `super-dsh@0.3.5-b`, from the candidate tarball. This profile installs Super and the test WebMCP companion; it does not install Better.
- Candidate Super SHA-256: `6fb91766c63b0226c66b7af10d3866a0fc9efa1b89b2f273f1ad86bdc8459364`.
- Candidate Better SHA-256: `f25f95e05a7b3d7d7179afec9c57f84ff8628e2e3233a9838ffa32d55c394f12`.
- Installed Hub `hub-route.js`, `carrier.js`, and `spawn-world.js` match the tarball. Local built `hub-route.js`, `carrier.js`, and `world-web-server.js` also match their installed copies, tying the reproduction to the running candidate.

Earlier implementation/build evidence remains in [the alignment audit](2026-11-26-dsh-023-alpha2-alignment-audit.md). Its earlier full-farm results were not rerun or relabeled as fresh review evidence.

## Findings

### F-001 — P1: preserve the admitted caller's interaction policy

- Severity: high; category: design; status: validated; confidence: high.
- Evidence: E-001, E-002.
- Location: [hub-route.ts](../../super-dsh/superd-hub/src/hub-route.ts), line 158; the HTTP equivalent is line 133.
- Trigger: an authenticated owner API connection has `interactions: 'none'`. This is the native default for `/connect`, distinct from an interactive browser connection.
- Actual behavior: the Hub accepts the owner, then opens the world's mux with `target.peer`. [world-lifecycle.ts](../../super-dsh/superd-hub/src/world-lifecycle.ts), line 65, registers that target as the world's shared `connection.browserPeer`, whose interaction policy is `answer`. The admitted caller's policy is never preserved.
- Reproduction: the same real native passive owner Peer opens `$events` on the native mux and on the Hub mux. Native returns `gateway/interactions-forbidden`; Hub returns a successful `ready` frame and client ID.
- Impact: a deliberately passive API client becomes eligible for forwarded human interactions in a foreign world. This breaks alpha.2's explicit distinction between observing/controlling an API and participating in approval or other forwarded interaction handling. The reproduction establishes stream admission; it does not claim interception of an actual user's approval.
- Remediation: map admitted callers into world-scoped Peers while preserving their interaction policy and lifecycle. Avoid blindly passing a CTX0 Peer into CTXN or reusing the shared answering browser Peer. Cover both stream admission and interaction-result RPCs in native-parity regressions.

### F-002 — P1: reject an HTTP call revoked before gateway dispatch

- Severity: high; category: design; status: validated; confidence: high.
- Evidence: E-001, E-003.
- Location: [hub-route.ts](../../super-dsh/superd-hub/src/hub-route.ts), line 133; [carrier.ts](../../super-dsh/superd-hub/src/carrier.ts), lines 224 and 240, show the body-read/dispatch boundary.
- Trigger: a valid owner begins a POST but does not finish its body. Its credential Peer is disposed after admission and before the RPC body is complete.
- Actual behavior: the Hub checks the caller once, discards its Peer for HTTP forwarding, waits for the body, and dispatches using the independently live world browser Peer. The WebSocket abort listener added by this alignment does not cover this HTTP path.
- Reproduction: send the first byte of a harmless `reviewFixture/ping` request, wait for authentication, dispose the credential Peer, then finish the body. Native returns `gateway/peer-disposed` and the owned counter remains zero. Hub returns success and increments that counter to one. The fixture asserts that no business operation had begun at revocation.
- Impact: revocation does not prevent a previously admitted, still-buffering HTTP request from starting a new foreign-world operation afterward.
- Remediation: retain the admitted caller's lifetime through buffering and check it at gateway entry, preferably through the world-scoped Peer mapping above. Preserve upstream's separate rule permitting completion of a unary operation that already started; this finding concerns work that starts after revocation.

## Evidence and reproduction

The retained review script is [native-peer-review.mjs](../../.scratch/alpha2-review/native-peer-review.mjs). It uses the repository's real native server fixture, Connection, registry, access service, Gateway, and public Remote registration. No mocked gateway substitutes for upstream admission decisions.

Run from the repository root with the current built artifacts and development dependencies:

```bash
.scratch/toolchains/node-v26.13.1-linux-x64/bin/node .scratch/alpha2-review/native-peer-review.mjs
```

| Evidence | Observation | Source |
| --- | --- | --- |
| E-001 | Production target registration uses the world's browser Peer; HTTP and mux forwarding replace the admitted Peer with that target. Native gateway checks `interactions` and disposed state. | `world-lifecycle.ts:65`, `hub-route.ts:133`, `hub-route.ts:158`; upstream `packages/api/gateway/src/index.ts:476`, `:775`, `:1219`, `:1283` |
| E-002 | Native passive-owner `$events` is refused; Hub returns `ready`. | First JSON record in `.scratch/alpha2-review/native-peer-results.jsonl` |
| E-003 | Revocation before dispatch: native counter 0 and `gateway/peer-disposed`; Hub counter 1 and successful response. | Second JSON record in `.scratch/alpha2-review/native-peer-results.jsonl` |

E-002 and E-003 were independently rerun by the primary reviewer at approximately 02:03 HKT on 2026-11-27. Both assertions passed, meaning the reported differences are present. Reproduction script SHA-256: `22224928f03c71dc10a532380cd92ca9be02a1fd6d6cd596e6ff9ce0afdd40d1`. Retained output SHA-256: `985f49476dadb705fd23870a287358bd7b180284871c40a69a5d54471dc657d1`.

P-001, callflow: real native owner admission → Hub owner-kind check → shared world browser Peer → native gateway `$events` policy check. Evidence E-001/E-002 establishes F-001. Residual limit: the fixture observes admission rather than a real pending approval.

P-002, callflow: real native owner admission → partial HTTP body → credential Peer disposal → body completion → world gateway dispatch → owned counter increment. Evidence E-001/E-003 establishes F-002. Residual limit: this is an isolated wire fixture, not an intentional revocation of the running user's browser session.

## Fresh verification

The selected existing checks pass despite the findings:

```bash
.scratch/toolchains/node-v26.13.1-linux-x64/bin/node --test --test-concurrency=4 super-dsh/superd-hub/test/native-admission.test.mjs super-dsh/superd-hub/test/native-revocation.test.mjs super-dsh/superd-hub/test/native-compat-boundary.test.mjs super-dsh/superd-hub/test/legacy-native-compat.test.mjs super-dsh/superd-hub/test/hub-route-revocation.test.mjs

.scratch/toolchains/node-v26.13.1-linux-x64/bin/node --test test/launcher-home-isolation.test.mjs test/native-web-launch.test.mjs test/launcher-test-env.test.mjs super-dsh/test/pair-login.test.mjs super-dsh/test/better-dash-composition.test.mjs
```

- Hub slice: 9 passed, 0 failed, 3 skipped. The skipped cases require an explicit legacy host anchor and do not verify alpha.2 behavior.
- Root/launcher/composition slice: 26 passed, 0 failed, 0 skipped.
- `git diff --check`: passed.
- TypeScript AST inspection confirmed one Session-aware `systemPrompt.assemble` call per changed OMP adapter and inspected composition/forwarding calls. Actual LSP definition/reference requests were also executed; the cross-package query resolved only to the import alias, so a complete cross-package call graph was not established through LSP. Relevant official implementations and call sites were read directly.
- Logs: `.scratch/alpha2-review-focused-tests.log`, `.scratch/alpha2-review-root-tests.log`.

Browser review of the running public 4999 line verified the native Token/link and device-pairing login, successful Token login, the alpha.2 build identity, the Hub roster, and navigation into the OMP world with its session list and selected model. Existing machine entries displayed `auth-expired`; that alone is not evidence of a new alignment regression.

The browser automation session closed during the attempted OMP smoke-test submission. Its last confirmed state still contained the unsent prompt in the composer. No live OMP prompt or resume success is claimed. The test app remains running; no restart or shutdown was performed.

## Acceptance still needed

Fix and retest F-001/F-002, then use a fresh synchronized candidate pair for delivery acceptance. This review did not establish Better-only or combined consumer behavior, native QR/device-pairing approval, login persistence across restart, all affected runtime create → prompt → resume behavior, Desktop bootstrap, or dev3 installation/behavior. These are coverage limits, separate from the two reproduced defects. Release authorization remains a separate user decision.

Public test-line address in repository documentation: `https://test.pc.internal.test` (local mapping is maintained outside tracked documentation).
