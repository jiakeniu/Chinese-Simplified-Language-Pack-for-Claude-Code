# 更新记录

## 1.1.3（2026-12-28）

- **修复部分 Claude 版本面板报 `__zhModelMenuText is not defined`**：辅助函数定义改为引擎按需兜底注入，不再绑死压缩函数名锚点。
- **webview 写盘前新增 ESM 语法与辅助函数完整性预检**：校验不过拒绝写入，保护官方文件。
- **思考强度档位标签恢复英文**（`Low` / `Medium` / `High` / `Extra high` / `Max`），内置规则合计 **2063 条**。
- **菜单「应用」图标与状态栏状态同步**（未应用时显示小圆圈）。

## 1.1.2（2026-12-28）

- **修复商店显示名未更新**：修正 VSIX 打包元数据（`extension.vsixmanifest` 的 `DisplayName` 与 `Tags`）同步逻辑，商店显示名正式更新为 **Claude Code 汉化**，18 个搜索关键词全部生效。翻译规则与功能逻辑同 1.1.1。

## 1.1.1（2026-12-28）

- **更换扩展图标**：改为 Claude 品牌橙直角方底 + 星号火花 + 右下米白圆角「中」字徽章。
- **插件更名与文案统一**：简称改为「Claude Code 汉化」，商店显示名同步改为 `Claude Code 汉化`；菜单「启用」改为「应用」（与「还原」配对）；「重载界面」改为「重载窗口」。
- **Auto 模式网关计费说明卡片汉化**：支持动态识别服务商域名（如 `api.deepseek.com`、千问等）与日期，文档链接保持可点击。
- **工具组汇总行中文化**：`Running …` 改为「正在运行 …」，工具计数改为「N 次工具调用」，补译「N 个失败」「已思考 N 秒」。
- **已归档会话清理提示**与**会话列表时间**（`now` →「刚刚」）补译。

## 1.1.0（2026-12-28）

适配 Claude Code `2.1.358`：

- **三处目标独立汉化**（只改 Claude Code 官方扩展目录内文件，不修改 VS Code 本体）：
  - 聊天面板 `webview/index.js`：1871 条规则（`translations`），静态死规则 0 条；
  - 宿主 `extension.js`：77 条规则（`hostTranslations`），覆盖信任文件夹弹窗、分支/沙箱警告、QuickPick 原生菜单等（含 1 条宿主缓存破除代码补丁）；
  - 官方 `package.json`：106 条规则（`pkgTranslations`），含 66 条命令标题、32 条设置项说明、新手引导、侧栏「会话」名称；三类合计内置规则 **2054 条**。
- **失效修复与漏翻补译**：
  - 修复 `\uXXXX` 编码转义（如 `\u2026`→`…`、`\u2019`→`’`）与官方去掉菜单末尾省略号导致的批量规则失效；保留原 1.0.0 的中文后置修复规则（用于还原被误译的协议字段值，在纯英文原版静态 0 命中属正常）；
  - 模式菜单四段统一为四字标签「手动模式 / 接受编辑 / 规划模式 / 自动模式」，补译模式新描述、Mode 标题、思考强度五档与命令菜单项；
  - 人工审校补译约 470 组新界面文案（权限确认、Auto 引导、Fork/Rewind、插件/市场/记忆/浏览器/语音等面板）。
- **模型选择菜单汉化与 Fable 说明**：
  - 菜单文字由 `claude.exe` 二进制传给界面，普通字符串替换规则翻不到；在模型行组件 `Fyn` 处接入显示层函数 `__zhModelMenuText`（支持纯文本与 JSX 子节点文本），仅翻译显示文本（Default (recommended)、Custom … model、per Mtok 等），不改动 `model.value` 与模型 ID；弹窗标题与加载/空态提示同步汉化；
  - 第三方 API（如 DeepSeek）的 Fable 槽位映射交给用户在 `~/.claude/settings.json` 的 `env.ANTHROPIC_DEFAULT_FABLE_MODEL` 中配置，扩展不替用户写死模型映射或自定义名字/描述。
