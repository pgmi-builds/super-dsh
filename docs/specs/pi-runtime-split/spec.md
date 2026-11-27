# Pi local CLI and fetched SDK adapters

The existing Pi SDK adapter becomes the optional `pi-sdk` runtime. The primary
`pi` runtime launches the operator's installed `pi --mode rpc`, as OMP's primary
adapter launches its installed CLI. Both preserve Pi's native home and persist
DSH-side logs and identity maps in their own world homes.

## Delivery and lifecycle

- Super ships compiled adapter code, not Pi SDK sources or its dependency tree.
- `pi-sdk` fetches the official npm package without a version pin before its first real prompt. A
  separate prewarm command uses the same implementation. Boot, listing, replay
  and unsubmitted drafts do not download the SDK.
- Fetches resolve the bare official npm package, disable installation scripts, validate
  the installed entry, write readiness last and retain actionable failure logs.
- `pi` resolves the installed CLI through PATH (with an explicit executable
  override) and fails clearly when unavailable. It never installs a CLI.
- Native transcript files remain under Pi's native home. DSH homes are
  `agents/pi` and `agents/pi-sdk`; existing Pi session mappings must remain
  usable and must not be silently reassigned to a different backend.
- A CLI catalog query is ephemeral and uses `--no-session`; live CLI sessions
  start only when a real prompt needs them. Resume targets the mapped native
  file. Disposing the owner closes its own child and pending requests.
- Event translation follows the installed CLI's documented completion boundary,
  including automatic retry/compaction, rather than ending DSH turns early.

## Verification

Exercise transport framing, correlated requests, failed commands, process exits,
lazy startup, native-file resume, fetch idempotence/failure and independent
world identity. Verify the actual tarball contains both adapter exports but no
Pi SDK payload. Accept create/prompt/resume on the 4999 consumer line;
keep the web line available and record any unmet prerequisites explicitly.

The sidebar change reserves the native pin's width plus a visible gap while
retaining the selector's existing scroll-invariant placement. The linked
failover report is investigated separately against supported native contracts.

## 2026-11-28 release refinement

The user explicitly removed Pi SDK's version pin. No SDK runtime manifest or
lock ships in the pack. A fresh fetch or repair resolves npm's current official
package; the marker records the observed version. Each install uses a fresh physical generation so npm repairs damaged files and
Node cannot mix cached dependency versions. Old successful generations remain
available to existing sessions. Healthy caches remain usable without a registry
lookup on boot or each prompt. The SDK component defaults
to disabled, and the 4999 acceptance profile is restored to disabled at handoff.
