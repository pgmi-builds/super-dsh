# BetaDash (better-dsh) tool-surface smoke report — remote / remote_transfer / dvc / hashline

- Date: 2026-12-13 (Asia/Hong_Kong)
- Session: PC test-line Web GUI (`https://test.pc.internal.test/`), DSH 0.3.0-rc1 install line, worktree `dsh-030-rc1`
- Approval policy: **never ask** — no approval prompt appeared and no call was auto-rejected; every call below executed directly.
- Scope: **smoke** — confirms the model-side tools actually reach each target and that receipts/errors are honest. Not a full regression (the existing unit-test suites are out of scope).
- Verdict: **PASS** for all exercised positive and negative paths, now including `dvc://browser` positive interaction (launched via `executablePath`). The only environment note left is that this host has no default Chrome at `/usr/bin/google-chrome-stable`.

## 1. Test matrix

| Surface | Call | Target | Result |
| --- | --- | --- | --- |
| `remote` status | roster enumeration | local | PASS: hub / ssh / docker / incus / pty targets all listed |
| `remote` exec (oneshot) | `hostname; uname -srm; whoami; pwd` | `ssh:dev3` | PASS: exit 0, `superd-run 0.3.1-d.b596` runner |
| `remote` exec (oneshot) | `hostname; head -2 /etc/os-release; whoami` | `docker:corti` | PASS: exit 0, Debian 13 (trixie), root |
| `remote` exec (oneshot) | `hostname; echo via=betadash-remote` | `hub:468z` | PASS: runner `hub-lease` (better remote → SuperD Hub exec lane) |
| `remote` exec (default PTY) | `cd /tmp && export SD_TOOL_TEST=alive && pwd` | `ssh:dev3` | PASS: `cwd:/tmp`, env delta `+OLDPWD,+SD_TOOL_TEST ~PWD` |
| `remote` exec (PTY reuse) | `echo env=$SD_TOOL_TEST; pwd` | `ssh:dev3` (same `pty-p1m9`) | PASS: `env=alive`, `/tmp` — cwd/env survived across calls |
| `remote_transfer` copy | local `/tmp` file → `ssh:dev3` → back | `ssh:dev3` | PASS: route `scp`, exits `[0]`, `verification: native-exit-only` |
| `remote_transfer` copy (negative) | non-existent source file | `ssh:dev3` | PASS: structured `ok:false`, route `scp`, exit 255, native `scp: stat local …` stderr |
| `dvc://ast_grep` | structural pattern + `includeMeta` | `better-dsh/src/url-schemes/tools/read.ts` | PASS: 1 match, meta vars `F/A/R/B` returned |
| `dvc://ast_edit` | dryRun preview | `/tmp/ast-smoke-20261213.ts` | PASS: `applied:false`, structured before/after |
| `dvc://ast_edit` | actual write | same fixture | PASS: `applied:true`, file content verified |
| `dvc://lsp` | `{"action":"status"}` | repo | PASS: `{ok:true, gate:"unasked"}` (LSP off by default, as designed) |
| `dvc://browser` | `open` (bad default path), then `open`/`run`/`close` with `executablePath` → Playwright Chromium | local | PASS: structured `Chrome executable not found …` first; then positive `open`/`evaluate`/`goto`+`type`+`click`/`close` all OK |
| `dvc://ast_grep` | malformed JSON payload | repo | PASS: structured `DVC_BAD_ARGS` error |
| hashline `read`/`edit` | anchor read + single-line rewrite | `/tmp/hashline-smoke-20261213.md` | PASS: 1/1 edit applied, content verified |
| `llm_completion` | one-shot `Reply with exactly: pong` | default provider | PASS (default budget): `pong` |

## 2. Key evidence (truncated)

