# BetaDash（better-dsh）工具面冒烟报告 — remote / remote_transfer / dvc 设备

- 日期：2026-12-12（Asia/Hong_Kong）
- 会话环境：PC 测试线 Web GUI（`https://test.pc.internal.test/`），DSH 0.3.0-rc1 装线；approval 策略 = **never ask**（本轮全程无审批弹窗，工具调用直接执行，未触发自动拒绝）
- 口径：**冒烟**——只验证模型侧工具能否真实打到目标端、回执是否诚实、错误面是否结构化；不做全量回归（既有 971 项单测不在本轮范围）。
- 结论：**PASS（全部正向路径通过；唯一未覆盖面 = `dvc://browser` 阳性交互，原因：本机无 Chrome 可执行文件）**

## 1. 测试矩阵

| 工具面 | 调用 | 目标 | 结果 |
| --- | --- | --- | --- |
| `remote` status | 花名册枚举 | 本机 | PASS：hub / ssh / docker / incus / pty 五类目标全列出 |
| `remote` exec（oneshot） | `hostname; uname -srm` | `ssh:dev3` | PASS：exit 0，runner `superd-run 0.3.1-d` |
| `remote` exec（oneshot） | `cat /etc/os-release \| head -2` | `docker:corti` | 首次 exit 143（见 §3.1），重试及后续 3 次均 PASS |
| `remote` exec（默认 PTY） | `cd /tmp; export SD_TOOL_TEST=alive` | `ssh:dev3` | PASS：cwd `/tmp`、env delta `+SD_TOOL_TEST` |
| `remote` exec（PTY 复用） | `echo $SD_TOOL_TEST; pwd` | `ssh:dev3`（同 PTY `pty-1yau`） | PASS：`alive` + `/tmp`，证明 cwd/env 跨调用存活 |
| `remote` exec（hub 目标） | `echo via=dashr-remote` | `hub:468z` | PASS：runner=`hub-lease`（跨包集成：better remote → superd hub exec lane） |
| `remote_transfer` copy | 本地 `/tmp` 单文件 → `ssh:dev3` → 回传 | ssh:dev3 | PASS：往返 SHA-256 一致（`420905f4…`），`cmp` identical |
| `remote_transfer` copy（负例） | 不存在的源文件 | ssh:dev3 | PASS：`ok:false` + 完整 receipt（route `scp`、exit 255、原生 stderr）|
| `dvc://ast_grep` | 结构模式搜索 + `includeMeta` | 仓内 `better-dsh/src/url-schemes/tools/read.ts` | PASS：命中 `export function …($$$A): $R { $$$B }`，meta 变量 `F/A/R/B` 完整返回 |
| `dvc://ast_edit` | dryRun 预览 | `/tmp` fixture | PASS：`applied:false`，before/after 差异结构化 |
| `dvc://ast_edit` | 实际写入 | 同上 | PASS：`applied:true`，落盘内容正确 |
| `dvc://lsp` | `{"action":"status"}` | 仓 | PASS：`{ok:true, gate:"unasked"}`（LSP 默认关，符合 gate 设计） |
| `dvc://browser` | `{"action":"open","url":"about:blank"}` | 本机 | **仅错误路径 PASS**：结构化报错 `Chrome executable not found at /usr/bin/google-chrome-stable`（见 §4） |
| hashline `read`/`edit` | 锚点读 + 单行改写 | `/tmp` fixture | PASS：1/1 应用，并回带 LSP/AST 提醒 surface（`write dvc://lsp {"action":"on"}` 等，9 次剩余） |
| `llm_completion` | one-shot `Reply with exactly: pong` | 默认 provider | PASS：`pong` |

## 2. 关键证据（截断）

```
remote exec ssh:dev3 (oneshot)
  dev3-host / Linux 7.0.0-38-generic x86_64 / pwd=/home/u1
  [runner superd-run 0.3.1-d.b596 (x86_64-unknown-linux-musl) · exit 0 · 0.1s]

remote exec ssh:dev3 (pty, 第二次调用)
  env=alive / /tmp
  [pty:pty-1yau · conn ssh:dev3 · cwd /tmp · env +OLDPWD,+SD_TOOL_TEST ~PWD · exit 0]

remote exec hub:468z (oneshot)
  via=dashr-remote / dev3-host
  [runner hub-lease (peer bash -lc, peer Node supervision) · exit 0 · 0.0s]

remote_transfer copy
  copy /tmp/... → ssh:dev3:/tmp/... · route scp · exits [0] · verification native-exit-only · 1.6s
  回传后 sha256 均 420905f4cddda43e29d9823ce028717dffd36d7aaf2a3cb281328e91d6f8c326，cmp identical
```

## 3. 观察

### 3.1 `docker:corti` 首次 exec 返回 143（一次性，未复现）

- 现场：本轮第一条 docker 目标命令 `cat /etc/os-release | head -2`，0.1s 后 `exit 143`（SIGTERM）、零输出。
- 复现尝试：同命令原样重试 → exit 0 正常；随后 `echo hi; uname -s`、`true; echo finish-ok`、同命令第 3 次，均 exit 0。
- 判断：**一次性瞬态**（首次接触容器时的 exec 预热/终止），不构成缺陷；但 143 而非显式错误码，排障时容易被误读为「命令被杀」。建议后续观察是否与 `docker exec` 冷启动有关，本轮不追（冒烟口径）。

### 3.2 ast_grep / ast_edit 是严格结构匹配，不是文本搜索

- `export function $F`、`export function $F($$$A) { $$$B }` 对带返回类型的同文件函数均 **0 命中**；补全签名 `export function $F($$$A): $R { $$$B }` 后命中。
- 不是缺陷（ast-grep 节点级语义），但属于**模型可感知 surface**：模式写不全时静默 0 命中，容易误判「代码不存在」。若后续要优化，可在 0 命中且 `filesSearched>0` 时附一句「结构模式可能过窄」的提示。

### 3.3 ast_edit 输出路径形态

- 对绝对路径 `/tmp/...` 的改动，`changes[].path` 回报为 `../../../../tmp/...`（相对 session cwd 的形态）。功能无碍，属显示层小瑕疵。

### 3.4 remote_transfer 校验层级诚实

- SSH 原生 CLI 路由回执明确写 `verification: native-exit-only`，未冒充哈希校验；哈希核对需自行 oneshot digest（本轮已做，往返一致）。

## 4. 缺口：browser 设备阳性路径无法验证

- 本机现状：`/usr/bin/google-chrome-stable` 不存在，`DASHR_BROWSER_BIN` 未注入本会话进程，`~/.cache` 下只有 chrome-for-testing 的 profile 残留目录、无 chrome 二进制。
- 因此 `dvc://browser` 的 open/run/close 只验证了**结构化错误路径**（错误码与修复指引正确、无崩溃），阳性交互（goto/type/click/evaluate）**本轮未覆盖**。
- 处置建议：需要覆盖时，给会话进程注入 `DASHR_BROWSER_BIN=<chrome-for-testing>/chrome-linux64/chrome`，或临时在 open args 里传 `executablePath`。

## 5. 结论

Better Dash 工具面在 never-ask 策略下工作正常：remote（oneshot/PTY/hub 目标）、remote_transfer（正向 + 失败回执）、dvc ast/lsp 设备、hashline 锚点编辑与 `llm_completion` 均按文档行为返回；唯一未覆盖面是 browser 的阳性路径（宿主无 Chrome 二进制，属环境缺口而非代码缺陷）。
