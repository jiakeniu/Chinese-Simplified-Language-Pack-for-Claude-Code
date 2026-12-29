const vscode = require('vscode');
const fs = require('fs');
const Locator = require('./lib/locator');
const Translator = require('./lib/translator');
const BackupManager = require('./lib/backup');
const ConfigManager = require('./lib/config');
const { ALL_MARKERS, getStrings } = require('./lib/i18n');

// globalState 键
const KEY_RESTORED = 'manuallyRestored';   // 使用者手动还原成原版 → 不再自动套用
const KEY_LAST_TRANSLATION = 'lastTranslationSignature'; // 上次套用的翻译包签章
const KEY_FIRST_SETUP_DONE = 'firstSetupReloadDone'; // 首次安装自动重载只执行一次的标记

// 本扩充功能自身的 id：直接读 package.json 的 publisher.name，避免改 publisher 时漏改
const _pkgMeta = require('./package.json');
const OWN_EXTENSION_ID = `${_pkgMeta.publisher}.${_pkgMeta.name}`;

let statusBarItem = null;
let extContext = null;
// 檔案已寫入新翻譯，但 Claude 的 webview 仍是套用前載入的那份（畫面還是英文）。
// Claude 的三個 webview 檢視與編輯器面板全都是 retainContextWhenHidden，
// 隱藏再顯示不會重建，因此非得重載 webview 或重新載入視窗才看得到改動。
let webviewStale = false;

// 写盘串行队列：套用与还原共用一条队列，杜绝并发写文件或同时建备份
let writeQueue = Promise.resolve();
function enqueueWriteTask(fn) {
    const run = writeQueue.then(fn, fn);
    writeQueue = run.then(() => undefined, () => undefined);
    return run;
}

// 自动套用防抖定时器（Claude Code 更新事件与启动各一个）
let onDidChangeTimer = null;
let startupApplyTimer = null;

/** 取得本擴充功能的 UI 字串包 */
function S() {
    return getStrings();
}

/**
 * 擴充功能啟用
 */
