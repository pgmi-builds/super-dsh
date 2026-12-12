# dev2 卸载 DSH IM bundle — 2026-11-29

按用户本轮明确指令，从 dev2 在役 DSH 的 `web` profile 卸载 `@deepseek-ai/dsh-im-bundle`，核查相关 patch YAML 并重启 `dsh.service`。沿用不备份要求，未创建备份。

## 操作与配置检查

读取实际安装包的 `cordis.patch.yml`，确认其拥有 `im-http`、`im-core`、`im-markdown`、`im-feishu`、`im-qq`、`im`、`im-session-commands` 条目。通过目标机实际 YAML 解析器遍历 `.dsh` 下 8 份 patch YAML 的语法树，未发现这些 ID 或相关 IM 插件名的自定义条目，因此无需编辑用户 patch。包自带组合随原生卸载退出。

```bash
DSH_HOME="$HOME/.dsh" "$HOME/.local/bin/dsh" plugin --profile web remove @deepseek-ai/dsh-im-bundle
systemctl --user restart dsh.service
```

原生卸载退出 0。检查确认 profile manifest 仅删除目标依赖，包链接不存在，锁文件不再包含目标 bundle；其余 manifest 内容、全部已检查 patch、凭据及环境文件的哈希保持不变。`@deepseek-ai/dsh-dingtalk`、`better-dsh`、`ds-bot`、`super-dsh` 保留。

## 重启验证

| 检查 | 结果 |
| --- | --- |
| 服务 / 主 PID | active / 283289 |
| 本轮原生启动入口交换 | 303 |
| 已认证根文档 / 匿名根文档 | 200 / 401 |
| 本轮 world failed、模块缺失错误 | 0 |
| 本轮日志目标 bundle 引用 | 0 |

卸载回执 `remote-0a7c7f5acf4c4dd3`；重启后验证回执 `remote-6d698f82d6d24954`。依赖清单、磁盘链接及锁文件检查支持卸载完成结论；当前 InvocationID 的认证与启动日志检查支持服务恢复结论。没有运行模型对话或验证保留的钉钉插件业务行为。

宿主包管理器报告 peer dependency 告警，卸载成功，当前进程未出现上述 mount/module 错误。本轮不改变 peer 安装策略、不输出登录 token 或 cookie，不修改其他机器、上游源码或 Caddy。
