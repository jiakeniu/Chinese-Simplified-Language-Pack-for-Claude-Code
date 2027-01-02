# Claude Code 汉化

为 VS Code 中的 **Claude Code** 扩展提供简体中文界面，覆盖聊天面板、原生弹窗、命令标题和设置说明。支持一键还原官方文件，并在应用、更新和卸载过程中保护原始文件。

[用户指南](#用户指南) ｜ [开发者文档](#开发者文档) ｜ [扩展商店](https://marketplace.visualstudio.com/items?itemName=JiakeNiu.claude-code-zh-simplified) ｜ [GitHub](https://github.com/jiakeniu/claude-code-zh-simplified) ｜ [Releases](https://github.com/jiakeniu/claude-code-zh-simplified/releases)

- 扩展 ID：`JiakeNiu.claude-code-zh-simplified`
- 开源许可：MIT License（仅覆盖本扩展自身的代码与文档）

> 本扩展是非官方第三方扩展，与 Anthropic 无隶属关系。Claude、Claude Code 名称及相关标识归 Anthropic 所有。

## 用户指南

### ✨ 功能一览

- **聊天面板汉化**：翻译按钮、菜单、设置、权限、记忆、插件、用量统计等界面文字。
- **原生界面汉化**：翻译信任文件夹确认、分支与沙箱警告等 VS Code 弹窗和菜单。
- **命令与设置汉化**：翻译命令面板标题、设置项说明、新手引导和会话侧栏名称。
- **模型菜单显示层汉化**：只翻译界面显示文字，不修改模型 ID、模型映射或内部逻辑。
- **一键还原**：恢复 Claude Code 官方文件，并暂停启动和更新时的自动应用。

模型生成的回答、部分后端实时返回的消息，以及其他扩展自带的内容不在翻译范围内。部分品牌名、模型 ID 和思考强度档位会有意保留英文，以避免影响官方功能。

### 🚀 安装

使用前提：已安装官方 **Claude Code for VS Code** 扩展（`Anthropic.claude-code`）。

#### 从扩展商店安装（推荐）

在 VS Code 扩展面板搜索 **Claude Code 汉化**，或输入：

```text
@id:JiakeNiu.claude-code-zh-simplified
```

#### 从 VSIX 安装

1. 在 [GitHub Releases](https://github.com/jiakeniu/claude-code-zh-simplified/releases) 下载对应版本的 `.vsix` 文件。
2. 在 VS Code 中按 `Ctrl+Shift+P`，执行 **扩展: 从 VSIX... 安装**，选择下载的文件。

补丁只作用于 Claude Code 扩展目录中的 `webview/index.js`、`extension.js` 和 `package.json`，不修改 VS Code 安装目录下的程序文件。

> **不要同时安装其他 Claude Code 汉化扩展。** 本扩展与 `laiyueji.claude-code-zh` 会修改同一批文件，同时启用可能相互覆盖。

### 🌱 首次使用

默认配置下，首次安装后会自动：

1. 为官方文件建立干净备份；
2. 应用简体中文翻译；
3. 自动重载一次窗口，使界面、原生弹窗和命令标题同时生效。

只有真正的新装首次运行会自动重载。之后启动或 Claude Code 更新时，扩展会自动重新应用翻译并显示重载通知，由你决定何时重载；手动执行“还原”后，不再自动应用。

### 🎨 状态栏与功能菜单

VS Code 右侧状态栏中的图标 <img src="https://raw.githubusercontent.com/jiakeniu/claude-code-zh-simplified/main/media/status-icon.png" width="18" height="18" align="absmiddle" alt="Claude Code 汉化状态栏图标"> 点击即可打开菜单。图标造型固定，颜色用于提示状态：

| 颜色 | 含义 |
| --- | --- |
| 🟠 暖橙色 | 翻译已应用 |
| ⚪ 灰色 | 当前未应用，这是正常状态，不是故障 |
| 🟡 琥珀色 | 有修改待重载、检测到外部修改，或未找到官方 Claude Code 扩展 |
| 🔴 红色 | 应用、写盘或校验失败 |

高对比度主题沿用状态栏默认前景色。鼠标悬停可查看当前状态、Claude Code 版本和菜单入口提示。

| 菜单项 | 用法 |
| --- | --- |
| **应用** | 从干净备份重新生成并写入中文文件 |
| **还原** | 恢复官方英文文件，并暂停自动应用 |
| **重载窗口** | 重载整个 VS Code 窗口，让三处修改一起生效 |
| **设置** | 打开本扩展的设置页 |

命令面板（`Ctrl+Shift+P`）中也可以搜索 **Claude Code 汉化**，执行“应用”“还原”或“重载窗口”。Claude 面板右上角的循环箭头按钮用于重新应用翻译并立即重载窗口。

### ⚙️ 设置项

在 VS Code 设置中搜索 `@ext:JiakeNiu.claude-code-zh-simplified`，或点击菜单里的“设置”。

| 设置项 | 默认值 | 说明 |
| --- | --- | --- |
| `claudeCodeZh.autoApplyOnStartup` | `true` | 启动时自动应用翻译；手动还原后不再自动应用 |
| `claudeCodeZh.autoApplyOnUpdate` | `true` | Claude Code 更新后自动重新应用；手动还原后不再自动应用 |
| `claudeCodeZh.autoReloadClaudeUi` | `false` | 应用后自动重载窗口；默认只显示重载通知 |
| `claudeCodeZh.showStatusBar` | `true` | 显示状态栏图标 |
| `claudeCodeZh.createBackup` | `true` | 创建并校验官方原文备份；建议保持开启 |
| `claudeCodeZh.showNotifications` | `true` | 显示应用与还原后的提示通知 |
| `claudeCodeZh.claudeCodeExtensionId` | `Anthropic.claude-code` | 目标官方扩展 ID；正常情况下不要修改 |
| `claudeCodeZh.preTranslationRules` | `[]` | 在内置规则之前执行的自定义翻译规则 |
| `claudeCodeZh.postTranslationRules` | `[]` | 在内置规则之后执行的自定义翻译规则 |

### 🔄 重载通知

应用后，如果文件确有变化，会出现重载提示；还原完成后也会提供重载入口：

- **立即重载窗口**：马上让修改生效。
- **稍后**：暂不处理，可稍后手动重载窗口生效。

应用时，如果文件已经是目标状态，不会重复写盘或弹出重载提示。由于修改同时涉及聊天面板、宿主代码和扩展清单，只重载聊天面板并不足够，需要重载整个窗口。

### ↩️ 还原与卸载

| 操作 | 结果 |
| --- | --- |
| **菜单中的“还原”** | 保留本扩展，恢复 Claude Code 官方文件，并暂停自动应用；之后可以手动重新应用 |
| **卸载本扩展** | 移除扩展，并在扩展宿主正常退出时自动还原官方文件、清理备份与元数据 |

卸载后，请按 VS Code 提示点击“重新启动扩展”或重载窗口，让卸载流程完成。正常重载一个**仍处于安装状态**的本扩展不会触发卸载还原。

如果强制结束 VS Code 进程导致卸载还原没有执行，可以重新安装本扩展，再点击菜单中的“还原”。

### ❓ 常见问题

#### Claude Code 更新后又变成英文了？

官方更新会覆盖补丁文件。只要 `autoApplyOnUpdate` 保持开启，且你上次没有手动执行“还原”，本扩展会自动重新应用翻译，之后按提示重载即可。

#### 为什么仍有少量英文？

模型回答、部分后端消息和其他扩展内容不属于界面词典范围；少量品牌名、模型 ID 和档位值是为了保持官方行为而有意保留。官方版本结构发生变化时，未通过校验的个别结构补丁会整组跳过，其余普通文案仍会正常翻译。

#### 提示“检测到外部修改”？

说明 Claude Code 文件被其他工具或手动操作改过。自动应用会跳过，不会静默覆盖这些修改。只有在确认可以放弃相关外部修改时，才手动选择“用原始备份重新应用”。

#### 提示“基线元数据文件损坏或不可读”？

先在菜单中执行一次“还原”，从干净备份恢复官方文件并重建元数据，再执行“应用”。不要在备份或元数据文件上手动猜改内容。

## 开发者文档

### 🏗️ 架构概览

本扩展采用“**可信官方基线＋按规则正向生成＋事务写盘**”的流程，不在已经翻译的文件上反复叠加补丁，也不通过反向翻译伪造英文原文。

```text
干净官方文件
      ↓
备份、污染检测与基线指纹
      ↓
从同一基线生成三个目标文件
      ↓
语法／JSON／结构补丁完整校验
      ↓
跨窗口写锁、哈希复核与原子提交
      ↓
扫描缓存同步、状态更新与重载提示
```

目标文件：

| 文件 | 修改内容 |
| --- | --- |
| `webview/index.js` | 聊天面板文案、模型菜单与 Auto 卡片显示层翻译 |
| `extension.js` | 宿主原生弹窗、菜单和 WebView 脚本缓存处理 |
| `package.json` | 命令标题、设置说明、新手引导与侧栏名称 |

当前主要适配并验证 Claude Code `2.1.358`。其他版本能否完整使用取决于官方文件结构；无法通过精确校验的结构补丁应整组跳过，而不是强行写入。

### 🧠 核心实现

#### 1. 可信基线与元数据

扩展只在确认文件不含本扩展补丁特征后捕获 `.bak`，并使用 SHA-256 校验备份。`.claude-code-zh.meta.json` 记录各目标的官方基线哈希和上次输出哈希；备份污染、指纹不符或检测异常时拒绝写盘。老版本缺少元数据时会按受控流程迁移，已损坏的元数据不会被当作旧版直接放行。

#### 2. 分组规则与正向生成

`translations/zh-CN.json` 分为聊天面板、宿主和清单三组规则，互不交叉套用。模型菜单、Auto 卡片和宿主缓存处理属于结构补丁组，应用前会在干净基线上核对整组锚点；任一项不完整，该组全部跳过，其余普通规则继续执行。

每次应用都从同一官方基线生成目标全文。补丁签名覆盖引擎、运行库、内置规则和用户自定义规则，确保代码或规则变化后能够正确触发更新。

#### 3. 事务与外部修改保护

三个目标先在内存中生成并全部通过校验，再进入统一事务提交。写盘使用同目录临时文件和原子替换，失败时回滚已写文件；字节相同则不重复写入。

应用、手动还原和卸载还原共用跨窗口短锁及哈希复核机制。线上内容既不等于官方基线、也不等于本扩展上次输出时，判定为外部修改：自动应用直接跳过，手动应用必须明确确认后才能覆盖。

#### 4. 扫描缓存与重载

改写官方 `package.json` 后，`lib/scanCache.js` 只更新 VS Code 用户扩展扫描缓存中 Claude Code 对应的 `manifest`，保留其他扩展和其他字段。同步覆盖不同配置档和语言后缀缓存，内容一致时不写盘，更新采用临时文件原子替换。

同步接口返回 `{ matched, updated, unchanged, skipped }` 结构化报告。应用与还原等待同步完成后再显示通知或触发重载；所有整窗重载在触发前再补同步一次。卸载路径使用同步写入，失败只记录诊断日志，不阻断汉化、还原或重载。

### 📁 项目结构

| 路径 | 职责 |
| --- | --- |
| `extension.js` | 扩展生命周期、状态栏、菜单、应用／还原／重载与卸载调度 |
| `lib/translator.js` | 分组规则执行、结构补丁校验与输出验证 |
| `lib/backup.js` | 官方备份、污染检测和卸载自动还原 |
| `lib/writeSafety.js` | 写锁、哈希校验、元数据、完整签名与事务回滚 |
| `lib/scanCache.js` | VS Code 用户扩展扫描缓存同步与诊断报告 |
| `lib/structuralGroups.json` | 结构补丁组及精确命中要求 |
| `lib/locator.js` | Claude Code 安装目录与目标文件定位 |
| `lib/config.js`、`lib/i18n.js` | 设置读取和本扩展自身界面文案 |
| `translations/zh-CN.json` | 聊天面板、宿主与清单翻译规则 |
| `package.json`、`package.nls.json` | 扩展标识、命令、设置、菜单与本地化声明 |
| `media/claude-code-zh.ttf` | 状态栏自定义图标字体 |

发布仓库保留扩展运行与展示所需文件。完整开发工作区使用带 SHA-256 清单的固定官方样本进行回归，不静默读取开发者本机扩展目录；测试写入只发生在临时目录。发布前验证覆盖事务回滚、锁与并发、外部修改、旧版迁移、元数据损坏恢复、结构组降级、卸载还原、扫描缓存同步和状态栏行为，并重新核对候选 VSIX 与当前源码一致。

### 📄 许可与致谢

- 本扩展源码以 [MIT License](LICENSE.txt) 发布。
- 本项目基于 [LaiYueJi/claude-code-zh](https://github.com/LaiYueJi/claude-code-zh) 修改。感谢原作者公开基础翻译规则与初始实现；本扩展在此基础上完成校对、后续版本补译、宿主与清单汉化，以及写盘安全和生命周期管理改造。
- Claude、Claude Code 名称与相关品牌标识归 Anthropic 所有。MIT 许可不授予任何 Anthropic 商标或官方文件的使用权。
