# Better failover — current supported native contract

## Result

**Same-step transparent recovery remains blocked; a failed-turn continuation path is supported and has now been verified through public APIs.** The initial investigation below required recovery of the same failed step. The user's subsequent proposal accepts ending that turn with an error and starting an explicitly identified continuation turn on another provider. That different behavior does not require the proposed core re-preparation extension; see the follow-up evidence at the end of this report.

The existing Better failover still fails its real native-loop regression on DSH `0.2.3-alpha.2`. Changing the plugin to call `agent.model.select()` during request recovery would retry the original model and retain a pending choice for a future step; it would not recover the failed request in place. Product failover code has not yet been migrated to the new-turn path.

This investigation adds this report only. The pre-existing untracked `better-dsh/test/failover-native.spec.ts` and [2026-11-27 report](2026-11-27-failover-alpha2-native-contract.md) are preserved. No failover source, upstream source, package versions, generated package output, production homes, production listeners, or remote configuration were changed by this investigation. No commit, push, tag, or publication was performed.

## Baseline and current upstream check

- Node `v26.13.1`, Vitest `4.1.11`.
- Resolution from `better-dsh/` identifies both `@deepseek-ai/dsh-agent` and `@deepseek-ai/dsh-agent-loop` as `0.2.3-alpha.2`; package metadata and runtime entries resolve to the actual `upstream/deepseek-harness` checkout.
- Local checkout HEAD: `4b399c39a6d1479cd84ca591b4d7c88e24d38a96`.
- Read-only `git ls-remote --symref https://github.com/deepseek-ai/deepseek-harness.git HEAD` returned `refs/heads/master` and the identical commit on 2026-11-28. Thus the current published repository default branch offers no newer recovery contract than this checkout. This does not claim anything about unmerged branches or future releases.
- The upstream checkout already had an unrelated modified `pnpm-workspace.yaml`; it was not edited. Other agents are working on sibling source areas; their changes are outside this report's scope.

## Supported interfaces and observed call graph

Read root and Better AGENTS, the public Agent interface and README, the AgentLoop README, and the upstream [session model-selection migration guide](../../upstream/deepseek-harness/docs/upgrade-guide/v0.2.1-alpha.4/session-model-selection/guide.md). These sources explicitly document that a prepared step and its retries keep the captured model, and `agent.model.select()` only changes a future step's choice.

Actual TypeScript LSP queries were made using `typescript-language-server`, backed by the checkout's real TypeScript installation:

- Definition and references for `preStep`: declaration at `packages/core/agent-loop/src/agent.ts:286`, call at line 343. Incoming call hierarchy identifies `turn()` as its caller.
- Definition and references for `prepareRequest`: declaration at line 603, call at line 440. Incoming call hierarchy identifies `step()` as its caller.
- Definition of `AgentModel` resolves to actual `packages/core/agent/src/model-selection.ts`, rather than a type stub. Definition of `RequestErrorAction` resolves to `packages/core/agent/src/runtime-types.ts:149`.

The initial LSP attempt ended with a tsserver `SIGABRT`. Retrying with `maxTsServerMemory: 4096` produced the definition/reference/call-hierarchy evidence above. A repository-wide `AgentModel` references query was stopped after it stalled; that query is not claimed as coverage. Scoped method references and hierarchy queries succeeded.

An actual TypeScript compiler AST traversal extracted the complete `preStep`, `step`, and `prepareRequest` methods, the `RequestErrorAction` type alias, and exactly the two relevant Better event-listener calls. Scratch evidence is under `.scratch/failover-supported-2026-11-28/`; it is diagnostic output, not a package asset.

