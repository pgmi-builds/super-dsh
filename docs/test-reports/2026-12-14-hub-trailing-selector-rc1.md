# Hub 行内 selector：RC1 隔离测试记录

日期：2026-12-14。用户确认 UI 测试通过，并明确要求以仓库 prerelease 形式 `0.3.7-a` 提交、推送、发布。本记录区分本轮 selector 验收与既有全量测试缺口；不代表屏幕阅读器验收或生产部署。

## 范围与交付物

- 上游参考 checkout 固定在 `dsh-v0.3.0-rc.1` / `bb6cdc38265d7e445b9ae6e18ff025cc918a9b87`；仅保留既有 `pnpm-workspace.yaml` 的本地 store/verify 两键补丁，未修改上游源码。`pnpm run clean` 后 frozen install，完整 build 10/10 gate 通过。
- Super D 将 Hub glyph 留在 `sidebar.panellist`，把 50×28px selector 放入同 id 的 `sidebar.panellist.trailing`；删除图标插槽内的绝对定位和旧测量逻辑。Hub 行 scoped CSS 覆盖原生 hover 时 `.panelTrailing` 的父级透明规则、保持 38px pin 预留，并给键盘焦点添加可见 outline。
- 同步 `0.3.7-a` 版本后，从当前源码构建互相独立的 Better/Super tarball，pair 校验通过；SHA-256：Better `054f241421e072a8c79c546436f9614931d664bd291749c474c50d05bdec69a8`，Super `32add3b05d8a2f193369d53e12c50fb25dbfa902fca79a9cb670b16e947ca137`。tarball 内 client bundle 含 selector marker 与 hover 覆盖。
- 与 npm 已发布 `0.3.6` 包逐文件对比（新版本字串归一化后）：Super 仅增删 selector-row-style/pill-geometry 的两个编译叶、改变 `client/index.js` 与 `superd-hub/lib/client/index.js`；无任何 host/adapter 文件差异。Better 无新增或删减文件，唯一运行时字节差异是 client bundle 内旧构建 worktree 绝对路径被去掉；另两份 `.d.ts` 仅 schema import 的生成拼写不同，运行时不变。六个版本 manifest/lock 改动只同步版本号。

## 真实测试线与浏览器观察

- 在独立 consumer worktree 的全新测试 home/profile 由原生 RC1 CLI `dsh plugin --profile selector-review add file:<tarball>` 安装 `0.3.7-a` pair，4999 loopback 与限定 LAN relay 启动成功。测试 profile 禁用外部 agent/Claude join，foreign HOME 指向独立 `.tests`，未触碰生产 3080/3081/home。匿名 API 返回 401，启动日志无 world/import/activate 失败。版本升级后本机浏览器重新载入，selector、38px 预留、10px pin 间距、菜单开关与原页 URL 再次确认。
- dev3 独立测试 home/profile 通过同一 RC1 CLI `plugin add file:` 分别安装 Better/Super `0.3.7-a`，双包版本读回一致；4998 测试服务 active、匿名 shell 返回 401、启动日志 0 world/import/activate 失败，交付 client bundle 内 marker/hover 样式存在。未触碰 dev3 生产 home/端口。
- 本机独立 browser-use Managed Chromium 经 `http://127.0.0.1:4999/` 的**测试专用 token** 登录；未在 Work PC Edge 进行验收。宽侧栏：Hub row 宽 258px，selector 50×28px 位于 row 内 trailing span；原生 pin 28px，与 selector 相隔 10px。Hub 行 hover 时 trailing 与 pin 的 computed opacity 均为 `1`，截图可见两者并排且无覆盖。
- 点击 selector、键盘 Space/Enter 均打开同一个 menu，当前 URL 仍为 `/`、未误开 Hub；Escape 返回 selector 焦点。键盘由 Hub 行 Tab 到 selector 时 `:focus-visible` 为真，computed outline 是 `2px solid`，截图可辨。折叠侧栏后 selector DOM 消失，重新展开后恢复。
- 活跃 Caddyfile 当前**没有**测试域名路由，公网 HTTPS 测试域名 TLS 失败；没有改 live Caddy。可从本机 loopback 或授权局域网入口访问 4999，需测试线登录。仓库文档不记录真实域名、LAN 地址或 token。

## 自动测试与残余风险

- Hub client 类型检查通过；`node --test test/client-*.test.mjs` 141/141；根包测试 49/49；漏扫与 `git diff --check` 通过。
- Hub 全量 `npm test` **未通过**：180 秒限时退出（124），已观察 680 pass、2 项 `gateway-lifecycle` 对原生 launch token 的断言失败，`spawn-world.test.mjs` 有 pending promise 未收束。失败所涉 host 源/测试未改，`pairing-auth`、`spawn-world`、`gateway`、`world-provision` 四份打包 host 文件与已发布 `0.3.6` **逐字节同 SHA-256**；不能把此缺口归咎 selector，也不能推定旧发布包的全量测试通过。本轮不顺手改动 gateway/adapter，发布风险如实保留。
- 官方 `sidebar.panellist.trailing` 契约声明为 **non-interactive**，实际位于原生 `<button>` 内；当前 `span role="button" tabIndex=0` 在浏览器 AX 树中仍表现为嵌套 button。Chrome 的鼠标/键盘实测通过，**不等于跨辅助技术的语义合规**。上线前须由用户决定接受该风险或推动上游提供交互式 sibling slot；本轮未做屏幕阅读器验收。
- 本机测试 profile 仅有 native DSH 菜单项，未验证实际外国 agent 切换或生产行为；dev3 仅做双包安装、启动与交付静态检查，没有真实模型 turn。未把本轮 UI 发布解释成这些能力的新验收。
