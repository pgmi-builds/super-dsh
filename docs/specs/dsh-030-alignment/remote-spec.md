# DSH 0.3 alignment: Remote first — draft design

Status: draft for review; no RC1 runtime or delivery validation has been performed.

## Purpose and scope

Preserve Better Dash's `remote` and `remote_transfer` tools while aligning to DSH `0.3.0-rc.1`, the newest available target identified in the breakpoint inventory. Preserve both standalone Better delivery and the generated Super hub-private Remote closure. The two products remain independent and production is not modified.

The target still supports `agent/created`, scoped tool registration and jobs, but target root-registry behavior, host selection and cancellation need explicit verification. Keep existing SSH, Docker, Incus, Hub, process, PTY, file-transfer and job semantics unless a tested incompatibility requires a narrowly documented adjustment. This is an initial slice of the larger alignment, not a claim that the remaining Better or Super features are already compatible.

## Approaches

1. Replace Remote with DSH execution-host tools. Rejected: Remote includes independent target discovery, Hub, transfers and persistent PTY semantics not demonstrated equivalent upstream.
2. Preserve its owned engine and migrate only the DSH-facing registration and execution contracts. Recommended: preserves the requested feature and limits upstream coupling; real native and PTC host tests are still required.
3. Keep current code untouched and bump versions. Rejected: same-scope collision detection depends on root-registry visibility, tests use removed `schemas()`, and foreground cancellation is not forwarded.

## Design

- Preserve agent-scoped registration of both tools and their teardown as one owned pair. On an expected existing same-scope name, do not mistake a PTC root's restricted model-visible list for the scoped registration set. A partial registration must roll back, while unexpected registration errors remain visible. RC1 exposes neither an own-scope lookup nor a structured duplicate error: do not assume a stable public discriminator exists. Evaluate the alternatives against the actual target contract, including the reliability limits of any version-specific error-text check; document the selected failure behavior and prove it for native root, PTC root and absent root.
- Assess and apply the target's execution-host declaration matching the tools' explicit `target`/endpoint arguments; verify behavior under local and non-local selected hosts. Do not treat Better's explicit target as the current host or silently route commands to an unintended machine.
- Make foreground operations observe caller cancellation and settle owned work; preserve explicitly handed-off background job and PTY ownership. Do not allow cancellation of the originating tool call to terminate an already accepted independent job. Enforce existing remote process safety and teardown invariants; do not use host-wide process sweeps.
- Migrate the Remote test harness from removed `schemas()` to actual RC1 surfaces: native root enumeration and real PTC binding/program invocation. Never use PTC root `getAll()` as a list of all bindings. Follow existing delivery pack generation rather than manually editing generated Super closure.
- Keep existing credentials, isolation, explicit target choice, error receipts, fallbacks and helper-binary behavior. No test may read or write production DSH/Super homes or restart production services.

## Acceptance

1. Complete target API definition/reference and structural analysis; record exact RC1 source and installed artifact identity. Where behavior is uncertain, create a reproducing test against real host packages before changing code.
2. Test tool pair registration, duplicate/collision handling, rollback and unload under native, PTC and no-root situations; test selected-host behavior and a real PTC program binding.
3. Test foreground cancellation with owned process cleanup, background job cancellation and handoff, PTY reuse, exec and transfer error receipts, and independently installed Better with and without Super transport. Preserve user-visible tool schemas and recovery instructions.
4. Build both package tarballs from the same RC1 source and host modules. Install by native `dsh plugin --profile <p> add` in isolated homes; exercise actual Remote/transfer operations and true model-visible surfaces locally, then the same delivery artifact on dev3. Keep the test line available and record exact environment, limitations and results under `docs/test-reports/`.
5. Respect the overall migration's interdependencies: if other incompatible package components prevent RC1 startup, record that honestly and resolve them in their own subsequent slice. A mock-only test or a pre-RC1 pass is not an RC1 acceptance. No publish, commit or production restart is authorized by this design.
