# DSH 0.3 RC alignment — working design

Status: working design incorporating the user's scope decisions. The [breakpoint inventory](breakpoints.md) is an evolving investigation, not a compatibility or test report. The user requested one integrated, staged plan for the whole project rather than a separate approval stop for each feature.

## Intent and scope

Align the independently installable Better Dash and Super Dash packages to the newest published DSH at or after `0.3.0-alpha.1`. At investigation time that is the npm package and source tag `0.3.0-rc.1`; record the exact source revision, package integrity and runtime version actually used. If a newer package appears during implementation, assess its additional breaks before changing the target. This work is not a DSH production upgrade or an npm release.

First finish mapping applicable adjacent upgrade guides and existing consumers. The tagged guides describe changes from the version named by each directory to the next release. Distinguish verified incompatibilities, conditional risks and surfaces not used by these packages; do not present an untested profile or future final release as covered.

## Approaches

1. **Preserve and migrate every Better delegation wrapper.** This retains `agent://` and its bespoke browsing features but keeps the full tool-capture and masking maintenance burden across DSH registry changes.
2. **Prefer native delegation, retain unrelated Better features (user direction, 2026-12-12).** Remove Better's Agent scheme and delegation wrappers instead of masking native subagent and workflow tools. Explicitly document losses: arbitrary addressable final output, live line-oriented transcript, and roster fields are not demonstrated equivalents. Restore the native tool surface rather than just deleting the URI handler. Preserve REPL, remote, other URI schemes and other unrelated product features unless a separate evidence-backed decision changes scope.
3. **Drop the whole Better package or freeze on the old DSH.** Neither meets the requested alignment while preserving independent features; reject.

The user's direction does not claim that upstream is functionally identical. Audit callers, exposed tool schemas and instructions, filesystem gates, tests, packaging and upgrade communication before removing the scheme; do not delete existing session data or pretend external scripts have been migrated. Old references should fail clearly rather than being redirected to unrelated data.

## User priorities

For Better, preserve the Remote tools as a priority; assess host dependencies rather than assuming independence. Retain REPL and verify how native tools become SDK bindings. Preserve the useful `ctx://` session-context interface and verify current access and formats; review URL/device schemes, context compaction threshold and mobile/swipe support. Investigate upstream failover first and prefer it if it actually meets the needed use cases.

For Super, assess whether upstream world creation, Agent registration and factory/lifecycle changes still permit the foreign adapter architecture. Attempt to preserve it; retirement is a fallback only if feasibility evidence supports that decision. Hub messaging and A2A are owned here, but functioning adapter registration alone does not establish their end-to-end operation; verify messaging and routing.

Initial static feasibility on RC1: upstream still exposes `AgentRegistry.setFactory()` and `app-boot.boot()`, so there is a source-level route to retain independent foreign worlds. All ten adapters still need migration to the required `createFromData` and SessionData lifecycle. This is not a build or runtime result. The RC1 `llm-retry` implementation performs provider-routed retries; it is not evidence of an automatic cross-provider fallback equivalent to Better's recovery. Preserve Better failover until a genuinely equivalent upstream implementation is established or a separate decision removes it. Better's compaction tuning rewrites a live engine config rather than using a proven public runtime-settings API; verify target policy and per-model behavior before relying on it.

## Architecture and ownership

- Use upstream public registry, session data, agent and client composition APIs, not an upstream source fork or fake host types. Maintain the optional-peer and host single-instance rules; TypeScript and runtime must use the same target version. Respect authorized existing local upstream build patches and preserve uncommitted files.
- Migrate Better's tool capture, execution and nested-call path to the actual target registry semantics. Native root and PTC root have different callable surfaces; do not treat a root registry listing as a complete PTC binding catalog. Keep normal file, URL, hashline, REPL and native delegation behavior testable as distinct paths.
- Migrate each Super adapter's create, restore and `createFromData` ownership to target SessionData and AgentFactory contracts. Preserve supported fork behavior; where a foreign runtime cannot safely fork, reject explicitly rather than inventing support or reconstructing foreign sessions from DSH transcript. Publish in upstream-required order; handle failure, event persistence, close/disposal, lazy child startup, model and permission state. Avoid simultaneous old persistence writers and new data ownership.
- Update only the affected world compositions, picker integration, client RPCs, slot use and host interfaces. Test cross-world routing, transport, authentication and isolation. Preserve existing per-runtime and packaging decisions, including independent Better and Super installation and Pi runtime's explicit unpinned exception.
- Account for one-way persistence changes where applicable. Back up isolated test data before testing any migration; never perform a production data migration, restart or shutdown without separate explicit authorization.

## Acceptance

1. Review target source and every applicable guide with a recorded rationale for relevant and excluded surfaces. Complete LSP definition/reference and AST structural checks before implementation, or record specific tooling limitations.
2. Use failing behavior tests followed by implementation and focused regression tests, including native delegation and removed URI, native/PTC tool roots, nested calls, model catalog, picker, SessionData creation/restore/fork and failed setup recovery. Confirm model-visible descriptions and errors, not just types or boot.
3. Clean only verified disposable build artifacts, preserving existing work and user data; build source and both installable tarballs against the same real target. Exercise native `dsh plugin --profile <p> add` with each independently installed bundle and verify no duplicate host modules.
4. Validate the delivered pair on the established isolated local test line and dev3. Exercise each affected runtime create → prompt → resume, plus fork and lifecycle/error cases; test Web interactions and cross-world transport. Keep the test line available for user review and write evidence under `docs/test-reports/`.
5. No release, commit, tag or push before the repository's separate acceptance and explicit release gates. Report untested surfaces and blockers honestly; builds, mocks and mount probes alone do not satisfy behavior acceptance.