| Boundary | Current behavior | Consequence for failover |
| --- | --- | --- |
| `agent.ts:286–319`, `preStep()` | Reads `this.model.current()`, resolves model-dependent tools, assembles the system prompt, then dispatches `agent/pre-step` with the captured selection. | Even selecting inside `agent/pre-step` is too late to change that prepared step. |
| `agent.ts:431–443`, `step()` | Each retry calls `prepareRequest()` with the same `decision.selection` and refreshes the same assembly. | Recovery cannot make the current attempt use the newly pending model. |
| `agent.ts:538–554`, recovery | `agent/request-error` returns `retry` or delegates; retry continues the same inner loop. | There is no public branch that returns to model/tool/prompt preparation. |
| `runtime-types.ts:149` | `RequestErrorAction` is `{ kind: 'retry' } \| undefined`. | No action carries a replacement selection or requests native re-preparation. |
| `runtime-types.ts:54–71`, Model API | `current()` and `select()` concern the next step whose preparation has not begun. | Recording a fallback is supported for later steps, not transparent recovery of the failed one. |
| `agent.ts:625–630`, request validation | Rejects provider/model/effort changes after preparation. | Better's current `agent/request` override fails before fallback dispatch. |
| `runtime-types.ts:353–373`, request hook | Deprecated; existing listeners must preserve provider, model, and effort. | Moving or adding another request listener is not a supported migration. |

The supported ordinary retry works because it preserves selection, admitted tool capabilities, prompt assembly, and committed user history. Re-reading only the model would still leave the previous model's tools and prompt; dropping effort alone is also a forbidden post-preparation selection change.

## Native reproduction

Command, working directory `better-dsh/`:

```sh
./node_modules/.bin/vitest run test/failover.spec.ts test/failover-native.spec.ts
```

Result: **exit 1; 1 failed, 9 passed; 2 test files**.

- All eight existing waterfall-only tests pass. They verify latch bookkeeping, not the native preparation contract.
- The first real native-loop regression fails: primary returns `AUTH`, Better logs a fallback retry, but the loop ends the turn with `UNKNOWN` and this error:

  ```text
  agent "failover-native": agent/request proposed "fallback/one" after step preparation fixed "primary/original"; use agent.model.select() before step preparation
  ```

- The native `model.select()` diagnostic passes: after the recovery listener records fallback and returns `{ kind: 'retry' }`, the primary adapter receives both attempts, the fallback adapter receives zero, and `agent.model.current()` reports the pending fallback. This distinguishes a future-step selection change from actual failed-request recovery.

The fixture uses the real AgentRegistry, AgentLoop, SessionStore, projection registry, SystemPrompt, ToolRuntime and native executor. Only external model I/O is scripted with upstream `MockAdapter`. No native loop state or public contracts are replaced. This is native contract evidence, not tarball/dev3 acceptance; no behavior fix is being claimed or delivered for those acceptance lines.

## Precise missing boundary

Transparent failover after a request failure needs a native recovery action that re-prepares the **same logical step** with another validated model selection. The loop would need to own model-dependent tool resolution, prompt assembly/admission, adapter metadata, request attribution, old resource disposal, cancellation and durable history, while retaining the admitted user input exactly once. The action's spelling is an upstream API design decision; an invented action returned by Better would simply be ignored by the current loop.

Once that public boundary exists, Better can own ordered fallback slots, dropping inherited effort, latching through the turn, and restoring the user's original selection at the appropriate turn boundary. Current `model.select()` alone cannot deliver those semantics. Retrying a new synthetic user turn or issuing an independent model call would change the product behavior and ownership; monkey-patching private `decision`, bypassing request validation, or altering upstream source would exceed the allowed mechanism.

For the original same-step behavior, the investigation leaves the regression visibly RED and reports the native prerequisite. It does not introduce a misleading GREEN test or silently disable configured failover. The separately verified new-turn behavior below uses a different recovery contract explicitly proposed by the user.

## Follow-up: recover after the failed turn ends

The user proposed allowing A's turn to end with an error, selecting B, then
starting a new native turn with an explicit recovery context. This is feasible
using existing public APIs. The earlier conclusion that a core extension was
required must not be applied to this different behavior.

### Model selection and the browser selector

`SessionCommandController.selectModel()` validates the model and call controls,
then calls the same `agent.model.select(selected)` API. It also saves the default
selection in the background. A plugin calling `model.select()` directly must own
route validation and should not inadvertently change the user's default.

