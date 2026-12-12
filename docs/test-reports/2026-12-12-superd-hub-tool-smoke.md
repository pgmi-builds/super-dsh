# SuperD Hub（`superd-hub`）工具面冒烟报告 — agents / agent_status / read / exec / send / stop

- 日期：2026-12-12（Asia/Hong_Kong）
- 会话环境：PC 测试线 Web GUI（`https://test.pc.internal.test/`），hub 侧同机 mesh；approval 策略 = **never ask**（全程无审批弹窗）
- 口径：模型侧 `superd-hub` 工具六个 action 的冒烟；不断言 hub 服务端全量回归（hub 640 项单测不在本轮范围）。
- 结论：**PASS（6/6 action 均按契约返回；send 已端到端闭环——对端回复 `hub-ok` 以 followup 消息在轮末注入本会话）**

## 1. 测试矩阵

| action | 调用 | 结果 |
| --- | --- | --- |
| `agents` | 无参 | PASS：2 台 machine（`vpsx` = 本机、`468z` = dev3 测试线）、12 个 agent，全部 `ready:true / failed:false` |
| `agent_status` | `vpsx-o0a3re` | PASS：返回 session 窗口（5 行上限、alive-first）+ `collectedAt` 缓存时间 + conversationId |
| `agent_status` | `468z-w9ojuy` | PASS：跨机窗口正常；同窗口里 `[unhosted]` 与 `[hub A2A]` 会话混排、`busy/idle` 如实 |
| `read` | 扫缓冲 | PASS：`{count:0, messages:[]}`（本会话无脱机期间遗留） |
| `exec`（oneshot） | `hostname; uname -srm; whoami` @ `468z` | PASS：exit 0、40ms、`outputStats` 完整（51 bytes 全保留） |
| `exec`（pty） | `cd /tmp; export HUB_TOOL_TEST=alive` @ `468z` | PASS：`cwd:/tmp`、`reconnected:false` |
| `exec`（pty 复用） | `echo env=$HUB_TOOL_TEST; pwd` @ `468z` | PASS：`env=alive` + `/tmp`（PTY shell 状态跨 dispatch 存活） |
| `exec`（pty 负例） | `mode:"pty"` + `cwd:"/tmp"` | PASS：结构化拒绝 `E_BAD_EXEC`（提示用 `cd … && …`） |
| `send` | 向 `468z-w9ojuy` 投一条 smoke 消息（delivery=queue） | PASS：`outcome:"delivered"`、`created:true`；对端回复 `hub-ok` 已回灌本会话（见 §3.2） |
| `stop` | 对一条 idle conversation（`9qmy0c`） | PASS：`stopped:false` + `no turn was active`（不谎报取消） |

## 2. 关键证据（截断）

```
agents → vpsx(local): DSH/Antigravity/Claude/Codex/Hermes/OMP/Pi 全 ready
         468z(dev3-test-4998): DSH/Claude/Codex/OMP/Pi 全 ready

exec @468z (oneshot)
  {"exit":0,"stdout":"dev3-host\nLinux 7.0.0-38-generic x86_64\nwhoami=u1\n",
   "durationMs":40,"timedOut":false,"outcome":"exited",
   "outputStats":{"stdout":{"unit":"bytes","total":51,"retained":51,"dropped":0}}}

exec @468z (pty, 第二次)
  {"mode":"pty","output":"env=alive\n/tmp\n","exit":0,"cwd":"/tmp","reconnected":false}

exec @468z (pty + cwd)
  Error: [E_BAD_EXEC] superd-hub: exec: cwd is not supported with mode "pty" …

send → 468z-w9ojuy
  {"outcome":"delivered","messageId":"a2a-f2233650-…","conversationId":"mfnfdf",
   "created":true,"note":"reply auto-delivers as a new message in this conversation"}
  # 续证：agent_status(468z-w9ojuy) → conversationId mfnfdf / title "HUB tool smoke test [hub A2A]" / idle / lastOutput="hub-ok"
  # 回灌：轮末收到 followup 消息 `[superd-hub:a2a] kind=reply form=relay conversation=mfnfdf from=468z-w9ojuy message=a2a-76e4aee1-…`，正文即 `hub-ok`

stop → 9qmy0c
  {"stopped":false,"scope":"turn","note":"no turn was active"}
```

## 3. 观察

1. **`agent_status` 是 5 分钟扫掠缓存，不是实时态**：`collectedAt` 与新建会话的可见性有滞后——本轮 `send` 刚开的 conversation 未立即出现在窗口里（窗口 ≤5 行、alive-first）。结论与工具文档一致；把它当「对方是否空闲」的唯一依据要谨慎。
2. **`send` 端到端闭环**：receipt `delivered`（hub 完成投递）→ 对端在该 conversation 内产出 `hub-ok`（`agent_status.lastOutput` 可见）→ 我方会话在轮末收到 followup 消息，信封为 `kind=reply form=relay conversation=mfnfdf from=468z-w9ojuy`，正文 `hub-ok`。注入发生在 turn 边界而非当轮内，与工具文档「不要轮询、回复会自动到达」一致；在线期间的 `read` 扫掠为空也正确（`read` 只负责脱机缓冲）。
3. **`stop` 的负向诚实性良好**：对 idle conversation 返回 `stopped:false` + 原因，没有把「没在跑」伪装成「已取消」。
4. **PTY 模式拒绝 `cwd`** 与文档一致：PTY shell 自己持有 cwd，跨 dispatch 复用（已实证）。

## 4. 结论

`superd-hub` 六个 action 在 never-ask 策略下全部按契约工作：roster、session 窗口、脱机缓冲扫描、oneshot/PTY exec（含状态存活与参数校验）、send（投递回执 → 对端回复 → followup 回灌全部实证）、stop（真实态）。无异常项。
