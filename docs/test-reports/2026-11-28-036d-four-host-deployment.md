# 0.3.6-d 双包四机部署 — 2026-11-28

用户本轮明确要求 PC、dev2、dev3、dev4 的 DSH 从 npm 安装双包并重启。四机实际 `web` profile 的 `better-dsh`、`super-dsh` 均已从 `0.3.6-a` 升至 **`0.3.6-d`**，`dsh.service` 已重启并通过认证及连接检查。DSH 宿主仍为 `0.2.3-alpha.2`，实际服务进程 Node 均为 `26.13.1`。

dev4 重启暴露原有凭据 YAML 缩进错误，已备份并修正一行的两个空格，凭据值未改。全部部署最终通过。本轮不发布 npm、不提交或推送 Git、不修改 Caddy。

## 安装路径与保留项

每机使用其在役服务对应的 `$HOME/.local/bin/dsh`：

```bash
DSH_HOME="$HOME/.dsh" "$HOME/.local/bin/dsh" plugin --profile web add \
  better-dsh@0.3.6-d super-dsh@0.3.6-d \
  --save-exact --registry=https://registry.npmjs.org/
systemctl --user restart dsh.service
```

安装前保留 `web` profile（排除 `node_modules`）和服务配置，位于各机私有 `$HOME/.local/state/superd-deploy-backups/<UTC时间>-036d/`；`latest-036d` 文件记录该机本轮备份目录。已有 `.env` 留存哈希。安装使用宿主自选包管理器及其供应链检查，没有手工直装 pnpm 或替换包管理器。

逐机对比备份确认 `cordis.patch.yml` 字节不变、非本次双包的依赖声明不变，保留原有插件启停选择。dev4 宿主安装流程自动为本次两个精确版本添加了 `minimumReleaseAgeExclude` 项，没有手动绕过宿主策略。生产 3081 和 4999 测试线未重启。

## 部署结果

| 主机 | Better / Super | 重启后主 PID | 服务状态 | 本轮 mount/module 错误 |
| --- | --- | --- | --- | --- |
| PC | 0.3.6-d / 0.3.6-d | 3558815 | active，认证及连接通过 | 0 |
| dev2 | 0.3.6-d / 0.3.6-d | 260180 | active，认证及连接通过 | 0 |
| dev3 | 0.3.6-d / 0.3.6-d | 3462023 | active，认证及连接通过 | 0 |
| dev4 | 0.3.6-d / 0.3.6-d | 1063868 | active，凭据修正后认证及连接通过 | 0 |

每机通过本轮 `InvocationID` 读取启动日志，以当前原生启动入口换取 cookie（303），未输出 token/cookie。检查结果一致：

| 检查 | 四机结果 |
| --- | --- |
| 匿名根文档及原生登录页 | 401 |
| 已认证根文档 | 200 |
| 非法 Host / Origin | 403 / 403 |
| 根 `/api/remote.mux` WebSocket | 101 |
| OMP `/hub/api/remote.mux?agent=omp` WebSocket | 101 |
| 公网 HTTPS 根文档（匿名） | 401 |

公网检查使用各机既有域名；入库仅记占位 `https://dsh.<主机>.internal.test/`。当前调用日志未见 `world failed`、`cannot find module` 或 `ERR_MODULE_NOT_FOUND`。日志仍有各 runtime 的 pending 条目，以及 PC/dev3 DeepSeek 模型列表超时回退内置目录的告警；没有把零错误计数解释为零告警。

dev3 早期探针在宿主完成启动前未找到启动入口；等待实际入口出现后通过，未改其配置。

## dev4 凭据缩进修复

首次重启后，宿主报告 `.credentials.yaml` 在第 11、16 行 `BAD_INDENT`，导致 credentials、authentication-token 等服务无法启动。该文件修改时间为 `2026-11-27T19:05:38Z`，早于本轮安装。

检查确认 `records:` 下首个记录键（第 3 行）缩进 4 空格，其余同级记录键为 2 空格。使用实际安装的 `dsh-credentials-local` 导出 `parseCredentialsDocument` 复现原文失败，再在内存中仅移除第 3 行前两个空格；候选通过同一解析器，得到 3 个记录且无未知顶层项。

原文以 0600 保存为本轮备份目录下 `credentials-before-indent-repair.yaml`。写入前核对文件未被并发修改，原子替换为验证过的候选。除此两空格外文本完全相同；没有输出或更换凭据值。再次重启后全部认证与 WebSocket 检查通过。

## npm 归档身份

本轮两包精确版本均已可从官方 npm registry 获取。下载内容 SHA-256 与[获准发布归档](2026-11-28-036d-release.md)一致，补足该报告记录时 Super 尚不可见的历史状态：

| 包 | npm 下载 SHA-256 |
| --- | --- |
| better-dsh 0.3.6-d | `1f48c7e8c57fe0a1dabb5001e63598be1f035175c4613f67707df111accb2076` |
| super-dsh 0.3.6-d | `ab4ef6e771b7fdac171aee37630b381b214cdff23537b6592e9cf993d53df48d` |

## 证据与覆盖边界

| 证据 | 观察及结论 | 执行路径 |
| --- | --- | --- |
| E-001：四机原生 CLI 安装退出 0；实际安装清单均为 d | 双包从 registry 安装完成 | 原生 `dsh plugin --profile web add` → profile 安装目录 |
| E-002：当前进程认证、WebSocket、配置比对及日志检查 | 重启后服务可用，配置选择保留 | 启动入口 → 原生认证 → 根与 Hub 连接 |
| E-003：dev4 原文解析失败、单行候选解析成功、最终连接通过 | 启动阻塞来自凭据缩进，最小修正恢复服务 | 凭据文档 → 官方解析器 → credentials 服务 → 认证入口 |
| E-004：官方 registry 下载双包哈希与发布归档一致 | 本次 npm 分发内容与获准归档相同 | npm 归档下载 → SHA-256 比对 |

远端最终验证命令回执：dev2 `remote-9bfefe5f84d84e72`、dev3 `remote-cd40d6cf20fe4aa9`、dev4 `remote-d8a7b099b7964f52`；PC 使用本地同形探针。原始日志与凭据备份保持私有，未入库。

本轮为部署及重启验证，没有在四个生产实例新建模型会话或重复 create/prompt/resume 功能验收。该版本的真实会话验收范围见发布报告；本报告不据连接探针扩展声称各 runtime 的模型行为已逐机验证。
