/**
 * 本擴充功能自身介面（狀態列、選單、通知、輸出訊息）的字串。
 *
 * 本 fork 是簡體中文專項版：只有一套文案、一種語言，沒有繁體與語言切換。
 */

/** 本擴充功能唯一的目標語言 */
const LOCALE = 'zh-CN';
/** 顯示名稱 */
const LANGUAGE_LABEL = '简体中文';

/**
 * 翻譯是否已套用的偵測標記：只要 index.js 內含以下任一字串，即視為已套用簡體翻譯。
 * 這幾條都是翻譯包裡必定會出現的文案，取自穩定的高頻條目。
 */
const MARKERS = ['编辑前询问', '提供反馈', '规划模式'];
const ALL_MARKERS = MARKERS;

const STRINGS = {
    // 狀態列（文字固定為簡稱「Claude Code 汉化」，只用前面圖標區分狀態）
    sbNotFound: '$(warning) Claude Code 汉化',
    sbTranslated: '$(check) Claude Code 汉化',
    sbUntranslated: '$(circle-outline) Claude Code 汉化',
    sbStale: '$(sync) Claude Code 汉化',
    // 狀態列提示（圖標含義在懸停裡說明）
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
    menuScanMenuLabel: '$(search) 检查漏翻',
    menuRestoreLabel: '$(discard) 还原',
    menuConfigLabel: '$(gear) 设置',
    scanSubTitle: '检查漏翻',
    scanSubPlaceholder: '选择操作',
    menuScanLabel: '$(telescope) 立即扫描',
    menuViewListLabel: '$(list-unordered) 上次结果',
    menuGotoLabel: '$(go-to-file) 跳转定位',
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
    // 掃描
    scanHeaderTitle: 'Claude Code 汉化 — 未翻译字符串扫描',
    scanHeaderMeta: (v, t) => `版本：${v || '未知'}　语言：${t}　扫描时间：${new Date().toLocaleString()}`,
    scanHeaderCount: n => `共找到 ${n} 条可能未翻译的界面字符串：\n`,
    scanHeaderTip: '\n（提示：可把需要保留的英文加进翻译包的 scanIgnore；要补译则直接在 translations/zh-CN.json 里加规则后重新打包。）',
    scanIgnoredNote: n => `（另有 ${n} 条列为刻意不翻：键码表、SQL 关键字、工具标识符、品牌与命令等，清单见翻译包的 scanIgnore。）`,
    scanFoundWarn: n => `🔍 检测到 ${n} 条可能未翻译的界面字符串。`,
    scanFoundWarnBoth: (n, d) => `🔍 检测到 ${n} 条可能未翻译的界面字符串，另有 ${d} 条规则已失效。`,
    scanNewTitle: n => `\n🆕 其中 ${n} 条是这次才出现的（上次扫描时没有）：\n`,
    scanAllTitle: n => `\n📋 以下为完整列表（共 ${n} 条，含历来累积未翻译者）：\n`,
    scanFoundWarnNew: (n, k) => `🔍 检测到 ${n} 条可能未翻译的界面字符串，其中 ${k} 条是这次新出现的。`,
    scanDeadTitle: n => `\n⚠️ 另有 ${n} 条翻译规则在此版本已匹配不到（上次扫描时还有效）：\n`,
    scanDeadTip: '\n（提示：Claude 多半是改写了这几段英文，请找出新写法后补进 translations/zh-CN.json；旧规则可保留给尚未更新的用户。）',
    scanDeadWarn: n => `⚠️ 有 ${n} 条翻译规则在新版本已匹配不到，原文可能被改写。`,
    btnViewList: '查看列表',
    btnGoto: '🧭 跳转到字符串…',
    gotoTitle: '🧭 跳转到未翻译字符串在 index.js 的位置',
    gotoPlaceholder: '选择字符串以在 index.js 中定位（会打开并选中该处）',
    gotoOccur: n => `出现 ${n} 处`,
    gotoNotFound: '在文件中找不到该字符串（可能已翻译或版本已变更）。',
    gotoNoResults: '当前没有扫描结果，请先执行「扫描未翻译字符串」。',
    siPackLabel: v => `翻译包版本：${v}`,
    scanClean: '✅ 未检测到明显漏翻的界面字符串，翻译覆盖良好！',
    errScanNoExt: '❌ 找不到 Claude Code 扩展。',
    errScanNoWebview: '❌ 找不到 webview 文件。',
    errScanFail: p => `❌ 扫描失败：${p}`,
    outputChannel: 'Claude Code 汉化',
};

/** 取得本擴充功能的 UI 字串包 */
function getStrings() {
    return STRINGS;
}

module.exports = { LOCALE, LANGUAGE_LABEL, MARKERS, ALL_MARKERS, STRINGS, getStrings };
