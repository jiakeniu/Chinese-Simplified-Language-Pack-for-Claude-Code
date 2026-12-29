/**
 * 本扩充功能自身介面（状态列、选单、通知、输出讯息）的字串。
 *
 * 本 fork 是简体中文专项版：只有一套文案、一种语言，没有繁体与语言切换。
 */

/** 本扩充功能唯一的目标语言 */
const LOCALE = 'zh-CN';
/** 显示名称 */
const LANGUAGE_LABEL = '简体中文';

/**
 * 翻译是否已套用的侦测标记：只要 index.js 内含以下任一字串，即视为已套用简体翻译。
 * 这几条都是翻译包里必定会出现的文案，取自稳定的高频条目。
 */
const MARKERS = ['编辑前询问', '提供反馈', '规划模式'];
const ALL_MARKERS = MARKERS;

const STRINGS = {
    // 状态列（文字固定为简称「Claude Code 汉化」，只用前面图标区分状态）
    sbNotFound: '$(warning) Claude Code 汉化',
    sbTranslated: '$(check) Claude Code 汉化',
    sbUntranslated: '$(circle-outline) Claude Code 汉化',
    sbStale: '$(sync) Claude Code 汉化',
    // 状态列提示（图标含义在悬停里说明）
    ttStateTranslated: v => `Claude Code ${v || '未知'}`,
    ttRuleCount: n => `规则: ${n}条`,
    ttStateOriginal: () => '未应用',
    ttStateStale: () => '待重载窗口',
    ttStateNotFound: () => '未找到 Claude Code 扩展',
    // 快速選單（placeHolder 不支援 codicon，只用純文字；標籤極簡、不寫副標題）
    menuTitle: 'Claude Code 汉化',
    menuPlaceHolder: '选择操作',
    menuEnableLabel: icon => `${icon} 应用`,
    menuReloadUiLabel: '$(refresh) 重载窗口',
    menuRestoreLabel: '$(discard) 还原',
    menuConfigLabel: '$(gear) 设置',
    // 套用結果
    applySuccess: '中文已写入，重载后生效。',
    btnReloadNow: '立即重载窗口',
    btnLater: '稍后',
    btnReloadUi: '重载 Claude 界面',
    uiPanelNeedsWindow: '⚠️ 有对话开在编辑器标签页，就地重载会让它们变成空白（Claude 的标签页重载后不会重新初始化）。改用「重新加载窗口」可以保留对话。',
    uiReloaded: '✅ 已重新应用翻译并重载 Claude 界面。',
    uiApplyPending: '中文已写入，重载后生效。',
    errWebviewReload: '⚠️ 这个 VS Code 版本无法就地重载界面，要改成重新加载窗口吗？',
    errNoExt: '❌ 找不到 Claude Code 扩展，请确认已安装。',
    errNoFile: '❌ 找不到 Claude Code 的 webview/index.js 文件。',
    errApplyFail: p => `Claude Code 汉化应用失败：${p}`,
    errBakPolluted: '原始备份疑似被翻译内容污染，已拒绝用其覆盖文件。请卸载并重新安装官方 Claude Code 扩展（或重新更新一次官方扩展）后重试。',
    errBakPollutedBase: label => `原始备份 .bak 疑似被翻译内容污染，已拒绝以其为基底写回（${label}）`,
    errNoCleanBak: label => `目标文件已含翻译内容或不可安全读取，且没有干净的原始备份，已拒绝创建备份（${label}）`,
    bakFixAdvice: '请先在扩展列表卸载并重新安装官方 Claude Code 扩展（或更新一次官方扩展）后重试',
    bakUnstableAuto: 'Claude Code 文件在 12 秒内仍未稳定（可能正在安装/更新），本次自动套用已放弃，未写备份或文件',
    // 還原
    errNoExtShort: '❌ 找不到 Claude Code 扩展。',
    errNoWebview: '❌ 找不到 Claude Code 的 webview 文件。',
    errNoBackup: '❌ 找不到备份文件，无法还原。',
    restoreSuccess: '已还原，重载后生效。',
    errRestoreFail: p => `❌ 还原失败：${p}`,
    // 狀態資訊
    siTitle: 'Claude Code 汉化\n\n',
    siStateTranslated: '已应用简体中文 ✅',
    siStateOriginal: '官方原版 ⚪',
    siStateNotFound: '找不到 Claude Code ⚠️',
    siStateLabel: s => `状态：${s}`,
    siLangLabel: l => `当前语言：${l}`,
    siVersionLabel: v => `Claude Code 版本：${v || '未知'}`,
    siExtVersionLabel: v => `汉化扩展版本：${v}`,
    siCountLabel: n => `内置翻译条数：${n}`,
    siAutoOff: '自动应用：已由用户关闭（处于还原状态）',
    siAutoOn: '自动应用：开启',
    siTargetLabel: p => `目标文件：${p}`,
    siBackupLabel: b => `备份文件：${b ? '存在' : '不存在'}`,
    siBtnApply: '应用翻译',
    siBtnScan: '扫描未翻译',
    siBtnRestore: '还原原版',
    siPackLabel: v => `翻译包版本：${v}`,

};

/** 取得本擴充功能的 UI 字串包 */
function getStrings() {
    return STRINGS;
}

module.exports = { LOCALE, LANGUAGE_LABEL, MARKERS, ALL_MARKERS, STRINGS, getStrings };
