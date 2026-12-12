# PC / dev4 DSH 0.2.3-alpha.3 部署

2026-11-29，按用户明确指令，将 PC、dev4 的在役 DSH 从 npm 精确升级为 `@deepseek-ai/dsh@0.2.3-alpha.3` 并重启 `dsh.service`。用户已在 dev2/dev3 验证兼容，进一步要求不备份；PC 未备份，dev4 本轮已生成的备份已清理，历史备份未动。

## 操作与结果

两台实际全局 prefix 均为 `$HOME/.local`。各机停止服务后执行：

```bash
npm install --global --prefix "$HOME/.local" \
  @deepseek-ai/dsh@0.2.3-alpha.3 --registry=https://registry.npmjs.org/
"$HOME/.local/bin/dsh" --version
systemctl --user start dsh.service
systemctl --user is-active dsh.service
```

| 主机 | npm 安装 | 实际 CLI 版本 | 服务状态 / 主 PID | 启动检查 |
| --- | --- | --- | --- | --- |
| PC | exit 0，50 秒 | 0.2.3-alpha.3 | active / 197686 | 原生匿名登录入口 401 |
| dev4 | exit 0，38 秒 | 0.2.3-alpha.3 | active / 1153401 | 认证根文档 200，匿名入口 401，根及 OMP Hub WebSocket 101 |

dev4 在用户补充要求前已完成上述连接探针；PC 按补充要求仅检查版本、服务和启动入口。没有重新进行模型会话兼容验收。dev4 的安装日志提示部分原生依赖安装脚本未获 allowScripts 授权；本轮没有改变 npm 脚本授权策略，不据入口检查推断所有原生组件已验证。

双包安装前均为 `better-dsh` / `super-dsh` `0.3.6-e`，本次只调用 npm 升级宿主。dev4 探针还确认 profile manifest、patch、凭据及环境文件与安装前一致。未修改源码、Caddy，未发布包或提交 Git。

## 证据路径

官方 npm 精确版本元数据确认可获取，Node 要求为 `^24.22.3 || >=26.13.1`；两机现有 Node 为 `26.13.1`。安装成功回执、安装后的 CLI 版本及在役进程启动检查共同支持部署完成结论。

dev4 安装回执为 `remote-4dae88df067e429d`，连接检查为 `remote-ddfd0cb3f607426f`。PC 使用本地进程执行相同 npm 安装，并在重启后等待原生登录入口返回 401。检查没有输出 token、cookie 或凭据值。
