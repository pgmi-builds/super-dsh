# Better failover — DSH 0.2.3-alpha.2 native contract investigation

## Status: RED; implementation blocked by native retry contract

No production fix is claimed. Only a scoped native regression/diagnostic test was added. No upstream source, failover source, package versions, generated artifacts, production configuration, or remote systems were changed. No build, commit or publish was performed.

## Baseline and inspection

- Initial `git status --short` at repository root: clean.
- Node: v26.13.1; Vitest: 4.1.11.
- Actual module resolution from `better-dsh/`: native `@deepseek-ai/dsh-agent-loop` and `@deepseek-ai/dsh-agent` both 0.2.3-alpha.2, linked to `upstream/deepseek-harness`; checkout HEAD `4b399c39a6d`.
- Read root and Better AGENTS instructions. Used runtime `cordis_inspect` for `agent/request-error`, LSP definition lookup (resolved RetryId to actual upstream source), LSP references query (returned no locations), and AST search (exactly two native failover event listeners). LSP/AST were available; the empty references result does not establish complete call-graph coverage.

## Evidence

Added `better-dsh/test/failover-native.spec.ts`: real native LLM runtime, SessionStore, SessionProjectionRegistry, SystemPrompt, ToolRuntime, native tool executor, AgentRegistry and AgentLoop. Only remote model I/O uses the upstream scripted MockAdapter. No native loop/preparation/session contracts are stubbed or patched.

1. Existing failover, native loop: primary returns AUTH, fallback should recover. The turn instead ends with UNKNOWN:

   ```text
   agent "failover-native": agent/request proposed "fallback/one" after step preparation fixed "primary/original"; use agent.model.select() before step preparation
   ```

   No fallback request is dispatched.

2. Native diagnostic without the old failover override: request-error calls `agent.model.select({ provider: 'fallback', model: 'one' })`, returns native `{ kind: 'retry' }` once. The real loop dispatches `primary/original` twice and never dispatches fallback, although `agent.model.current()` now reports fallback. Therefore replacing the request override with `model.select()` alone would produce incorrect retries, not a fix.

## Why this cannot be fixed correctly inside the authorized scope

- `upstream/deepseek-harness/packages/core/agent-loop/src/agent.ts:287–325`: preStep captures model selection, resolves the model-dependent tool set and assembles the system prompt once.
- `agent.ts:431–442`: step retains that prepared decision and assembly; each retry calls `prepareRequest(...decision.selection)`.
- `agent.ts:538–554`: request-error supports retry or terminal failure; retry simply continues that same loop.
- `agent.ts:625–629`: provider/model/effort changes at request time are rejected.
- `packages/core/agent/src/runtime-types.ts:347`: documented modelSelection is captured and retained across retries.
- `runtime-types.ts:149`: RequestErrorAction is only `{ kind: 'retry' } | undefined`; there is no public reprepare/reselect action.

A correct native extension must support model-changing retry with re-resolution of tool capabilities, prompt assembly/admission and adapter metadata, without duplicating user input or inventing another turn. Simply rereading `agent.model.current()` for prepareRequest would still reuse the primary tool set/prompt assembly and is not sufficient. Monkey-patching private loop state, bypassing validation, wrapping alternate LLM dispatch, or replaying synthetic followups would violate the requested native-contract and same-step behavior.

Turn-scoped fallback ordering, effort dropping and original-selection restoration should be implemented in the failover plugin only after that native boundary exists. They are not validated as working here. Existing waterfall-only tests cover latch bookkeeping, not native compatibility.

## Exact test commands and results

Working directory: `better-dsh/`.

```sh
./node_modules/.bin/vitest run test/failover-native.spec.ts
```

Result: **1 failed, 1 passed**, exit 1 (expected RED + passing native-contract diagnostic).

```sh
./node_modules/.bin/vitest run test/failover.spec.ts test/failover-native.spec.ts
```

Result: **1 failed, 9 passed**, exit 1. All eight pre-existing waterfall tests pass despite the native regression.

An initial `pnpm exec vitest run test/failover-native.spec.ts` invoked pnpm's dependency verification, which attempted resolution and failed because the registry has no compatible `@deepseek-ai/dsh-agent-presets`. It also revealed a test-cleanup mistake (`agent.dispose` is not public), corrected to disposal of the real AgentLoop plugin owner before the results above. Subsequent commands invoke the existing Vitest binary directly, avoiding dependency verification. Root status remained limited to the new scoped test before this report was created.

## Files added

- `better-dsh/test/failover-native.spec.ts`
- `docs/test-reports/2026-11-27-failover-alpha2-native-contract.md`

No source fix or GREEN claim. Required next decision: authorize an upstream/public native reprepare boundary, or change the requested failover semantics. Both exceed this task's failover-only edit scope.
