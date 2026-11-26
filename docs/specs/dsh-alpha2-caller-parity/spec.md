# DSH alpha.2 caller parity and 0.3.6-a delivery

## Authorized scope

The user authorized synchronized Better Dash and Super D0.3.6-a, Git commit/push, deployment to both dev2 and dev3 with actual DSH0.2.3-alpha.2 and system Node26.x. This does not authorize npm publication, PC production changes, unrelated services, or Caddy changes. Existing data, credentials, other plugins, and independent bundle/adapter choices remain intact. Cross-machine calls retain their existing paired remote identity and permissions, per explicit user direction; extending the federation protocol for source-Peer isolation is outside this deployment scope.

## Local native-world caller contract

1. Hub validates admission but must not substitute the world browser Peer for the admitted caller. Destination Peers are created through the destination native Connection service, never by passing a foreign-context Peer across realms.
2. Preserve principal, explicit interaction policy, and the relevant native source/world lifetimes. An owner with interactions none cannot open interaction events or answer interaction RPCs. Distinct callers remain isolated.
3. Revocation after admission but before HTTP body completion must prevent business dispatch, matching native peer-disposed semantics. Do not indiscriminately cancel an already-started unary operation that upstream permits to complete.
4. WebSocket closure, source revocation, destination unload, and caller mapping cleanup must be tested. Mapping identity and context effects must not be unintentionally shortened merely because one HTTP request finishes.
5. Keep genuine rc.3 compatibility through actual public native capabilities, without password/trust bypasses, fake host declarations, or protected service access.

## Delivery and acceptance

- Permanent real-native two-context parity tests must first reproduce F-001/F-002 and then pass without assertion weakening. Include passive/interactive callers, result ownership, slow request bodies, started unary completion, and cleanup.
- Run target typechecks and relevant full regression farms; build a fresh synchronized pair, verify package independence and hashes, and install using native dsh plugin --profile <p> add file:... . Every test CLI inherits its guarded DSH_HOME before installation.
- Validate the local delivered consumer, actual runtime create/prompt/resume for affected enabled lines, native login/source fences, and both target hosts. Startup or a login-page screenshot alone is not full behavioral acceptance.
- Deploy BOTH targets with supported SYSTEM Node26.x (final user instruction); shell PATH alone is insufficient. Preserve exact public trusted-host/public-url settings with no wildcard or proxy Host rewriting.
- Preserve rollback material for coherent host/profile/state recovery. Backups and logs are private and contain no published credentials.
- Record exact evidence and limitations before commit/push and final deployment completion claims.
