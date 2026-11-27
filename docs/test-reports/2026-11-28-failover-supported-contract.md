# Better failover — current supported native contract

## Result

**Blocked at the native same-step recovery boundary; no supported plugin-only fix was found.** The existing Better failover still fails its real native-loop regression on DSH `0.2.3-alpha.2`. Changing the plugin to call `agent.model.select()` during request recovery would retry the original model and retain a pending choice for a future step; it would not recover the failed request.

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

The investigation therefore leaves the regression visibly RED and reports the native prerequisite. It does not introduce a misleading GREEN test, silently disable configured failover, or replace the failure with an unsupported alternate dispatch path.
