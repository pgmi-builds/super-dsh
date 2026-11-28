# Failed-turn provider recovery acceptance — 2026-11-28

The approved new-turn recovery is implemented and accepted on the local 4999
consumer line. A real Kimi quota failure ends its native turn; GLM 5.3 then
prepares a fresh turn in the same Session, receives the original task and recovery
notice, executes a real tool and completes. Cold restart and continuation also pass.

## Scope and delivery

- Implementation branch: `codex/failover-new-turn`; starting commit `3c89074b`.
- Upstream source: `4b399c39a6d1479cd84ca591b4d7c88e24d38a96`, native packages
  `0.2.3-alpha.2`. This change does not edit upstream source.
- Local candidate: both independent packages `0.3.6-d.local.1`, built by
  `node super-dsh/scripts/pack.mjs`. This suffix is a local candidate identifier,
  not a claim that an additional public registry letter was published.
- Both packages installed through native `dsh plugin --profile superd-pub add
  file:...` into the retained test home. The existing launcher starts 4999.
- Test URL: `https://test.pc.internal.test/` (local mapping in AGENTS.local.md).
  Test line remains running. No remote Hub instance, dev3 install, production
  home/listener change, commit, push or npm publication was performed for this task.

| Tarball | Compressed bytes | SHA-256 |
| --- | ---: | --- |
| better-dsh-0.3.6-d.local.1.tgz | 6,178,867 | c1dfb6d97779ab32cec9b105ba113091e39ce38767740a52f176dc8cedfeec12 |
| super-dsh-0.3.6-d.local.1.tgz | 1,885,345 | 475ba0ea56f0ada611a0c263d0e19e0ebb446e65c289372a7eab664f8d7dd180 |

## Implemented behavior

`agent/request-error` lets permanent account/auth failures terminate promptly when
an alternative exists. `agent/error` records an eligible failure; `turn/end:error`
and `agent/status:idle` establish the handoff. Under public `runMaintenance`, the
plugin validates and selects the fallback, injects an owned runtime notice and
sends an empty `retry` message through `followup`. No prepared request is rewritten.

Native preparation consequently resolves the new model's configuration, tools and
system prompt. Fallback reasoning effort is not inherited from the failed model.
The selection stays on the fallback throughout its tool continuation steps, then
returns to the original full selection for the next human task. New manual choices
and pending human input take precedence. Generated source metadata bounds the
logical chain to the existing two fallback settings, including across plugin reload.

The provider-wire notice explicitly identifies itself as runtime context, says the
previous provider/model and normalized error code, and instructs continuation of
the original task. It does not impersonate a human, fabricate a tool result or
copy raw account-bearing provider errors. The empty trigger renders through the
native continuation UI rather than creating another human prompt bubble.

## Real Kimi → GLM observations

Primary: test-only `kimi-failover/kimi-k2.6`, Moonshot's existing configured Kimi
endpoint and account. Fallback: exactly `zai-plan/glm-5.3`, with the second slot
empty. Credentials were reused privately and were not copied to source or report.

The actual endpoint returned **HTTP 429**, type
`exceeded_current_quota_error`, indicating insufficient account balance. Native
DSH normalized it to **QUOTA**. This is an observed provider response, not a
synthetic failure. Raw account identifiers are intentionally omitted here.

Session: `session-3f5eaa8f-d3d2-4d41-952a-94ba364beab3`.

| Native turn | Trigger and route | Observed result |
| --- | --- | --- |
| 1 | Human task; Kimi K2.6 | `turn/end:error`, `QUOTA` |
| 2 | Empty automatic retry; GLM 5.3 | Two steps; real `superd-hub {action: agents}` call/result, then `FAILOVER-GLM-OK cobalt-failover-2811`; completed |
| 3 | After service restart and browser reload, human asks for remembered marker; Kimi K2.6 | `turn/end:error`, `QUOTA` |
| 4 | Empty automatic retry; GLM 5.3 | `cobalt-failover-2811`; completed without tools |

Durable events verify:

- Exactly **two human messages, two owned notices and two empty automatic retry
  messages** across the two tasks; no duplicated human task.
- Request headers at seq 15/33 and 52/68 switch Kimi → GLM. Native model defaults
  change from Kimi `maxTokens:32768` to GLM `maxTokens:131072`, showing fresh
  preparation rather than only a changed model name.
- Every successful assistant message is attributed to `zai-plan/glm-5.3`.
  The real tool call and final answer are both in turn 2, steps 1 and 2.
- Model selections after each successful recovery restore
  `kimi-failover/kimi-k2.6`; the composer displays Kimi afterwards.
- The browser shows the failed turn, QUOTA, native continuation marker, successful
  next turn and expandable `dashr-failover` notice/tool call.
- Shared credential seed hash and saved public-cookie bytes are unchanged; after
  cold initialization, both `/` and `/api/agent-runtime` return 200 with that cookie.
  Probes taken during startup briefly saw 502/401 before initialization completed;
  the same cookie passed afterwards without being renewed.

Local-only evidence: `.scratch/failover-acceptance-sanitized.json`,
`.scratch/failover-kimi-glm-browser.png`,
`.scratch/failover-cold-resume-browser.png`. Raw event/credential files remain private
and are excluded from version control.

## Regression and review

- Maintained native-loop suite: **22 passed**, using real AgentLoop, Session,
  inbox, projections and tools; only external provider I/O is scripted.
- RED/GREEN evidence includes old request-rewrite failures plus regressions for
  manual selection, reload, maintenance contention, cancellation and unload.
- Host and client TypeScript checks: passed. Canonical build/package-pair checks:
  passed. Root orchestration contracts: **49 passed**.
- Full Better regression: initial run **993 passed, 9 skipped, 6 failed**
  (100 files / 1,008 tests). All six failures were confined to the browser-device
  file because the command omitted the existing Chrome executable override.
  Re-running that file with `DASHR_BROWSER_BIN` passed **10/10**; combined coverage
  is **999 passed, 9 skipped**, with no unresolved failure. No product code changed
  to accommodate the test environment.
- Whitespace and changed-file credential/local-fact scans: passed.
- Independent review findings about maintenance ownership, active fallback unload,
  admitted input, reused headers and manual choices were fixed and covered by
  regressions. Final production-diff review reported no remaining material issue.
- The pre-existing untracked `test/failover-native.spec.ts` remains unchanged and
  is excluded from this run: it characterizes the superseded same-step contract.
  The maintained `test/failover.spec.ts` asserts the approved new-turn contract.

## Explicit limits

- A configured unbounded native retry policy for transient failures still retries
  indefinitely; recovery starts only once the native turn actually ends in error.
  Permanent account/auth errors with a fallback bypass futile native repeats.
- If another owner occupies Agent maintenance during the handoff, recovery yields
  and leaves the native error visible. It does not schedule background retries
  that could revive work after cancellation of that other owner.
- A preparation failure before the original human task is admitted remains a
  native error; automatic continuation must not run without the task.
- An unload aborts owned pending work. It preserves an already running fallback
  turn's selection; subsequent reinstatement/new human input can restore primary.
- This is live-session continuation, not crash-atomic job recovery. Process failure
  during the handoff is not claimed to replay that handoff automatically.

Design: [spec](../specs/failover-new-turn/spec.md). Implementation tasks:
[plan](../superpowers/plans/2026-11-28-failover-new-turn.md).