- **宿主缓存破除**：官方宿主给 `webview/index.js` 的 `script src` 不带版本参数，容易命中 VS Code webview 旧脚本缓存导致改了规则也不刷新；在宿主 `S=e.asWebviewUri(m)` 处追加时间戳 query，保证每次加载面板读取最新脚本。
- **扩展自身状态栏与菜单精简**：
  - 状态栏固定显示 `Claude Code 简中`，仅用 Codicon 图标区分状态：已生效 `$(check)`、待重载 `$(sync)`、未应用（原版）`$(circle-outline)`、未找到扩展 `$(warning)`；悬停分别为「版本号 + `规则: N条`」两行、`待重载界面`、`未应用`、`未找到 Claude Code 扩展`；
  - 点击菜单为 4 组纯标签项（无副标题、无 emoji）：`启用`/`还原`、分隔线、`重载界面`、分隔线、`检查漏翻`（二级：立即扫描 / 上次结果 / 跳转定位）、分隔线、`设置`；搜索框占位只写纯文字「选择操作」（避免 QuickPick 占位框不解析 codicon 而露出 `$(check)` 字面量）；
  - 提示通知精简：启用后 `中文已写入，重载后生效。`、还原后 `已还原，重载后生效。`，按钮统一为「立即重载界面 / 稍后」（去掉「立即重新加载」与就地重载选项）；
  - 标题栏按钮图标由 `$(globe)` 改为 `$(sync)`（标题「启用并重载界面」），行为是重打中文并重新加载整个窗口；状态栏「重载界面」同样走整窗重载，彻底弃用有标签页对话空白风险、且刷不到宿主与清单文件的 `reloadWebviewAction` 就地重载；
  - 命令声明清理：`Ctrl+Shift+P` 只显示 `Claude Code 简中: 启用 / 还原 / 重载界面 / 检查漏翻` 4 条；彻底删除 `applyTranslation` 命令、`openCommandPalette`、`showStatus`、`openConfig` 命令包装及其注册代码；漏翻二级项与设置改为菜单直接调用函数，状态栏 `showMenu` 只注册不写入 `package.json`；标题栏 `reloadClaudeUi` 仅因挂图标保留声明并用 `menus.commands` 隐藏面板入口；
  - 插件可见名称全部统一为 `Claude Code 简中`（命令分类、设置分组标题、输出通道名、扫描报告标题、命令与设置说明），不再出现「Claude Code 中文化」表述；
  - 设置调整：`autoReloadClaudeUi` 默认改为 `true`，文案「启用后自动重载界面，不再询问」，开启时手动点「启用」和自动重打均在写盘后直接重载窗口；`scanOnUpdate` 保持默认关闭，文案精简为「更新后检查是否有漏翻的界面字符串」。
- 工程与打包：打包改为离线 Python 脚本（不依赖联网 `vsce`），新增三目标隔离的 `verify-all-targets.js` 与一键重建 `rebuild-all.js`；修复 `build-and-install.js` 安装步骤（改为以 `ELECTRON_RUN_AS_NODE=1` 直调 `Code.exe` 跑 `cli.js`，绕开 `cmd.exe` 引号转义坑）。按约定保留子品牌英文：Ultracode、Remote Control、Claude Code、MCP 等。

## [1.0.0] - 2026-10-10

首个版本，基于 `laiyueji.claude-code-zh` 2.4.20（Claude Code 2.1.295）。

### 改造

- **移除繁体**：移除繁体（`translations/zh-TW.json`）、语言切换命令与 `claudeCodeZh.language` 设置项，以及配套的自动侦测逻辑。本扩展只有简体中文一套文案。
- **移除更新**（`lib/updater.js`）：「检查更新」「还原为内置翻译包」两个命令一并移除。翻译包改为随扩展发布，更新由 VS Code 市场分发。

### 修正（相对 laiyueji.claude-code-zh 2.4.20，共 89 处）

经过对 1812 条规则的全量逐条校对，修正结果直接烘焙进 `translations/zh-CN.json`：

- 🐞 **功能性缺陷 6 条**：`install_plugin`、`uninstall_plugin`、`set_plugin_enabled`、`add_marketplace`、`remove_marketplace`、`refresh_marketplace` 这 6 个 webview → 扩展宿主的通信字段值被译成了中文，而宿主侧代码没有翻译，导致插件安装/卸载/启停与市场增删刷新失效。已还原为英文。
- 🏷️ **Plan 模式显示为「套餐」**：上游的 `"Plan"` → `"套餐"` 规则本意是订阅面板的字段，却把模式选择器的 `label:"Plan"` 一并命中。已加锚点把模式标签固定为「规划模式」，订阅面板的「套餐」不受影响。
- ✍️ **措辞与术语统一 67 条**：例如 `authentication` 原译在「认证」「验证」之间摇摆（统一为「身份验证」）、`output style` 在「样式」「风格」之间摇摆（统一为「输出样式」）、`onboarding` 有「新手引导」「上手引导」两种、`side question` 有「侧边提问」「题外话」两种、`Thinking` 被译成别家产品用语的「深度思考」。另确定 `Rewind`→「回退」、`Restore`→「还原」、`Resume`→「恢复」三词一一对应，不再互相打架。
- 📝 **漏翻补译 16 条**：成品界面中确实可见却完全没翻的文案，包括一段讲解 Plan Mode 的新手引导。

### 备注

- 翻译规则 1812 → **1833 条**（15 条新锚点 + 6 条还原 + 1812 条上游规则，其中 68 条上游条目的译文被就地修正）。