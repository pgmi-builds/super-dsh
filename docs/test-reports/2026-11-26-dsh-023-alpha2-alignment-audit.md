# DSH 0.2.3-alpha.2 alignment — audit and password-plugin retirement

Date: 2026-11-26 (Asia/Hong_Kong).

**Status: incomplete alignment; not a release or deployment acceptance report.** No npm publication, Git commit/tag/push, production modification, production restart, or target staging installation has been performed in this session.

## Verified baseline and target

- Starting source checkout was `dsh-v0.2.2-rc.3`, commit `38a6a5c965aa99ab525161efb7cc5cf1fe62fced`.
- Active source checkout is now exact `dsh-v0.2.3-alpha.2`, commit `4b399c39a6d1479cd84ca591b4d7c88e24d38a96`; the earlier archived target remains audit context.
- The sole existing workspace-manifest build patch was saved, reversed, and replayed unchanged across the detached tag switch. Native `npm run clean` removed 406 generated paths; frozen-lockfile pnpm `11.28.5` installation passed all 1,770 supply-chain entries. The full target build/check completed under isolated Node `v26.13.1` (details below); this is not consumer behavioral acceptance.
- Upstream working tree retains only the pre-existing workspace-manifest build patch. No upstream implementation source was edited.
- Subsequent full target build result: **10 passed, 0 failed, 0 skipped in 311.37 seconds**, exit 0; recorded 383 client artifacts with three public values. This verifies the isolated upstream baseline, not the drafted Super/Better migrations or tarball consumers.
- Local installed CLI remains rc.3. Read-only dev2 inspection confirmed installed CLI alpha.2.
- System Node `v26.12.1` and inspected dev2/dev3 Node `v24.22.1` are below target's declared `^24.22.3 || >=26.13.1`. Isolated local Node `v26.13.1` was verified against nodejs.org SHA-256 (`5c063e46bab0fbc1c17cc445d7ff129cbdcd0471be6ed83b6ab864f8143bc864`) and is now used for target builds/tests. Global runtimes are unchanged. A compliant isolated dev3 runtime and consumer acceptance remain pending.
- Both publishable packages remain `0.3.5-a`; no new delivery candidate has been packed.

## User decisions and current design discussion

1. **Final decision, superseding earlier proposals:** remove Better's web-password sub-plugin entirely; Git history is sufficient for future recovery. Use native DSH authentication.
2. Earlier retain/default-off/password-card/copied-login-page proposals are no longer the implementation direction. No password UI port, response rewrite, or native-page takeover will be built.
3. The read-only dev2 inspection remains useful evidence of the old duplicate-root failure, not a pattern to deploy.
4. Upstream implementation source, production profiles, existing credential stores and test-home data remain untouched by the retirement.

### Final WebTrust decision (2026-11-27)

User decision: **remove WebTrust; deployment must declare precise trusted domains**. Better's trust source/helper, export, build entry, bundle row and connection override have been removed. Native Host/Origin fencing and authentication remain independent; remote Host-setting restrictions are accepted rather than bypassed through browser ownership. Mobile boot/gesture/zoom helpers now live in their independent mobile module. Real Super fusion transport ownership is unchanged.

Super auth/carrier and world serializer/profile-context migrations now compile against the exact target; 37 focused hub regressions pass. Source tests do not establish tarball/browser/dev3 acceptance.

### Native-page integration boundary

Target Remote Connection renders a standalone anonymous HTML document on its exact root resource. Its renderer accepts only Token and pairing availability. It does not mount the authenticated Client application or expose a login-card contribution slot.

Public WebServer mechanisms inspected:

- Request-waterfall middleware before route lookup.
- Named handler/resource routes, including explicit anonymous admission.
- Credential providers through Connection's authentication registry.
- Index transforms, which apply to the authenticated SPA index, **not** the anonymous login document.
- In-process resource reads, which deliberately skip source/cookie admission and require the caller to supply an admitted Peer. They must not be used as an anonymous authorization bypass.