The selection applies at the next prepared model **step**, not necessarily the
next native turn. A new probe used a model-requested tool to select B: the same
turn then opened a second step and called B. Existing prepared-step retries
continued to use A. The original error message's qualification, "before step
preparation", is material; it does not explain how recovery reaches that boundary.

### Public failure and wake boundaries

The real driver emitted the following sequence:

1. `agent/error`, while the Agent still reports `running`.
2. Durable `turn/end` with reason `error`.
3. Driver containment and `agent/status` entering `idle`.

The Session Controller forwards `agent/error` as `api-session/error` and status
changes as `api-session/status`. The error does not dispose the Agent; it remains
available for later work. `agent/turn-stopping` is the normal stopping path and is
not the error-finalization hook.

Synchronous mutation from `session/event` observers is rejected by Session's
publication guard (`session append cannot reenter while another append is being
published`). Therefore a `turn/end` observer should record facts, not immediately
append a model selection or follow-up to that same Session.

The successful probe records an eligible LLM error, verifies its durable failed
turn at the subsequent idle boundary, and uses `agent.runMaintenance()` to
validate the next route, check cancellation/pending input, select B and submit
`agent.followup()` with a producer-owned recovery notice. Maintenance serializes
the handoff and replays the wake after it finishes. `followup()` durably queues
next-turn input and wakes the driver. A bare `inject()` supplies context but does
not wake an idle Agent.

The recovery notice is model-visible context with its own source kind, rather
than another human-authored prompt. The original human input remains recorded
once. New B requests and assistant replies are attributed to B and use B's freshly
prepared prompt/tool set. A's failed turn remains an error in history.

### Both requested retry policies are possible

| Policy | Verified native behavior |
| --- | --- |
| Allow A's finite retry policy to exhaust | Three A attempts with two native retry records; failed A turn; one successful B turn |
| End A early | Prepended `agent/request-error` handler returns `undefined` without delegating to `next()` or returning `retry`; one failed A attempt, no native retry records, then one successful B turn |

The second policy uses the ordinary unhandled-error termination path, rather
than manufacturing cancellation or throwing a plugin error. Listener priority
and ownership must be explicit so that unrelated recovery policies still run.
An unbounded `always` retry policy has no exhaustion boundary; it must be accounted
for when choosing between these policies.

### An existing official continuation mechanism

The native Session API already accepts empty `prompt.content` in queue mode for
eligible failed, idle Sessions. It queues an empty retry message, wakes a new
turn, retains injected context and deduplicates the request identity. Its own
tests explicitly select another model and then continue without a new human
prompt.

That API is an explicit manual-continuation policy, not an automatic provider
fallback chain. Its six allowed errors are `RATE_LIMIT`, `SERVER`, `TIMEOUT`,
`TRANSPORT`, `EMPTY_RESPONSE` and `STREAM_CLOSED`. `AUTH` and `ACCOUNT_QUOTA` are not
eligible. A general automatic failover plugin therefore needs its own clearly
identified continuation policy; it should not pretend an automatic AUTH recovery
was a manual empty-prompt request accepted by this endpoint.

### Evidence and coverage limits

- Ten throwaway mechanism probes passed against the real AgentLoop, Session,
  prompt/tool admission, model-selection and native retry services. Only provider
  I/O was scripted with the official MockAdapter.
- Probes cover event order, Session publication reentrancy, correct B preparation
  and attribution, finite retry exhaustion, early termination, non-waking inject,
  A-to-B-to-C continuation, exhausted-chain termination, user cancellation and
  model selection within a same-turn tool continuation.
- The official `empty-prompt.host.spec.ts` suite passed **4/4**, using the
  upstream's own Vitest configuration, including its source/decorator transforms.
- Actual LSP definition/reference/call-hierarchy queries and compiler AST traces
  verified follow-up/wake paths, the browser model-selection caller and the
  Session publication guard. Official HEAD still equals `4b399c39a6d`.
- Local probe source: `better-dsh/.scratch/failover-after-turn/probe.spec.ts`;
  evidence: `.scratch/failover-after-turn-2026-11-28/`. These are explicitly
  temporary investigation artifacts, not product changes or shipped tests.