async function activate(context) {
    console.log('Claude Code 汉化擴充功能已啟用');
    extContext = context;

    const config = new ConfigManager();
    const locator = new Locator(config);
    const translator = new Translator(config);
    const isPolluted = createPollutionChecker(translator);
    const backup = new BackupManager(config, isPolluted);


    // ── 狀態列按鈕 ─────────────────────────────
    statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    statusBarItem.name = 'Claude Code 汉化';
    statusBarItem.command = 'claudeCodeZh.showMenu';
    context.subscriptions.push(statusBarItem);
    updateStatusBar(locator, backup, translator, config);
    if (config.get('showStatusBar') !== false) statusBarItem.show();

    // ── 註冊指令 ───────────────────────────────
    // 狀態欄點擊用的內部命令：只註冊、不寫進 package.json，不進 Ctrl+Shift+P
    context.subscriptions.push(vscode.commands.registerCommand('claudeCodeZh.showMenu', () =>
        showQuickMenu(locator, translator, backup, config)));

    const register = (id, fn) =>
        context.subscriptions.push(vscode.commands.registerCommand(id, fn));

    register('claudeCodeZh.reloadTranslation', async () => {
        await context.globalState.update(KEY_RESTORED, false);
        const autoReload = config.get('autoReloadClaudeUi') === true;
        await applyTranslation(locator, translator, backup, config, autoReload, true);
        updateStatusBar(locator, backup, translator, config);
        if (autoReload) vscode.commands.executeCommand('workbench.action.reloadWindow');
    });

    register('claudeCodeZh.reloadClaudeUi', () =>
        reloadClaudeUi(locator, translator, backup, config));

    register('claudeCodeZh.restoreOriginal', async () => {
        await restoreOriginal(locator, backup, config);
        updateStatusBar(locator, backup, translator, config);
    });

    register('claudeCodeZh.reloadWindow', () =>
        vscode.commands.executeCommand('workbench.action.reloadWindow'));

    // ── 監聽 Claude Code 安裝/更新 → 自動重新套用並掃描新字串 ──
    context.subscriptions.push(vscode.extensions.onDidChange(() => {
        const claudeExt = vscode.extensions.getExtension(
            config.get('claudeCodeExtensionId') || 'Anthropic.claude-code'
        );
        if (!claudeExt) return;
        if (config.get('autoApplyOnUpdate') && !context.globalState.get(KEY_RESTORED)) {
            if (onDidChangeTimer) clearTimeout(onDidChangeTimer);
            onDidChangeTimer = setTimeout(async () => {
                onDidChangeTimer = null;
                // 自动套用前要求三目标文件大小/mtime 连续一致稳定（不阻塞手动命令）
                const applied = await applyTranslation(locator, translator, backup, config, true, true, true);
                updateStatusBar(locator, backup, translator, config);
                if (applied) await offerUiReload(locator, translator, backup, config);
            }, 2500);
        }
    }));

    context.subscriptions.push({
        dispose() {
            if (onDidChangeTimer) { clearTimeout(onDidChangeTimer); onDidChangeTimer = null; }
            if (startupApplyTimer) { clearTimeout(startupApplyTimer); startupApplyTimer = null; }
        },
    });

    // ── 監聽本擴充功能設定變更（切換狀態列顯示） ──
    context.subscriptions.push(config.onDidChange(() => {
        if (config.get('showStatusBar') === false) statusBarItem.hide();
        else statusBarItem.show();
        updateStatusBar(locator, backup, translator, config);
    }));

    // ── 啟動時自動套用（除非使用者已手動還原成原版） ──
    if (config.get('autoApplyOnStartup') && !context.globalState.get(KEY_RESTORED)) {
        startupApplyTimer = setTimeout(async () => {
            startupApplyTimer = null;
            // 真正的新装首次运行：从未套用成功过、未手动还原过、未做过首次重载标记
            const firstInstall = !context.globalState.get(KEY_FIRST_SETUP_DONE)
                && !context.globalState.get(KEY_LAST_TRANSLATION)
                && !context.globalState.get(KEY_RESTORED);
            const packChanged = context.globalState.get(KEY_LAST_TRANSLATION) !== translator.getSignature();
            const applied = await applyTranslation(locator, translator, backup, config, true, packChanged || firstInstall, true);
            updateStatusBar(locator, backup, translator, config);
            if (firstInstall) {
                // 先把「已做过首次重载」落盘，再重载窗口，防止重载后重复触发
                await context.globalState.update(KEY_FIRST_SETUP_DONE, true);
                const st = await getState(locator, backup);
                if (st.translated) {
                    vscode.commands.executeCommand('workbench.action.reloadWindow');
                    return;
                }
            }
            // 之后一律走通知（默认仅弹通知让用户选「立即重载窗口」，不擅自重载）
            if (applied) await offerUiReload(locator, translator, backup, config);
        }, 2000);
    }
}

/** 本擴充功能自身在 VS Code 中的擴充功能物件 */
function getOwnExtension() {
    return (extContext && extContext.extension) || vscode.extensions.getExtension(OWN_EXTENSION_ID);
}

/** 本擴充功能自身的版本號 */
function getOwnVersion() {
    const ext = getOwnExtension();
    if (ext && ext.packageJSON && ext.packageJSON.version) return ext.packageJSON.version;
    try {
        return require('./package.json').version;
    } catch (e) {
        return '0.0.0';
    }
}

/**
 * 狀態列快速指令選單
 */
async function showQuickMenu(locator, translator, backup, config) {
    const s = S();
    const state = await getState(locator, backup);
    // 圖標直接取對應狀態欄字串的前綴 codicon，保證選單圖標與狀態欄 100% 同步
    const sbText = !state.hasFile ? s.sbNotFound
        : (state.translated && webviewStale) ? s.sbStale
        : state.translated ? s.sbTranslated
        : s.sbUntranslated;
    const stateIcon = sbText.slice(0, sbText.indexOf(' '));
    const items = [
        { label: s.menuEnableLabel(stateIcon), run: () => vscode.commands.executeCommand('claudeCodeZh.reloadTranslation') },
        { label: s.menuRestoreLabel, run: () => vscode.commands.executeCommand('claudeCodeZh.restoreOriginal') },
        { label: s.menuReloadUiLabel, run: () => vscode.commands.executeCommand('claudeCodeZh.reloadWindow') },
        { label: s.menuConfigLabel, run: () => vscode.commands.executeCommand('workbench.action.openSettings', 'claudeCodeZh') },
    ];

    const pick = await vscode.window.showQuickPick(items, {
        title: s.menuTitle,
        placeHolder: s.menuPlaceHolder,
    });
    if (pick && pick.run) return pick.run();
}