```
remote status
  hub:468z (dev3-test-4998)
  ssh: github.com, dev2, dev3, mac, dev1, 192.0.2.1, dev4, ctr-1
  docker: corti (running), corti-previous-d8ebd00cf436-2f116247 (exited)
  incus: ctr-1/ctr-2/... (6 entries), pty: none

remote exec ssh:dev3 (oneshot)
  dev3-host / Linux 7.0.0-38-generic x86_64 / u1 / /home/u1
  [runner superd-run 0.3.1-d.b596 (x86_64-unknown-linux-musl) · exit 0 · 0.2s]

remote exec docker:corti (oneshot)
  container-host / Debian GNU/Linux 13 (trixie) / root
  [runner superd-run 0.3.1-d.b596 · exit 0 · 0.1s]

remote exec hub:468z (oneshot)
  dev3-host / via=betadash-remote
  [runner hub-lease (peer bash -lc, peer Node supervision) · exit 0 · 0.0s]

remote exec ssh:dev3 (PTY, second call)
  env=alive / /tmp
  [pty:pty-p1m9 · conn ssh:dev3 · cwd /tmp · env +OLDPWD,+SD_TOOL_TEST ~PWD · exit 0]

remote_transfer copy
  /tmp/betadash-smoke-20261213.txt → ssh:dev3:/tmp/... · route scp · exits [0]
  verification native-exit-only
  local sha256  = 3ec55441e8a82c98ade6644c4d00747bf1a7b1a409c01cb0e48d3e5dce1d7fa9
  remote sha256 = 3ec55441e8a82c98ade6644c4d00747bf1a7b1a409c01cb0e48d3e5dce1d7fa9
  copy-back → /tmp/betadash-smoke-return-20261213.txt, cmp identical

remote_transfer negative
  {"ok":false,"route":"scp","exits":[255],
   "stderr":["scp: stat local \"/tmp/…\": No such file or directory"],
   "verification":"native-exit-only","reason":"non-zero-exit"}

dvc ast_edit (write)
  applied:true, changes[0].path ../../../../../../tmp/ast-smoke-20261213.ts
  file now: export function greet(name: string): string {
               // touched by smoke test
               return `hello, ${name}`
             }
dvc browser (positive; executablePath=/home/u1/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome)
  open  → {"ok":true,"title":"betadash-smoke"}
  run   → {"ok":true,"result":"hello-betadash"}   # evaluate
  run   → {"ok":true,"title":"typed-ok"}          # goto + type + click
  close → {"ok":true}
```

## 3. Observations

1. **`ast_edit` path display is cwd-relative by design**: for an absolute `/tmp/...` target, `changes[].path` reports `../../../../../../tmp/...` (relative to session cwd, six levels here). The adapter deliberately re-owns reported paths to cwd-relative POSIX display paths; for out-of-tree targets that reads awkwardly. Cosmetic papercut, not a correctness issue.
2. **`remote_transfer` verification tier is honest**: SSH native route reports `verification: native-exit-only`; passing `verify:false` is rejected with a clear message that hash verification is a Hub/local staged-lane feature. Round-trip SHA-256 was confirmed externally via `sha256sum`/`cmp`. Papercut: `verify:false` semantically means "no independent check", which is exactly what native routes do — accepting it as a no-op would have saved a retry (hit live in this run).
3. **PTY reuse works exactly as documented**: cwd and exported env persist across dispatches on `pty-p1m9`.
4. **`dvc://ast_grep` needs a complete structural pattern**: `export function $F($$$A): $R { $$$B }` matched, but the earlier lesson stands — an incomplete signature returns silent 0 hits (ast-grep node semantics, not a defect).
5. **`llm_completion` maxTokens nuance**: with an explicit low ceiling (16 and 128) the call returned `ok:false, error: "output reached its maxTokens ceiling"`; default budget and `maxTokens:512` both returned `pong`. Explicit tiny budgets are consumed by reasoning tokens before the visible answer, so prefer omitting `maxTokens` or giving a comfortable one.
6. **No approval friction**: under the never-ask policy every cross-host, container, hub and write call executed without a prompt or auto-rejection.

## 4. Browser device: positive path covered via `executablePath`

- No default Chrome on the host: `/usr/bin/google-chrome-stable` absent, `DASHR_BROWSER_BIN` unset, `~/.cache/google-chrome-for-testing-headless/` holds only `scoped_dir*` leftovers. A Playwright Chromium does exist at `/home/u1/.cache/ms-playwright/chromium-1248/chrome-linux64/chrome`.
- The device's documented remediation (pass `executablePath` in `open` args) was validated end-to-end: `open` on a `data:` URL returned `{ok,url,title}`, `run` evaluated DOM state (`hello-betadash`), `run` with `goto`+`type`+`click` produced `title=typed-ok`, and `close` returned `{ok:true}`. The default-path failure remains a host-environment note, not a device defect.

## 5. Conclusion

BetaDash's tool surface behaved to contract under the never-ask policy: `remote` (oneshot / PTY / hub target), `remote_transfer` (positive round-trip plus structured failure), `dvc` ast/lsp/browser devices (browser positive path included via `executablePath`), hashline anchored read/edit, and `llm_completion` all returned honest results. No functional defects observed; remaining items are papercuts/observations only (§3).
