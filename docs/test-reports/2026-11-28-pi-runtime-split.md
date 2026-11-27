# Pi runtime split and Hub sidebar acceptance — 2026-11-28

The sidebar spacing and Pi adapter split are implemented and accepted on the
4999 tarball consumer line. The user explicitly limited this task's Hub testing
to 4999 and excluded preparing a remote instance. No remote deployment,
production restart, registry publish, commit, tag or push was performed.

The separate failover investigation remains blocked by the current upstream's
public retry contract; see [its report](2026-11-28-failover-supported-contract.md).
No failover source fix is claimed.

## Delivered behavior

- The Hub selector reserves the native pin's 28px hit area plus an 8px gap.
  In the actual browser, selector right = 233px and pin left = 241px while
  hovering the row. Existing scroll-invariant placement remains in use.
- `pi` launches the machine's installed CLI. It reuses `agent-omp`'s actual
  JSONL transport through a small facade: Pi confirms readiness through
  `get_state`, rather than OMP's `ready` event. Pi-specific event projection
  retains the existing DSH producer. The tested local CLI is Pi 1.4.0.
- `pi-sdk` preserves in-process Pi SDK behavior as an optional component,
  disabled by default in the shipped composition. It fetches the existing
  exact SDK pin `0.84.2` into its world home on first real use. The same
  implementation supports explicit prewarm. Boot/drafts/cold catalog queries
  do not download the runtime.
- The pack contains compiled adapter code and the frozen fetch manifests,
  without Pi SDK sources, its dependency tree or install hooks. The SDK is
  declared only as a development dependency for real API type checking.
- Both adapters keep the native Pi home. Existing SDK DSH logs and mappings
  move atomically from `agents/pi` to `agents/pi-sdk` before either world
  boots. A marker separates the new CLI world; conflicting SDK homes are
  refused without overwriting either tree. Native Pi files are never moved.
- CLI permissions are resolved at actual startup, including resume. A
  command consumed by an extension settles without waiting for a run event.
  The SDK fetch path repairs corrupt committed entries/dependencies, writes
  readiness last and retains a diagnostic trace on failed repair.

## Artifact and installation

The first consumer candidate was `0.3.6-b`; review corrections were rebuilt
as synchronized candidate `0.3.6-c` with the canonical pack orchestrator.

| Artifact | Result |
| --- | --- |
| Super tarball | `super-dsh-0.3.6-c.tgz`, 1,900,538 bytes |
| Super SHA-256 | `414525634ee0b78b9788b006a5bd53ab59a65e80e0bbdaf1f7a79c8295cdc7b2` |
| Better SHA-256 | `f19d89902868186a09d3ee73207111fe4c0b96cc3cb2cbeb0ac376c348b03545` |
| Pair verification | synchronized versions, independent packages, no Better payload/dependency in Super |
| Pi archive verification | both world exports, frozen SDK lock and fetch script present; Pi source/runtime payload absent |

`super-dsh/test/start-4999.sh` stopped and replaced the existing 4999 test
service, reused its home and credential seed, and installed through
`dsh plugin --profile superd-pub add file:<tarball>`. It used the same Node
26.13.1 for build/install/runtime and the installed Pi executable on PATH.
The installed Super manifest is `0.3.6-c`; the installed CLI session bridge,
SDK runtime fetcher, shared OMP transport and Pi composition match the
tarball bytes. The profile's independently installed Better choice was
preserved; this task did not upgrade that installation.

The actual authenticated browser loaded the 4999 app, rendered separate
`Pi` / `Pi (SDK)` menu entries with matching artwork, and showed the pin gap.
The test-only SDK component was enabled through native Plugin Manager for
acceptance and remains enabled on this line. The shipped default remains off.

## First-person runtime evidence

All scenarios below used the installed package on 4999, native DSH session
RPCs and real configured model calls. They did not use standalone adapter rigs.

| Runtime | Create/prompt | Cold resume | Model-visible Hub tool |
| --- | --- | --- | --- |
| Pi CLI | returned `cobalt-lotus-928`, completed | after service restart, same DSH/native session recalled the marker and completed | called `superd-hub` with `{"action":"agents"}`, then replied `HUB-TOOL-OK` |
| Pi SDK | first prompt fetched the frozen SDK and returned the marker, completed | after restart, same DSH/native session recalled the marker and completed | same successful real tool call and reply |
| OMP CLI | returned the marker, completed | after another restart, same native conversation recalled the marker and completed | existing transport regression scope; no new tool behavior claimed |

