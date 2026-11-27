# Pi runtime split implementation plan

**Goal:** Offer installed Pi CLI and lazily fetched Pi SDK as separate runtimes,
and remove the embedded SDK dependency tree from the consumer package.

**Architecture:** Preserve each world's DSH log and native Pi transcript mapping.
Use documented JSONL RPC for the local CLI and the existing in-process SDK
session seam for the fetched adapter. SDK readiness belongs to the adapter's
world home, never to the installed package.

**Spec:** `docs/specs/pi-runtime-split/spec.md`.

**Constraints:** No upstream edits, production home/port changes, registry
publication or Git finalization. Existing uncommitted failover evidence stays.

- [x] Add a tested JSONL RPC transport and lazy local Pi session factory in
  `super-dsh/agent-pi/src/`; query models through an ephemeral native RPC child.
- [x] Preserve the SDK adapter in `super-dsh/agent-pi-sdk/`, adding unpinned lazy
  npm fetch, explicit prewarm, independent world identity and recovery diagnostics.
- [x] Update composite exports/files/build orchestration and packaging checks;
  remove the bundled Pi dependency and its obsolete builder/test contract.
- [x] Update runtime identity recognition, operator documentation and the
  existing-session transition behavior. Verify through LSP and TypeScript AST.
- [x] Build the synchronized package pair, run relevant tests, inspect tarball
  contents and install through the native plugin CLI on 4999. The user explicitly excluded
  preparing a remote Hub test instance for this task.
- [x] Exercise create, prompt and resume for both Pi runtimes; verify sidebar
  pin/selector spacing and leave the web test line available. Record evidence
  and any unmet acceptance requirements in `docs/test-reports/`.

The independent failover investigation and sidebar geometry adjustment may run
concurrently under the dispatching-parallel-agents skill. Integration builds
and consumer acceptance remain serialized by the main agent.

The final release refinement removes the Pi SDK version pin and shipped lock;
first fetch/repair resolves the bare official npm package and records the actual
version. The user authorized commit, push and synchronized `0.3.6-d` publication
after 4999 acceptance. SDK defaults and the final test profile remain disabled.
