# Claude Code 汉化 — 为 Claude Code 提供简体中文界面

适用于 **Claude Code for VS Code**。翻译范围覆盖官方扩展的三处文件，只改 Claude Code 自身文件，不修改 VS Code 本体：

- 聊天面板 `webview/index.js`：按钮、菜单、设置、权限、记忆、插件、用量统计等界面文案；
- 宿主 `extension.js`：信任文件夹确认、分支/沙箱警告等 VS Code 原生弹窗与菜单；
- 官方 `package.json`：命令面板（`Ctrl+Shift+P`）命令标题、设置项说明、新手引导与会话侧栏名称。

内置规则共 **2063 条**（界面 1880 条 + 宿主弹窗 77 条 + 清单 106 条），并对模型选择菜单做了显示层汉化。

> 本项目基于 [LaiYueJi/claude-code-zh](https://github.com/LaiYueJi/claude-code-zh) 修改：1.0.0 仅保留简体中文、移除简繁切换并修正了上游 89 处问题；1.1.x 针对 Claude Code `2.1.358` 补译新增界面文案，并扩展到宿主弹窗与插件清单三处目标。

## 🚀 安装

先确保已安装官方 **Claude Code for VS Code** 扩展，然后任选一种方式：

- **本地 VSIX 安装**：在扩展面板右上角 `…` 选择「从 VSIX 安装…」，或命令行执行 `code --install-extension <文件路径>.vsix --force`；
- **从市场安装**：在扩展面板搜索「Claude Code 汉化」或扩展 ID `JiakeNiu.claude-code-zh-simplified`。

装好后插件会在首次安装时自动套用翻译并重载窗口一次，直接显示中文界面；之后启动或 Claude Code 更新时自动写入翻译并弹通知，由你选择何时重载窗口（不擅自重载）。

## 💡 日常使用

点击 VS Code 底部状态栏的 **`✔ Claude Code 汉化`** 按钮即可打开菜单（前面图标表示当前状态）：

- **应用**：写入中文补丁并应用（图标与状态栏同步：已生效对号、未应用小圆圈、待重载同步箭头）；
- **还原**：恢复官方英文并暂停自动应用；
- **重载窗口**：重新加载整个窗口，让界面、原生弹窗、命令标题一次全部刷新；
- **设置**：打开本扩展的设置项（`Claude Code 汉化` 分组）。

其他入口：

- **命令面板**（`Ctrl+Shift+P`）搜索 `Claude Code 汉化`，只有 3 条命令：`应用`、`还原`、`重载窗口`；
- **Claude 面板右上角的 `$(sync)` 循环箭头按钮**：一键重打中文并重新加载窗口；
- **鼠标悬停在状态栏按钮上**：显示当前 Claude Code 版本号与规则总数（待重载或未应用时显示对应提示）。

## 🔌 使用第三方 API（如 DeepSeek）的注意

模型选择菜单里的档位名（Opus、Sonnet、Haiku、Fable）由官方程序生成，本扩展只翻译显示文案，不会擅自改动模型映射。思考强度档位标签（`Low` / `Medium` / `High` / `Extra high` / `Max`）保留英文原文。

如果通过 `~/.claude/settings.json` 的 `env` 接入了第三方接口（如 `ANTHROPIC_BASE_URL` 指向 DeepSeek）：新版 Claude Code 多了一个 **Fable** 档位。若已映射 `ANTHROPIC_DEFAULT_OPUS_MODEL` 等三项但未配 Fable，直接点 Fable 会拿原厂 Fable 模型 ID 去请求第三方接口而报错。需要用时在该文件 `env` 里加一行映射即可（不需要写自定义名字或描述，显示文案会自动翻译）：

```json
"ANTHROPIC_DEFAULT_FABLE_MODEL": "你的 DeepSeek 模型 ID"
```

## ❗ 注意事项

本扩展在官方 Claude Code 安装或更新后会等待文件稳定再自动套用，并串行写盘；若原始备份 `.bak` 疑似被翻译内容污染会拒绝使用并提示重装官方扩展，保护官方文件。

本扩展基于 `laiyueji.claude-code-zh` 修改，两者解决方案相同，**请勿同时安装**——两者都会在启动时套用自己的规则，相互覆盖。

## 🙏 致谢与许可

本项目是 [LaiYueJi/claude-code-zh](https://github.com/LaiYueJi/claude-code-zh) 的衍生作品，按 **MIT** 许可发布（见 `LICENSE.txt`）。上游 1812 条基础翻译规则的绝大部分劳动成果属于原作者 LaiYueJi；本扩展在其基础上做了校对、删减繁体与后续版本的补译扩展。

本扩展与 Anthropic 无隶属关系，为社群非官方作品。