/**
 * 取得目前套用狀態
 */
async function getState(locator, backup) {
    const claudePath = await locator.findClaudeCodeExtension();
    if (!claudePath) return { hasFile: false, translated: false, mainFilePath: null };
    const mainFilePath = locator.findMainFile(claudePath);
    if (!mainFilePath) return { hasFile: false, translated: false, mainFilePath: null };
    let translated = false;
    try {
        const content = fs.readFileSync(mainFilePath, 'utf8');
        translated = ALL_MARKERS.some(m => content.includes(m));
    } catch (e) { /* ignore */ }
    return { hasFile: true, translated, mainFilePath, hasBackup: backup.hasBackup(mainFilePath) };
}

/**
 * 更新狀態列文字與提示
 */
async function updateStatusBar(locator, backup, translator, config) {
    if (!statusBarItem) return;
    const s = S();
    const state = await getState(locator, backup);
    const version = locator.getClaudeCodeVersion();
    if (!state.hasFile) {
        statusBarItem.text = s.sbNotFound;
        statusBarItem.tooltip = s.ttStateNotFound();
    } else if (state.translated && webviewStale) {
        statusBarItem.text = s.sbStale;
        statusBarItem.tooltip = s.ttStateStale();
    } else if (state.translated) {
        statusBarItem.text = s.sbTranslated;
        statusBarItem.tooltip = `${s.ttStateTranslated(version)}\n${s.ttRuleCount(translator.getBuiltInCount())}`;
    } else {
        statusBarItem.text = s.sbUntranslated;
        statusBarItem.tooltip = s.ttStateOriginal();
    }
}

/**
 * 套用翻譯（一律以原始英文備份為基底，確保冪等、不疊加）
 */
/** 从规则 chinese 字段提取连续中文稳定片段（长度 >= 10，取前 24 字），供 .bak 污染检测 */
function extractZhSnippets(rules) {
    const out = new Set();
    for (const r of rules || []) {
        const zh = (r && typeof r.chinese === 'string') ? r.chinese : '';
        let cur = '';
        for (let i = 0; i < zh.length; i++) {
            const code = zh.charCodeAt(i);
            if (code >= 0x4e00 && code <= 0x9fff) {
                cur += zh[i];
            } else {
                if (cur.length >= 10) out.add(cur.slice(0, 24));
                cur = '';
            }
        }
        if (cur.length >= 10) out.add(cur.slice(0, 24));
    }
    return Array.from(out).slice(0, 160);
}

/**
 * 生成备份污染检查器（实测干净官方 .bak 命中均为 0，已翻译文件命中数十处）：
 *  - webview：ALL_MARKERS 或已注入的 __zh 辅助函数定义，或 >= 3 个中文规则特征片段；
 *  - host / pkg：>= 2 个对应规则的中文特征片段。
 */
function createPollutionChecker(translator) {
    const webviewSnips = extractZhSnippets(translator.getRulesForTarget('webview'));
    const hostSnips = extractZhSnippets(translator.getRulesForTarget('host'));
    const pkgSnips = extractZhSnippets(translator.getRulesForTarget('pkg'));
    const countHits = (content, arr) => {
        let n = 0;
        for (const snip of arr) if (content.includes(snip)) n++;
        return n;
    };
    return (content, filePath) => {
        if (typeof content !== 'string' || !content) return false;
        const key = BackupManager.inferTargetKey(filePath);
        if (key === 'webview') {
            if (ALL_MARKERS.some(m => content.includes(m))) return true;
            if (content.includes('function __zhModelMenuText(') || content.includes('function __zhAutoCardText(')) return true;
            return countHits(content, webviewSnips) >= 3;
        }
        if (key === 'host') return countHits(content, hostSnips) >= 2;
        return countHits(content, pkgSnips) >= 2;
    };
}

