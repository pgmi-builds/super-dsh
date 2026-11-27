# Pi local CLI adapter

`agent-pi` runs the operator's installed `pi --mode rpc` and bridges its native
session events into DSH. The JSONL transport is shared with the OMP CLI adapter;
Pi-specific code handles readiness, event projection and native-file resume.
Install Pi separately and make `pi` available on the host's PATH. `PI_BINARY`
can select an explicit executable. No Pi SDK or CLI is installed with Super.

The current CLI contract is verified against Pi 1.4.0: responses are correlated
by request ID, `get_state` confirms readiness, and `agent_settled` ends a run
after automatic recovery and queued work. Extension-consumed inputs also finish
without requiring a run event. Failed commands and child exits surface errors.

New chat drafts, cold listing and history reads create no native session. A
short-lived `--no-session` RPC process supplies the authenticated model catalog.
The live child starts on the first prompt; resume opens the recorded native
file using `--session`. The owner closes its child on teardown.

Pi retains its native `~/.pi` home, credentials, settings, extensions and
transcripts. DSH logs and the session-file mapping live in `agents/pi/` under
the DSH home. Permissions select a launch toolset and are resolved when the
child starts, including for resumed sessions; Pi does not offer DSH's per-action
approval channel or a live sandbox change.

The previous in-process adapter is now the optional `pi-sdk` component. Before
either world boots, a legacy `agents/pi` home with an SDK mapping is atomically
moved to `agents/pi-sdk`; the CLI receives a separate home. A conflicting SDK
home is reported without overwriting either tree. Native Pi files stay put.

Build and consumer acceptance use `node super-dsh/scripts/pack.mjs` and
`super-dsh/test/start-4999.sh`. Unit tests run with `node --test test/*.test.mjs`
after the pack build. See [the split specification](../../docs/specs/pi-runtime-split/spec.md).
