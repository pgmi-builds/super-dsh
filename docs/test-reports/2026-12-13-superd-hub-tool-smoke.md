# SuperD Hub (`superd-hub`) tool-surface smoke report — agents / agent_status / read / exec / send / stop

- Date: 2026-12-13 (Asia/Hong_Kong)
- Session: PC test-line Web GUI (`https://test.pc.internal.test/`), DSH 0.3.0-rc1 install line; hub mesh same as prior runs (local `vpsx`, remote `468z` = dev3-test-4998)
- Approval policy: **never ask** — no approval prompt appeared and no call was auto-rejected.
- Scope: smoke of the six model-side `superd-hub` actions. The hub's own unit suites (640+ tests) are out of scope.
- Verdict: **PASS** — all six actions returned to contract; `send` closed end-to-end (peer replied `hub-ok`), `stop` truthfulness and the PTY `cwd` rejection both verified.

## 1. Test matrix

| action | Call | Result |
| --- | --- | --- |
| `agents` | no args | PASS: 2 machines (`vpsx` local, `468z` dev3-test-4998), 12 agents, all `ready:true / failed:false` |
| `agent_status` | `vpsx-o0a3re` | PASS: 5-row session window (alive-first), `collectedAt` cache time, `conversationId` present on A2A rows |
| `agent_status` | `468z-w9ojuy` | PASS: remote window returned; historical `[hub A2A]` rows correctly show `agentAvailable:false` |
| `read` | sweep offline buffer | PASS: `{count:0, messages:[]}` (nothing buffered while this session was down) |
| `exec` (oneshot) | `hostname; uname -srm; whoami` @ `468z` | PASS: exit 0, 43 ms, `outputStats` 44/44 bytes retained |
| `exec` (pty) | `cd /tmp && export HUB_TOOL_TEST=alive && pwd` @ `468z` | PASS: `cwd:/tmp`, `reconnected:false` |
| `exec` (pty reuse) | `echo env=$HUB_TOOL_TEST; pwd` @ `468z` | PASS: `env=alive` + `/tmp` (persistent shell state survived across dispatches) |
| `exec` (pty negative) | `mode:"pty"` + `cwd:"/tmp"` | PASS: structured `E_BAD_EXEC` refusal with `cd <dir> && …` hint |
| `send` | smoke message → `468z-w9ojuy` (delivery `queue`) | PASS: `outcome:"delivered"`, `created:true`; reply `hub-ok` received as a turn-boundary follow-up (§3.2) |
| `stop` | idle conversation `630hyh` | PASS: `stopped:false` + `no turn was active` (does not fake a cancel) |

## 2. Key evidence (truncated)

```
agents
  vpsx(local): DSH / Antigravity / Claude / Codex / Hermes / OMP / Pi — all ready
  468z(dev3-test-4998): DSH / Claude / Codex / OMP / Pi — all ready

agent_status vpsx-o0a3re
  collectedAt 1797098762400
  rows: 1a083b "superd" idle | 630hyh "Version-n synthetic check [hub A2A]" idle
        c02d29 "[unhosted]" | cb314e "dsh-030-rc1" | ceea79 "dsh-030-rc1"

agent_status 468z-w9ojuy
  rows include aneztk "Version-n synthetic check [hub A2A]" idle,
  mfnfdf "HUB tool smoke test [hub A2A]" idle (agentAvailable:false),
  8iev46 "Version-m synthetic check [hub A2A]" idle (agentAvailable:false)

read → {"count":0,"messages":[]}

exec @468z (oneshot)
  {"exit":0,"stdout":"dev3-host\nLinux 7.0.0-38-generic x86_64\nu1\n",
   "durationMs":43,"timedOut":false,"outcome":"exited",
   "outputStats":{"stdout":{"unit":"bytes","total":44,"retained":44,"dropped":0}}}

exec @468z (pty, second dispatch)
  {"mode":"pty","output":"env=alive\n/tmp\n","exit":0,"cwd":"/tmp","reconnected":false}

exec @468z (pty + cwd)
  Error: [E_BAD_EXEC] superd-hub: exec: cwd is not supported with mode "pty" — …

send → 468z-w9ojuy
  {"outcome":"delivered","messageId":"a2a-26971dc7-53cf-4a60-9cc9-765adf19bf70",
   "conversationId":"kdg9a8","sessionId":"session-0c391bb4-2f20-4113-8439-d080a28cb861",
   "created":true,"note":"reply auto-delivers as a new message in this conversation"}
   # follow-up (turn boundary): [superd-hub:a2a] kind=reply form=relay
   #   conversation=kdg9a8 from=468z-w9ojuy message=a2a-115120e4-48e7-4d29-b48a-46e9ec0249cf
   #   body: hub-ok

stop → 630hyh
  {"stopped":false,"scope":"turn","note":"no turn was active"}
```

## 3. Observations

1. **`agent_status` is a 5-minute sweep cache, not live state.** `collectedAt` stayed `1797098763030` across repeated queries inside this turn, and the conversation just created by `send` (`kdg9a8`) had not yet entered the ≤5-row, alive-first window. This matches the tool documentation; treat it as a coarse signal, not proof that a peer is idle.
2. **`send` closed end-to-end.** The hub returned `outcome:"delivered"` with `created:true` and a concrete `conversationId`/`sessionId`; the peer (`468z-w9ojuy`) answered `hub-ok`, and the reply landed in this session as a turn-boundary follow-up with the envelope `[superd-hub:a2a] kind=reply form=relay conversation=kdg9a8 from=468z-w9ojuy message=a2a-115120e4-48e7-4d29-b48a-46e9ec0249cf` — the same shape as the 2026-12-12 run. Injection happens at a turn boundary, not mid-turn, consistent with the `send` contract.
3. **`stop` is honest about nothing-to-cancel**: an idle conversation yields `stopped:false` with a reason instead of a fake success.
4. **PTY contract**: `mode:"pty"` rejects `cwd` (the persistent shell owns its directory) and the shell's cwd/env persist across dispatches (`/tmp`, `HUB_TOOL_TEST=alive`).
5. **Historical sessions** in `agent_status` (`[unhosted]`, older `[hub A2A]` conversations) legitimately report `agentAvailable:false`; this is a property of the session, not a roster failure — the `agents` roster itself showed every agent `ready:true`.

## 4. Conclusion

`superd-hub`'s six actions all behaved to contract under the never-ask policy: roster enumeration, session-window caching, offline-buffer sweep, oneshot/PTY exec (including state persistence and parameter validation), `send` (receipt + peer `hub-ok` follow-up, end-to-end closed), and `stop` (truthful no-op on an idle conversation). No abnormal items found.