/** 自动套用专用：等三目标存在、非空、可读且 size/mtime 连续两次（间隔 500ms）一致稳定 */
async function waitForTargetsStable(targets, timeoutMs = 12000, intervalMs = 500) {
    const deadline = Date.now() + timeoutMs;
    let prev = null;
    while (Date.now() < deadline) {
        let ok = true;
        const snap = {};
        try {
            for (const t of targets) {
                if (!t.filePath || !fs.existsSync(t.filePath)) { ok = false; break; }
                const st1 = fs.statSync(t.filePath);
                if (!st1.isFile() || st1.size < 100) { ok = false; break; }
                const content = fs.readFileSync(t.filePath, 'utf8');
                const st2 = fs.statSync(t.filePath);
                if (st1.size !== st2.size || st1.mtimeMs !== st2.mtimeMs || content.length < 100) { ok = false; break; }
                if (t.key === 'pkg') { try { JSON.parse(content); } catch (e) { ok = false; break; } }
                snap[t.filePath] = `${st2.size}:${st2.mtimeMs}`;
            }
        } catch (e) {
            ok = false;
        }
        if (ok && prev && targets.every(t => snap[t.filePath] && snap[t.filePath] === prev[t.filePath])) {
            return true;
        }
        prev = ok ? snap : null;
        await new Promise(r => setTimeout(r, intervalMs));
    }
    return false;
}

/** 套用翻译入口：所有套用与还原都进同一串行队列，杜绝并发写盘/建备份 */
function applyTranslation(locator, translator, backup, config, silent = false, forceReapply = false, requireStable = false) {
    return enqueueWriteTask(() =>
        applyTranslationInner(locator, translator, backup, config, silent, forceReapply, requireStable)
    );
}

async function applyTranslationInner(locator, translator, backup, config, silent, forceReapply, requireStable) {
    const s = S();
    try {
        const claudePath = await locator.findClaudeCodeExtension();
        if (!claudePath) {
            if (!silent) vscode.window.showErrorMessage(s.errNoExt);
            return false;
        }
        const targets = locator.findTargetFiles
            ? locator.findTargetFiles(claudePath)
            : [{ key: 'webview', label: 'webview/index.js', filePath: locator.findMainFile(claudePath) }].filter(t => t.filePath);
        if (!targets.length) {
            if (!silent) vscode.window.showErrorMessage(s.errNoFile);
            return false;
        }

        // 自动路径先等文件稳定；手动「应用」立即执行，不等待
        if (requireStable) {
            const stable = await waitForTargetsStable(targets);
            if (!stable) {
                console.warn(s.bakUnstableAuto);
                if (!silent) vscode.window.showWarningMessage(s.bakUnstableAuto);
                return false;
            }
        }

        const webviewTarget = targets.find(t => t.key === 'webview') || targets[0];

        // 靜默且非強制：若介面已套用翻譯且簽章未變則略過
        if (silent && !forceReapply) {
            const content = fs.readFileSync(webviewTarget.filePath, 'utf8');
            if (ALL_MARKERS.some(m => content.includes(m))) return false;
        }

        let anyApplied = false;
        for (const target of targets) {
            const currentContent = fs.readFileSync(target.filePath, 'utf8');

            // 建 .bak 前校验：目标文件若已含本包中文特征且还没有 .bak，绝不把污染源固化成备份
            if (config.get('createBackup') !== false && !backup.hasBackup(target.filePath)) {
                if (backup.isPolluted(currentContent, target.filePath)) {
                    throw new Error(`${s.errNoCleanBak(target.label)}。${s.bakFixAdvice}`);
                }
                await backup.createBackup(target.filePath);
            }

            // 一律以乾淨原始備份為基底，確保冪等、不疊加；.bak 若被污染则拒绝以其为基底
            let baseContent = backup.readBackup(target.filePath);
            if (baseContent != null && backup.isPolluted(baseContent, target.filePath)) {
                throw new Error(`${s.errBakPollutedBase(target.label)}。${s.bakFixAdvice}`);
            }
            if (baseContent == null) {
                if (backup.isPolluted(currentContent, target.filePath) && config.get('createBackup') !== false) {
                    throw new Error(`${s.errNoCleanBak(target.label)}。${s.bakFixAdvice}`);
                }
                baseContent = currentContent;
            }

            const translated = await translator.translate(baseContent, target.key);

            // 写盘前统一验证格式、语法与辅助函数依赖（含 webview ESM 预检），绝不写坏官方文件
            translator.validateOutput(translated, target.key);

            fs.writeFileSync(target.filePath, translated, 'utf8');
            anyApplied = true;
            console.log(`已套用 ${target.label}（规则数：${translator.getRulesForTarget(target.key).length}）`);
        }

        if (extContext) extContext.globalState.update(KEY_LAST_TRANSLATION, translator.getSignature());

        if (anyApplied) webviewStale = true;

        if (config.get('showNotifications') !== false && !silent) {
            const choice = await vscode.window.showInformationMessage(
                s.applySuccess, s.btnReloadNow, s.btnLater
            );
            if (choice === s.btnReloadNow) vscode.commands.executeCommand('workbench.action.reloadWindow');
        }
        return anyApplied;
    } catch (error) {
        if (!silent) vscode.window.showErrorMessage(s.errApplyFail(error.message));
        console.error(error);
        return false;
    }
}