This investigation is retained as audit context only. The user ultimately chose complete removal of the password sub-plugin rather than a new page integration. Native Remote Connection will own its root resource and anonymous pairing assets without a competing Better password route. Native HTTP/upgrade admission, Token exchange, QR, pairing and HEAD-root authentication behavior remain upstream responsibilities.

## Read-only dev2 reference inspection

Copied only the installed password JavaScript into ignored local scratch space. The inspected production patch adds `auth: 'anonymous'` to Better's exact root route. This is needed because target WebServer defaults omitted route admission to `required`, rejecting fresh visitors before the form handler executes.

Read-only service journal inspection also confirmed repeated native Remote Connection failures: `webserver: duplicate exact route "/"`. The one-line hotfix restores the password form but does not resolve native root ownership, QR, or browser-pairing availability. Production files and service state were not changed.

## Password-plugin retirement and regression checks

The earlier anonymous-route hotfix and its 21-test password suite were a useful red/green investigation, but are superseded by the user's final removal decision. They are not retained as delivered functionality.

Retirement removes the password implementation, dedicated tests, bundle row, public package export and tsdown build entry. It does not delete stored credentials or rewrite old production profiles. Live documentation and test-line login assumptions are being updated; historical reports remain historical.

[Composition regressions](<../../super-dsh/test/better-dash-composition.test.mjs>) now require no password row in both combined and standalone Better consumers, no public password subpath, no source module, and no build entry. Before removal, both new removal checks failed as expected; green verification and clean package-artifact inspection are recorded below when completed.

This is still a baseline source/configuration check, **not** target runtime acceptance.

A bounded execution probe imported the archived target's actual standalone login renderer and verified Token form + device-pairing element, absence of a password form, and absence of authenticated Client boot data. This was not an alpha.2 application boot, browser test, or delivery test.

### Verified retirement results

- Removal regressions: **2 failed before removal → 3/3 passed afterward** (combined composition, standalone Better, synchronized independent packages).
- Clean Better build plus host/client typechecks under isolated Node `v26.13.1`: **passed**, exit 0, still linked to rc.3 development peers. The clean build removed stale password JS/declarations.
- Integrating agent reran the root packaging/composition/authentication suite: **38/38 passed**. The native anonymous-login checks require root and protected API 401 and reject obsolete password-form readiness and redirects. These HTTP-contract fixtures do not claim an authenticated target boot.
- Better `npm pack --dry-run --json` inventory: **775 files, zero retired password JS/declaration artifacts**. This is package-content evidence, not an installed candidate tarball or dev3 acceptance.
- Source search found no remaining password-plugin implementation references; dedicated source/tests and the now-unused optional credentials peer were removed. Historical reports were not rewritten, and stored credential records were not deleted.
- Non-fatal build warnings remain for third-party web-tree-sitter `eval` and unresolved optional `yauzl`; no warning was suppressed. Consumer/runtime acceptance remains required.


### Broader baseline checks before migration