Reproduction commands from the repository root, with the local probe artifacts:

```sh
better-dsh/node_modules/.bin/vitest run --root better-dsh --config "$PWD/better-dsh/.scratch/failover-after-turn/vitest.config.mjs"
```

Official continuation tests from `upstream/deepseek-harness/`:

```sh
node_modules/.bin/vitest run --project thread-safe packages/api/session-controller/tests/empty-prompt.host.spec.ts --maxWorkers 1
```

Recommended implementation path: replace Better's deprecated request-rewrite
listener with bounded failed-turn continuation. Keep fallback-chain identity
across the generated turns, avoid overriding queued human input or later manual
model choices, deduplicate recovery delivery and preserve cancellation/disposal.
Define restoration of the preferred primary model and the visible recovery notice
as product behavior. These probes establish the native mechanism; they do not
constitute installed-tarball/UI acceptance of an implemented Better fix.

## Boundary refinement: injected notice and empty automatic continuation

Step preparation is genuinely step-level. A turn's outer loop calls `preStep()`
again after a completed tool batch or accepted next-step input. The failed-request
path does not return normally to that outer loop: it either retries inside the
current step with the captured selection or throws and ends the turn. Preparing
at step granularity therefore does not imply that an extension can advance a
failed request to another step without a new turn.

A further real-loop probe selected B and queued steering inside the request-error
hook, then allowed failure to propagate. The result remained one failed turn with
one step, no B request, and pending next-step input. The previous successful
same-turn A-to-B tool-continuation probe exercises a different control-flow branch.

The user's preferred separation also works through public Agent APIs:

1. Wait for the failed turn and idle boundary, then reserve maintenance.
2. Validate/select B and inject a producer-owned one-off runtime notice.
3. Queue an empty retry trigger with automatic-failover origin and a recovery id,
   then let native wake convergence start the next turn.

The probe declares its real automatic source in the merge-extensible
`MessageSourceMap`: `kind: 'retry'`, an automatic origin and a recovery id, with no
browser `rpcId`, human principal or fabricated human text. The injected notice has
its own producer kind and `form: 'notice'`. The native UI's message strategy
already recognizes empty retry content as a `turn-trigger`; this was inspected in
source, not accepted in a running browser for a finished implementation.

The empty trigger is not an empty provider request. B receives the existing
conversation, injected notice and freshly prepared system prompt/tools. In the
probe, the original human message remained present exactly once, the wake message
had empty content, and the second turn completed on B.

Context injection is appropriate for an operational failure/switch notice. It
must not claim to be a tool result or a new human instruction. The text itself
must identify the runtime producer and report only observed failure facts. The
actual pi-ai context converter retained the notice text but dropped the source
kind and recovery-id metadata: UI/source metadata alone does not inform the model
who authored the text. The probe therefore included an explicit runtime-notice
prefix in the model-facing body.

This automatic Agent-level delivery reuses native inbox, retry-trigger and driver
mechanisms, while owning its automatic recovery policy. It differs from the
Session Controller's manual empty-prompt RPC, whose six-code eligibility excludes
AUTH/account-quota failures. Reusing that RPC unchanged would not cover the main
failover cases.

Three additional focused probes passed: failed-step transition behavior, notice
injection plus empty automatic wake including real provider-context conversion,
and native manual eligibility for SERVER versus AUTH/ACCOUNT_QUOTA. The run was
**3 passed, 10 earlier cases deliberately skipped**. Local source and configuration
are under `better-dsh/.scratch/failover-injection/`; results are under
`.scratch/failover-injection-2026-11-28/`.

## Implementation follow-through

The approved failed-turn route was subsequently implemented and accepted through
the installed tarballs, real Kimi quota -> GLM 5.3 tool execution, and a cold
restart/continuation. See [the implementation acceptance report](2026-11-28-failover-new-turn.md)
for runtime evidence, regression coverage and explicit limits. The exploratory
statements above describe the investigation phase rather than the final delivery.