/**
 * 標題列 $(sync) 按鈕：重打翻譯並直接重新載入整個視窗。
 * 不用 workbench.action.webview.reloadWebviewAction 就地重載：它刷不到宿主 extension.js / package.json，
 * 且會讓編輯器分頁裡的 Claude 對話重載後空白；整窗重載可透過官方序列化器原樣恢復對話。
 */
async function reloadClaudeUi(locator, translator, backup, config) {
    if (extContext) await extContext.globalState.update(KEY_RESTORED, false);
    await applyTranslation(locator, translator, backup, config, true, true);
    webviewStale = false;
    vscode.commands.executeCommand('workbench.action.reloadWindow');
}

/**
 * 啟動／更新後剛寫入新翻譯時提示一次是否重載整個視窗（autoReloadClaudeUi 開啟時直接重載）。
 */
async function offerUiReload(locator, translator, backup, config) {
    const s = S();
    if (config.get('autoReloadClaudeUi')) {
        vscode.commands.executeCommand('workbench.action.reloadWindow');
        return;
    }
    if (config.get('showNotifications') === false) return;
    const choice = await vscode.window.showInformationMessage(s.uiApplyPending, s.btnReloadNow, s.btnLater);
    if (choice === s.btnReloadNow) {
        vscode.commands.executeCommand('workbench.action.reloadWindow');
    }
}

/**
 * 還原官方原版（並記住使用者選擇，避免下次啟動又自動套用）
 */
function restoreOriginal(locator, backup, config) {
    return enqueueWriteTask(() => restoreOriginalInner(locator, backup, config));
}

async function restoreOriginalInner(locator, backup, config) {
    const s = S();
    try {
        const claudePath = await locator.findClaudeCodeExtension();
        if (!claudePath) { vscode.window.showErrorMessage(s.errNoExtShort); return; }
        const targets = locator.findTargetFiles
            ? locator.findTargetFiles(claudePath)
            : [{ key: 'webview', label: 'webview/index.js', filePath: locator.findMainFile(claudePath) }].filter(t => t.filePath);
        if (!targets.length) { vscode.window.showErrorMessage(s.errNoWebview); return; }

        let restored = true;
        let anyPollutedBak = false;
        for (const target of targets) {
            const ok = await backup.restoreBackup(target.filePath);
            if (!ok) {
                restored = false;
                if (backup.lastError === 'polluted') anyPollutedBak = true;
            }
        }
        if (!restored) {
            vscode.window.showErrorMessage(anyPollutedBak ? s.errBakPolluted : s.errNoBackup);
            return;
        }

        // 記住「已還原」，讓啟動/更新時不再自動套用
        if (extContext) await extContext.globalState.update(KEY_RESTORED, true);

        if (config.get('showNotifications') !== false) {
            const choice = await vscode.window.showInformationMessage(
                s.restoreSuccess, s.btnReloadNow, s.btnLater
            );
            if (choice === s.btnReloadNow) vscode.commands.executeCommand('workbench.action.reloadWindow');
        }
    } catch (error) {
        vscode.window.showErrorMessage(s.errRestoreFail(error.message));
        console.error(error);
    }
}
function deactivate() {
    console.log('Claude Code 汉化擴充功能已停用');
}

module.exports = { activate, deactivate };