- Full Better farm against current rc.3-linked sources: **965 passed, 6 failed, 9 skipped** across 97 files (247.26 seconds). All six failures were in the browser-device suite because the default system Chrome executable was absent and the test shell lacked `DASHR_BROWSER_BIN`.
- Corrected only the test environment, pointing `DASHR_BROWSER_BIN` at the existing managed Chromium executable, and reran that suite under isolated Node `v26.13.1`: **10/10 passed** (3.13 seconds). No browser implementation or test assertion was changed. This is a separate suite rerun, not a claim of a single fully green whole-farm execution.
- Full Better host **and client** typechecks under isolated Node `v26.13.1`: passed, exit 0. Module resolution still targets the current rc.3 development baseline; this is not an alpha.2 typecheck.
- Container process/signal suites remained skipped without explicit task-owned container fixtures. No container fixture was provisioned in this round.
- Isolated runtime archive provenance: [official Node v26.13.1 checksums](<https://nodejs.org/dist/v26.13.1/SHASUMS256.txt>). Preparation did not alter global Node, install target DSH, switch upstream source, or restart any service.

## Other confirmed mandatory migrations

### Better

- Password and WebTrust implementations/rows/exports/build entries are removed; mobile remains separate.
- Target HTTP/upgrade admission uses native scoped `webserver/authorize`; legacy `connection.admit`, `ConnectionTrustRequest` and `PeerAdmission` still exist in the target and must not be described as removed. Deployment authorities remain checked before authentication. The retired monkeypatch is not a migration strategy.
- Python eval is Better-owned and need not be removed because native Python PTC changed.
- Effective working-directory integration needs consistent review across eval, URL I/O, hashline, skill and AST/LSP paths. Current session-header cwd reads can diverge after worktree changes.
- Sidebar controls still exist. No selector removal was proven; remapping gestures to the new Session panel would be a product change, not a mandatory fix.

### Super

- [World serializer](<../../super-dsh/superd-hub/src/spawn-world.ts>) imports removed `entryListSchema`; target exposes `stringifyEntryYaml` instead.
- ProfileContext changes parsed `overlays` to file-based `overlayPaths`; world materialized-composition semantics must be preserved.
- Gateway, pairing, file and PTY consumers now use admitted Peers and official required route policies, with owner-only administrative guards. Native machine launch URLs come from the public entry event rather than credential-store access.
- Machine-federation pairing is distinct from native browser pairing. Retain that distinction when replacing token URL acquisition/exchange.
- Native `web-startup` exists in target composition. Do not duplicate its service; reconcile obsolete synthetic `webRuntime` and world disable lists.
- Branded ID constructors remain exported. No nine-adapter mass rename is required.
- OMP and OMP-SDK native system-prompt assembly should include the Session or use the session-aware assembly helper.
- Existing explicit rejection of native fork metadata remains; do not silently enable unimplemented adapter forks.

## Cookie and pairing findings

- Startup query tokens are process-local. Browser cookies use durable signing keys plus issue/expiry checks, so cookies can survive restart independently of the new startup token.
- Token and Remote browser credentials have separate persistent signing records.
- Token-provider HTTP cookies bind to host/port; direct HTTPS listener cookies bind to the full HTTPS origin. This conditional TLS rule already exists in rc.3. The retired password implementation had a host-only mismatch; removal avoids maintaining a second cookie implementation. Direct-TLS native behavior still needs target acceptance.
- Remote-provider cookies bind to listener origin. Sharing keys does not deliver cross-host browser SSO: browser scope, signed audience, and process-local pairing state remain separate boundaries. It increases compromise scope.
- Native browser pairing uses HEAD of clean root as an authentication probe. An unauthenticated password form must not make this probe return a false-success 200.

## Target regression checkpoint (2026-11-27)

- Root composition/package/launcher contracts: **48/48 passed**, including seven precise-authority deployment cases and three native-home isolation regressions. The launcher propagates the selected isolated Node and guarded `DSH_HOME` to native install subprocesses and the managed unit.
- Better: clean retirement build and host/client typechecks passed; scoped mobile/retirement tests **92/92 passed**. Real native WebServer/Connection/provider wire admission checks **16/16 passed** (HTTP and upgrade, correct domain, anonymous rejection, wrong domain/suffix, cross-Origin/cross-site, exact/wrong explicit port); scoped remote copy/PTY integration **14/14 passed** using real native admission.
- OMP + OMP-SDK compile against target; complete adapter unit farms **76/76** and **74/74 passed**, including ten fresh/resumed Session-assembly/waterfall/error/order checks. An incomplete transport fake initially timed out because it lacked `getSessionStats`; completing that fake fixed the tests, without a business-source workaround. No live foreign prompt is claimed.
- First full target Better farm had **864 passed, 92 failed, 9 skipped**; after migrating three fixtures to real SessionProjectionRegistry/SessionStore/AgentRegistry/AgentLoop and native LLM middleware, the full farm is **956 passed, 9 skipped (96 files passed, 1 skipped)**, exit 0. Final eight-file focused run **97/97 passed**; final host/client typechecks passed.
- Hub's original 17 admission/login/composition fixture failures are resolved. An expanded run exposed an actual active WebSocket revocation defect: disposing the admitting native Peer denied new requests but left its world mux alive. The source now destroys that socket and idempotently closes the mux on admission abort, removing the listener on disconnect; its real-native regression went **RED → GREEN**. Final full hub suite under controlled concurrency 4: **651 passed, 0 failed, 0 cancelled, 1 skipped (652 tests)**, exit 0; assertions were not weakened. The earlier strict-backpressure setup failure did not recur.
- Final official rc.3 / alpha.2 compatibility slice: **14/14 passed**, including real legacy Include serialization, actual legacy base-world ProfileContext projection, native HTTP/upgrade owner admission and fail-closed modern boundaries. Legacy compatibility uses public native `connection.admit` / `authenticatedUrl` and the official YAML schema only; no trust/password bypass is restored. The declared host peer range remains unchanged.
- Direct PTY/file admission-lifetime coverage plus existing integration slice: **22/22 passed**, including real Peer revocation cancelling a PTY pump and a blocked file import, worker cleanup/no publication, and normal disconnect removing its listener without revoking reusable credentials.
- dev3 now has checksum-verified isolated Node `v26.13.1` and independently npm-installed DSH **`0.2.3-alpha.2`** under the repository scratch toolchain. Global Node remains `v24.22.1`, global DSH remains `0.2.2-rc.3`. Its existing deployment directory is not a Git checkout, so the current official launcher/support files were copied to a separate scratch runner; no existing deployment files were overwritten. The shared credential seed already exists and will be retained. Production services/Caddy/homes are unchanged.
- Fresh synchronized **`0.3.5-b`** candidate pair built and package verification passed, without publishing. Better SHA-256: `f25f95e05a7b3d7d7179afec9c57f84ff8628e2e3233a9838ffa32d55c394f12`; Super SHA-256: `6fb91766c63b0226c66b7af10d3866a0fc9efa1b89b2f273f1ad86bdc8459364`. The pair was transferred to dev3; its official `read-pack-pair` validation passed. Consumer behavior is not yet accepted.
- User explicitly authorized replacing the current 4999 test app. Its verified isolated Codex Webapp subprocess scope was stopped. No production service or Caddy was stopped or restarted. The alpha.2 candidate now runs on the existing public test URL, with the existing test home preserved and a separate acceptance profile.
- **Installer-isolation exception:** the first 4999 attempt set `DSH_HOME` only on the web unit, so native `dsh plugin add` created an unintended new `alpha2-acceptance` profile under the default DSH home. This was disclosed to the user immediately after discovery. The launcher now exports its guarded test home before invoking the native installer, creates its scratch log directory, and clears failed test-registry units on retry. The unintended inactive default-home profile has not been removed without explicit cleanup authorization.
- Corrected installation physically verifies **`super-dsh@0.3.5-b`** under the test profile, with native CLI **`0.2.3-alpha.2`**. Browser inspection at the public test URL shows the native token/link and device-pairing login, not the former Codex password page. Live deployment checks: valid unauthenticated Host → **401** login; hostname-suffix spoof → **403**; foreign Origin → **403**. Signed-in UI/runtime acceptance remains outstanding.

## Verification limits and outstanding acceptance

The initial audit used rc.3-linked LSP and archived-source comparison. After switching/rebuilding the exact target, actual LSP resolved native dispatch to its alpha.2 source and AST confirmed one Session-aware assembly call per OMP adapter. Current host/client typechecks and focused tests use the rebuilt target.

Still required:

1. Complete final package/diff review and retain native anonymous/authenticated behavior after both removals; source/type/unit gates and clean synchronized candidate packaging have passed.
4. Test isolated Better-only and combined tarball consumers through native `dsh plugin --profile <p> add ...`.
5. Test actual login/logout/restart, native Token/QR/pairing, Desktop bootstrap, source fences, non-owner refusal, HTTP/WS, hot-disable/update and cancellation.
6. Validate affected tools and all affected adapters through real create → prompt → resume, not only startup probes.
7. Install the same candidate tarballs on authorized dev3 staging, verify behavior, keep the Web acceptance line running, and provide its URL.
8. Record final behavioral evidence before seeking any release authorization.
