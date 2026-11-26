# DSH alpha.2 alignment — 0.3.6-a delivery and deployment

## Scope and decisions

- User authorized synchronized Better Dash / Super Dash `0.3.6-a`, commit/push, and upgrading the actual DSH deployments on dev2 and dev3 to `0.2.3-alpha.2`. No npm publication or new tag was authorized.
- Final Node instruction: upgrade both SYSTEM installations to supported **26.x**. Both now use NodeSource APT `26.13.1-1nodesource1`; dev3’s existing user-PATH Node package is also `26.13.1`. The earlier staged standalone Node copies were not selected for production.
- Removed Better web-password / WebTrust / connection-trust code and exports as directed. Native authentication owns login, API admission and pairing; deployments retain exact trusted public domains. Mobile functionality remains independent.
- Cross-machine calls retain existing paired remote identity/permission delegation, per explicit user instruction. This delivery does not introduce a new federation protocol or claim per-source-Peer isolation across machines; the additional cross-mesh isolation investigation was explicitly deferred, not made a deployment gate.

## Source and artifact identity

Upstream reference: `dsh-v0.2.3-alpha.2`, commit `4b399c39a6d1479cd84ca591b4d7c88e24d38a96`. Root and both independent bundle manifests/lock metadata are `0.3.6-a`; optional host peer range remains `>=0.2.0-0 <1.0.0-0`.

Fresh canonical `npm run pack` succeeded, including clean generated outputs and independent-package verification (no Better dependency/payload in Super). The same verified tarballs were transferred and independently SHA-256 checked on both targets:

| Package | SHA-256 |
| --- | --- |
| better-dsh 0.3.6-a | `2b427259d3d91bd74643f79343b26c302322bfd69961fcc043c71acd0ebef923` |
| super-dsh 0.3.6-a | `f0a3ab7aff155ff61449f15449843538a234c9f34a44c638f052534cc0cc01e0` |

Artifacts are retained under each target’s `$HOME/.local/share/superd-releases/0.3.6-a/`; installation used native `dsh plugin --profile web add file:… file:…`, with explicit production `DSH_HOME`, not a hand-written package-manager path.

## Native local-world parity repair

- F-001: destination-native Peers copy the authenticated caller’s principal and `interactions` instead of substituting the shared answering browser Peer. Real native tests cover passive-owner event/result refusal and cross-caller result separation.
- Each source/world mapping survives completed HTTP carriers and temporary zero active leases. It is disposed on source revocation or world unload, preserving native identity and contextual effects across sequential requests. A separate RED regression reproduced premature zero-lease disposal before this was corrected.
- F-002: credential lifetime is rechecked after HTTP-body buffering, before dispatch. Revocation during buffering rejects without invoking the operation. Already-started unary work retains native completion semantics.
- WebSocket muxes release owned registrations on socket, credential, route and world closure. Async native disposal remains awaitable. Genuine `0.2.2-rc.3` compatibility uses the real legacy host graph.
- LSP resolved `createPeer` to the official connection API; AST matched factory/disposal call sites. No upstream source changes or type stubs were added.

## Regression results

| Check | Result |
| --- | --- |
| Final Hub suite, including real native and genuine legacy cases | 664 passed, 1 existing optional skip (665 total) |
| Focused native Peer / production-wired parity | 13 passed |
| Better full suite | 956 passed, 9 skipped (96 files passed, 1 skipped) |
| Better host and client TypeScript checks | passed |
| Root delivery / launcher contracts | 48 passed |
| OMP adapter full suite | 76 passed |
| OMP-SDK adapter full suite | 74 passed |

The first Better rerun lacked the local Chrome override and failed six browser cases; rerunning with the existing real Chrome-for-testing binary passed the complete suite. No test was weakened or skipped to conceal that environment failure.

## Actual target deployments

| Target | Actual DSH | Actual service Node | Better / Super | State |
| --- | --- | --- | --- | --- |
| dev2 | 0.2.3-alpha.2, existing npm-global prefix | `/usr/bin/node`, 26.13.1 | 0.3.6-a / 0.3.6-a | active/running |
| dev3 | 0.2.3-alpha.2, upgraded existing user-global prefix | `/usr/bin/node`, 26.13.1 | 0.3.6-a / 0.3.6-a | active/running |

Both retain native profile `web`, loopback port3080 and their existing exact `--trusted-host` / `--public-url` settings (`dsh.dev2.internal.test` and `dsh.dev3.internal.test` placeholders here). No Caddy configuration or unrelated services were changed/restarted. The stale alternate dev2 DSH installation was not used or upgraded.

Before modifying each DSH installation, its authorized service was stopped and coherent private backups of the full DSH home, actual host package, command link, unit and drop-ins were retained under `$HOME/.local/state/superd-deploy-backups/20261127-036a/`. Old system Node packages and NodeSource declaration were retained separately. No user sessions or credentials were intentionally deleted.

Verified against the backups: user `.env` and profile patch byte-for-byte unchanged; every unrelated dependency specification retained (including dev2’s ds-bot and dev3’s Corti package). Thus existing disabled SDK choices and other customizations remain user-owned.

On BOTH actual running processes: native current startup-entry exchange303; authenticated root200; anonymous root401 with native login document; foreign Host403; foreign Origin403; root `/api/remote.mux`101; OMP `/hub/api/remote.mux?agent=omp`101. Both process executables resolve to `/usr/bin/node` and report26.13.1, installed bundle manifests report0.3.6-a, and current-invocation logs contain no `world failed` or module-not-found errors.

An initial probe incorrectly treated `/hub?agent=omp` as a world-document route and received404. The probe was corrected to the actual public root document and supported Hub WebSocket endpoint; no production code/configuration change was needed.

## Local delivered-consumer behavior

The canonical 4999 combined test line and independent Better-only4997 rig consume the same frozen artifacts and remain active. First-person API/gateway acceptance used the actual configured `zai-plan/glm-5.3-flash` model for FOUR legs: OMP, OMP-SDK, native combined, and native Better-only. Each leg created a real session, completed a model turn with a successful tool receipt (`read` for OMP/SDK, `eval` for native), survived an actual owned test-host process restart, and completed a resumed turn recalling the prior marker without rereading it. No fixture model or boot-only result is counted as this acceptance.

Persisted actual native model-request schemas contain37 tools in combined and36 in independent Better; the sole difference is `superd-hub`. Both expose `eval`, `remote`, `remote_transfer`. OMP/SDK models reported11 native runtime tools and executed `read` successfully; external OMP outbound schemas were not captured, and are not claimed. The optional SDK was restored OFF after the owned test; native default model choices were restored to their prior values. Private session IDs and tool/event receipts are retained outside version control. Coverage is API-first-person, not a browser-UI walkthrough.

## Boundaries

PC production3080/3081 and default homes were not upgraded/restarted. The previously disclosed inactive accidental default-home test profile remains untouched pending cleanup authorization. Native login tokens, cookies, API keys, real deployment domains and raw private logs are not included in this report.