A separate Pi session changed its native DSH permission selection to
`read-only` before the first prompt. It returned `READONLY-OK`. After restart,
the resumed CLI's actual argv contained `--session` and
`--tools read,grep,find,ls`; the same conversation returned `READONLY-OK` again.
Both durable turns ended with `completed`. No mutation tools were exercised.

Real explicit SDK prewarm also succeeded in an isolated test home using the
shipped frozen lock with lifecycle scripts, dev and optional dependencies
omitted. A second cached prewarm retained the original install timestamp and
performed no npm reinstall. Native Pi state was not redirected.

## Static inspection, review and tests

Actual TypeScript LSP definitions/references and call hierarchy traced the Pi
create/resume seam, catalog and shared OMP transport. TypeScript Compiler AST
inspection confirmed dynamic SDK imports, transport call sites and the native
sidebar pin structure. Definitions that returned no locations were not treated
as call-graph proof; successful call hierarchy and reference results supplied
the recorded coverage.

Review found and corrected resumed read-only tool loss, extension-handled
prompt completion, and repair of an already committed but damaged SDK cache.
Regression tests reproduced those failures before correction. Tests also
cover response correlation, Unicode JSONL framing, exits, close/start races,
startup recovery, migration conflicts, fetch locking and model namespace
refresh after SDK repair.

- Canonical `node super-dsh/scripts/pack.mjs`: passed.
- Root `npm test`: **48 passed**.
- Pi CLI, Pi SDK, sidebar geometry and runtime icon suites:
  **150 passed**, zero failures.
- Shared OMP transport/lazy/executable plus runtime icon regression run:
  **26 passed**, zero failures.
- The broader OMP/Hub run initially found one stale icon-coverage expectation
  after adding `pi-sdk`; that inventory was corrected and the icon suite
  reran **5/5 passed**. The complete corrected OMP/Hub run then passed:
  **737 passed, 4 skipped, zero failures** (741 tests).
- Whitespace and sensitive-string checks over all changed/new files: passed.
- Failover native contract tests intentionally remain **1 failed, 9 passed**;
  this is the reproduced upstream limitation, not a passing failover claim.

Native HMR reported `remote-connection: duplicate exact route "/"` when
enabling the SDK component in the existing profile. The operation applied;
subsequent clean 4999 restarts, authenticated app, both Pi model sessions and
Hub tool calls succeeded. This warning is retained as a coverage limit; no
upstream web-route repair was attempted in this task.

The 4999 test service remains available at `https://test.pc.internal.test/`
(repository placeholder). Existing authentication state was retained. No
production home, production port or live Caddy configuration was changed.

## Follow-up: public browser-cookie continuity

After the user reported an unauthenticated browser at the public test domain,
checked the actual credential row and signing key without printing credentials.
The profile uses the shared test credential document; its Token browser-session
key equals the original retained test home's key. The Pi work did not replace it.

An earlier API acceptance cookie was scoped to `127.0.0.1:4999`: it returned
200 there and 401 at the public test domain, as native hostname binding requires.
That localhost check did not establish continuity of the user's public-domain
browser cookie, even though a separate fresh public browser sign-in worked.

Ran an explicit public-domain continuity test: exchange the current native
launch URL for a cookie at `https://test.pc.internal.test/`, retain that cookie,
restart 4999 with the same launcher/home/shared seed, then reuse the exact cookie
without another token exchange. Public root and `/api/agent-runtime` returned
200 both before and after restart; the entire seed file was byte-identical.
The test service remains running. This proves retained valid public-domain
cookies survive restart; it does not inspect the user's separate browser jar.

Native launch URL tokens are random per process and are not derived from the
credential seed. The seed signs durable browser cookies. A fresh sign-in link
was supplied privately; no token or cookie is stored in this report.

## Superseding release refinement

The subsequent user revision removes the SDK version pin and runtime lock.
Final `0.3.6-d` acceptance, actual npm Pi 1.7.0 results, restored disabled SDK
test state and release artifacts are recorded in
[the release report](2026-11-28-036d-release.md). Earlier candidate results above
remain historical and do not describe the final fetch policy or test state.
