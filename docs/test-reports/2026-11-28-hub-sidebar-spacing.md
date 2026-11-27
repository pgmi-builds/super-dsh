# Hub 侧栏选择器与原生固定按钮间距（2026-11-28）

用户反馈 Hub 行的运行时图标与下拉箭头局部覆盖原生固定图标。本轮只调整 Hub 选择器的水平预留空间。

## 根因与实现

核对本仓上游 checkout `4b399c39a6d`（DSH `0.2.3-alpha.2`）：`packages/client/ui-sidebar/src/client/SidebarRoot.tsx` 将固定按钮作为行按钮的兄弟节点渲染；`SidebarRoot.module.css` 的 `.panelUnpin` 位于 `right: 0`，宽 28px，在鼠标悬停或键盘焦点时显现，触屏设备上持续可见。Hub 选择器原来仅距行右缘 8px，因此覆盖固定按钮区域 20px。

`super-dsh/superd-hub/src/client/pill-geometry.ts` 将默认右侧预留调整为 `28 + 8 = 36px`，让整个选择器点击区域与原生固定按钮点击区域之间保持 8px。`HubPanelIcon.tsx` 仅更新相应几何说明；原有 wrapper 相对绝对定位、滚动不变量、尺寸观察和菜单锚定逻辑照旧。

上游 `sidebar.panellist.trailing` 的官方契约明确仅接受不可交互内容，且悬停时为固定操作让位；本次不将交互式选择器迁入该 slot，不读取固定按钮 DOM 或引入其状态作为输入。

## 静态核查与针对性验证

- 实际运行 `typescript-language-server --stdio`：查询 `measurePillBox` / `pillStyle` 的定义、引用与 call hierarchy，定义均指向 `pill-geometry.ts`，引用覆盖 `HubPanelIcon.tsx` 的测量及渲染调用；incoming call hierarchy 返回空，以实际引用结果核实调用关系。
- 实际使用 TypeScript Compiler AST 遍历自有组件、几何模块及上游 `SidebarRoot.tsx`，核实两个几何调用、默认 inset、官方 icon/trailing factory 调用及固定按钮的独立兄弟节点结构。
- 修改已有 `client-pill-geometry.test.mjs` 的常量值断言，改为从独立原生固定按钮几何计算实际间隔；覆盖 30px（仅箭头）与 50px（运行时图标加箭头）两种选择器宽度。
- 修改实现前执行 `node --test super-dsh/superd-hub/test/client-pill-geometry.test.mjs`：3 通过、1 失败；新增非重叠断言实际为 `-20px`、期望 `8px`，复现根因。
- 执行 `npm run typecheck:client`（工作目录 `super-dsh/superd-hub`）：退出码 0。
- 执行本轮三个代码/测试文件的 `git diff --check`：退出码 0。

## 交付验收状态

整包 `0.3.6-b` 构建后几何测试 4/4 通过；4999 使用真实 `dsh plugin --profile superd-pub add file:...` 安装。本机隔离浏览器打开本机测试域，经原生 token 认证加载 UI。悬停 Hub 行显示原生固定按钮时，实际测量：选择器右缘 233px，固定按钮左缘 241px，间隔 **8px**；两者点击框均高 28px。截图显示两图标分开。最终候选及会话验收记录见同日 Pi split 总报告。

用户随后明确指定只用 4999、可接管已有测试进程，且无需准备远端 Hub 实例；本轮未部署或修改远端。
