const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const Locator = require('./lib/locator');
const Translator = require('./lib/translator');
const BackupManager = require('./lib/backup');
const ConfigManager = require('./lib/config');
const { ALL_MARKERS, getStrings } = require('./lib/i18n');
const { syncManifestCache, syncManifestCacheSync, resolveUserDataDir } = require('./lib/scanCache');
const {
    META_FILENAME, LOCK_FILENAME, META_SCHEMA_VERSION,
    sha256Buffer, readMeta, readMetaState, buildEmptyMeta, acquireLockSync,
    commitFileTransactionSync, computeFullContentSignature,
} = require('./lib/writeSafety');

// globalState 键
const KEY_RESTORED = 'manuallyRestored';   // 用户手动还原成原版 → 不再自动套用
const KEY_LAST_TRANSLATION = 'lastTranslationSignature'; // 上次套用的翻译包签名
const KEY_FIRST_SETUP_DONE = 'firstSetupReloadDone'; // 首次安装自动重载只执行一次的标记
const KEY_LAST_CLAUDE_PATH = 'lastClaudeExtensionPath'; // 上次套用补丁的官方 Claude Code 目录（卸载兜底定位用）
const KEY_EXTERNAL_MODIFIED = 'externalModified'; // 检测到非本插件记录的线上文件改动（阻止自动覆盖）
const KEY_LAST_SKIPPED_GROUPS = 'lastSkippedGroups'; // 最近一次应用时未通过校验而整组跳过的结构补丁组

// 本扩展功能自身的 id：直接读 package.json 的 publisher.name，避免改 publisher 时漏改
const _pkgMeta = require('./package.json');
const OWN_EXTENSION_ID = `${_pkgMeta.publisher}.${_pkgMeta.name}`;

let statusBarItem = null;
let lastOperationError = null; // 最近一次真实写盘/校验失败信息；成功应用或还原后清空
let extContext = null;
// 文件已写入新翻译，但 Claude 的 webview 仍是套用前加载的那份（画面还是英文）。
// Claude 的三个 webview 视图与编辑器面板全都是 retainContextWhenHidden，
// 隐藏再显示不会重建，因此必须重载 webview 或重新加载窗口才看得到改动。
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

/** 取得本插件的 UI 文案 */
function S() {
    return getStrings();
}

function emptyScanReport(reason) {
    return { matched: 0, updated: 0, unchanged: 0, skipped: reason ? [{ file: '', reason }] : [] };
}

/** 同步 Claude Code 的 VS Code 扫描缓存 manifest；保留并返回报告，失败只记控制台，绝不阻断汉化或重载 */
async function syncManifestCacheSafe(claudePath) {
    try {
        if (!claudePath) return emptyScanReport('no-claude-dir');
        const pkgFile = path.join(claudePath, 'package.json');
        if (!fs.existsSync(pkgFile)) return emptyScanReport('no-package-json');
        const userDataDir = resolveUserDataDir(extContext);
        if (!userDataDir) return emptyScanReport('no-user-data-dir');
        const report = await syncManifestCache(pkgFile, userDataDir);
        console.log('扫描缓存同步报告：', JSON.stringify(report));
        return report;
    } catch (e) {
        console.warn('同步扩展扫描缓存失败（不影响汉化）：', e && e.message ? e.message : e);
        return { matched: 0, updated: 0, unchanged: 0, skipped: [{ file: String(claudePath || ''), reason: 'wrapper-error' }] };
    }
}

/** 同步版缓存同步：供卸载还原在扩展宿主退出前同步落盘，返回报告对象 */
function syncManifestCacheSafeSync(claudePath) {
    try {
        if (!claudePath) return emptyScanReport('no-claude-dir');
        const pkgFile = path.join(claudePath, 'package.json');
        if (!fs.existsSync(pkgFile)) return emptyScanReport('no-package-json');
        const userDataDir = resolveUserDataDir(extContext);
        if (!userDataDir) return emptyScanReport('no-user-data-dir');
        return syncManifestCacheSync(pkgFile, userDataDir);
    } catch (e) {
        console.warn('同步扩展扫描缓存失败（不影响卸载还原）：', e && e.message ? e.message : e);
        return { matched: 0, updated: 0, unchanged: 0, skipped: [{ file: String(claudePath || ''), reason: 'wrapper-error' }] };
    }
}

/** 统一整窗重载入口：重载前补同步一次缓存（等待完成），再脱离命令上下文触发重载并吞掉断连异常 */
async function reloadWindowUnified(locator) {
    try {
        if (locator && locator.findClaudeCodeExtension) {
            const claudePath = await locator.findClaudeCodeExtension();
            if (claudePath) await syncManifestCacheSafe(claudePath);
        }
    } catch (e) { /* 缓存预同步失败不阻断重载 */ }
    triggerWindowReload();
}

// 不 await 重载命令完成：unload 阶段 IPC 通道先关闭会使其 promise 以 Canceled/Channel closed 拒绝
function triggerWindowReload() {
    setTimeout(() => {
        try {
            Promise.resolve(vscode.commands.executeCommand('workbench.action.reloadWindow')).then(
                () => {},
                () => {}
            );
        } catch (e) { /* 窗口正在重载 */ }
    }, 50);
}

/**
 * 扩展功能启用
 */
async function activate(context) {
    console.log('Claude Code 汉化扩展已启用');
    extContext = context;

    const config = new ConfigManager();
    const locator = new Locator(config);
    const translator = new Translator(config);
    const isPolluted = createPollutionChecker(translator);
    const backup = new BackupManager(config, isPolluted);


    // ── 状态栏按钮 ─────────────────────────────
    statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    statusBarItem.name = 'Claude Code 汉化';
    statusBarItem.command = 'claudeCodeZh.showMenu';
    context.subscriptions.push(statusBarItem);
    updateStatusBar(locator, backup, translator, config);
    if (config.get('showStatusBar') !== false) statusBarItem.show();

    // ── 注册命令 ───────────────────────────────
    // 状态栏点击用的内部命令：只注册、不写进 package.json，不进 Ctrl+Shift+P
    context.subscriptions.push(vscode.commands.registerCommand('claudeCodeZh.showMenu', () =>
        showQuickMenu(locator, translator, backup, config)));

    const register = (id, fn) =>
        context.subscriptions.push(vscode.commands.registerCommand(id, fn));

    register('claudeCodeZh.reloadTranslation', async () => {
        await context.globalState.update(KEY_RESTORED, false);
        const autoReload = config.get('autoReloadClaudeUi') === true;
        const res = await applyTranslation(locator, translator, backup, config, autoReload, true, false, false);
        updateStatusBar(locator, backup, translator, config);
        if (autoReload && res.ok) await reloadWindowUnified(locator);
    });

    register('claudeCodeZh.reloadClaudeUi', () =>
        reloadClaudeUi(locator, translator, backup, config));

    register('claudeCodeZh.restoreOriginal', async () => {
        await restoreOriginal(locator, backup, config);
        updateStatusBar(locator, backup, translator, config);
    });

    register('claudeCodeZh.reloadWindow', () => reloadWindowUnified(locator));

    // ── 监听 Claude Code 安装/更新 → 自动重新套用并扫描新字符串 ──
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
                const res = await applyTranslation(locator, translator, backup, config, true, true, true, true);
                updateStatusBar(locator, backup, translator, config);
                if (res.ok && res.written > 0) await offerUiReload(locator, translator, backup, config);
            }, 2500);
        }
    }));

    context.subscriptions.push({
        dispose() {
            if (onDidChangeTimer) { clearTimeout(onDidChangeTimer); onDidChangeTimer = null; }
            if (startupApplyTimer) { clearTimeout(startupApplyTimer); startupApplyTimer = null; }
        },
    });

    // ── 监听本扩展功能设置变更（切换状态栏显示） ──
    context.subscriptions.push(config.onDidChange(() => {
        if (config.get('showStatusBar') === false) statusBarItem.hide();
        else statusBarItem.show();
        updateStatusBar(locator, backup, translator, config);
    }));

    // 切换深/浅/高对比度主题时即时刷新品牌图标颜色
    context.subscriptions.push(vscode.window.onDidChangeActiveColorTheme(() => {
        updateStatusBar(locator, backup, translator, config);
    }));

    // ── 启动时自动套用（除非用户已手动还原成原版） ──
    if (config.get('autoApplyOnStartup') && !context.globalState.get(KEY_RESTORED)) {
        startupApplyTimer = setTimeout(async () => {
            startupApplyTimer = null;
            // 真正的新装首次运行：从未套用成功过、未手动还原过、未做过首次重载标记
            const firstInstall = !context.globalState.get(KEY_FIRST_SETUP_DONE)
                && !context.globalState.get(KEY_LAST_TRANSLATION)
                && !context.globalState.get(KEY_RESTORED);
            const packChanged = context.globalState.get(KEY_LAST_TRANSLATION) !== getFullSignature(translator, config);
            const res = await applyTranslation(locator, translator, backup, config, true, packChanged || firstInstall, true, true);
            updateStatusBar(locator, backup, translator, config);
            if (firstInstall) {
                // 先把「已做过首次重载」落盘，再重载窗口，防止重载后重复触发
                await context.globalState.update(KEY_FIRST_SETUP_DONE, true);
                const st = await getState(locator, backup);
                if (res.ok && st.translated) {
                    await reloadWindowUnified(locator);
                    return;
                }
            }
            // 之后一律走通知（仅在实际写入新内容时弹一次，不擅自重载）
            if (res.ok && res.written > 0) await offerUiReload(locator, translator, backup, config);
        }, 2000);
    }
}

/** 本扩展功能自身在 VS Code 中的扩展对象 */
function getOwnExtension() {
    return (extContext && extContext.extension) || vscode.extensions.getExtension(OWN_EXTENSION_ID);
}

/** 本扩展功能自身的版本号 */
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
 * 状态栏快捷命令菜单
 */
async function showQuickMenu(locator, translator, backup, config) {
    const s = S();
    const state = await getState(locator, backup);
    // 菜单「应用」图标按逻辑状态取（状态栏本体固定用品牌图标，不再换造型）
    const stateIcon = getVisualState(state).menuIcon;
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
 * 取得当前套用状态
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
    const externalModified = extContext ? !!extContext.globalState.get(KEY_EXTERNAL_MODIFIED) : false;
    const skippedGroups = (extContext && extContext.globalState.get(KEY_LAST_SKIPPED_GROUPS)) || [];
    return { hasFile: true, translated, mainFilePath, externalModified, skippedCount: skippedGroups.length };
}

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

/** 统一计算状态栏视觉状态（颜色语义 + 菜单图标） */
function getVisualState(state) {
    if (!state.hasFile) return { label: '未找到扩展', colorKind: 'warning', menuIcon: '$(warning)', hideVersion: true };
    if (lastOperationError) return { label: '应用失败', colorKind: 'error', menuIcon: '$(warning)' };
    if (state.externalModified) return { label: '外部修改', colorKind: 'warning', menuIcon: '$(warning)' };
    if (state.translated && webviewStale) return { label: '待重载', colorKind: 'warning', menuIcon: '$(sync)' };
    if (state.translated) return { label: '已应用', colorKind: 'normal', menuIcon: '$(check)' };
    return { label: '未应用', colorKind: 'muted', menuIcon: '$(circle-outline)' };
}

/** 颜色随深浅色主题切换；高对比度主题返回 undefined 沿用状态栏默认前景色 */
function getStatusColor(colorKind) {
    const kind = vscode.window.activeColorTheme && vscode.window.activeColorTheme.kind;
    if (kind !== 1 && kind !== 2) return undefined; // 1=浅色，2=深色，其余（高对比度）不着色
    const isDark = kind === 2;
    if (colorKind === 'muted') return new vscode.ThemeColor('disabledForeground');
    if (colorKind === 'normal') return isDark ? '#FFD0BA' : '#8C3B22';
    if (colorKind === 'warning') return isDark ? '#FFDF6B' : '#9A6700';
    if (colorKind === 'error') return isDark ? '#FFC7C2' : '#CF222E';
    return undefined;
}

/**
 * 更新状态栏：固定单色品牌图标 $(claude-code-zh)，颜色表状态，悬停 4 行说明。
 */
async function updateStatusBar(locator, backup, translator, config) {
    if (!statusBarItem) return;
    const state = await getState(locator, backup);
    const vs = getVisualState(state);
    statusBarItem.text = '$(claude-code-zh)';
    statusBarItem.color = getStatusColor(vs.colorKind);
    const lines = ['Claude Code 汉化', `状态：${vs.label}`];
    if (!vs.hideVersion) {
        const version = locator.getClaudeCodeVersion();
        lines.push(`Claude Code：${version || '未知'}`);
    }
    lines.push('点击打开菜单');
    statusBarItem.tooltip = lines.join('\n');
}

/** 计算覆盖引擎源码、词库与用户前后置规则的完整签名 */
function getFullSignature(translator, config) {
    return computeFullContentSignature(__dirname, translator.getCurrentRules(), config.get('preTranslationRules'), config.get('postTranslationRules'));
}

/** 套用翻译入口：所有套用与还原都进同一进程串行队列；isAuto 区分自动路径与手动路径 */
function applyTranslation(locator, translator, backup, config, silent = false, forceReapply = false, requireStable = false, isAuto = true) {
    return enqueueWriteTask(() =>
        applyTranslationInner(locator, translator, backup, config, silent, forceReapply, requireStable, isAuto)
    );
}

/**
 * 应用翻译主流程：
 * 1. 锁外读取现状、校验基线指纹与污染、识别外部修改；自动遇外部修改直接跳过不弹窗；
 * 2. 短锁内确保干净 .bak 存在并读出基底（首次捕获也受锁保护）；
 * 3. 锁外从基底生成三个目标的新内容并全部过 validateOutput（任一失败则零写入）；
 * 4. 短锁内复核线上文件未被并发改动后，用统一事务原子提交三目标与 meta，失败自动回滚。
 */
async function applyTranslationInner(locator, translator, backup, config, silent, forceReapply, requireStable, isAuto) {
    const s = S();
    const notifyError = (msg) => { if (!silent && !isAuto) vscode.window.showErrorMessage(s.errApplyFail(msg)); };
    try {
        const claudePath = await locator.findClaudeCodeExtension();
        if (!claudePath) {
            if (!silent && !isAuto) vscode.window.showErrorMessage(s.errNoExt);
            return { ok: false, written: 0, reason: 'no-ext' };
        }
        if (extContext) extContext.globalState.update(KEY_LAST_CLAUDE_PATH, claudePath);
        const targets = locator.findTargetFiles
            ? locator.findTargetFiles(claudePath)
            : [{ key: 'webview', label: 'webview/index.js', filePath: locator.findMainFile(claudePath) }].filter(t => t.filePath);
        if (!targets.length) {
            if (!silent && !isAuto) vscode.window.showErrorMessage(s.errNoFile);
            return { ok: false, written: 0, reason: 'no-file' };
        }

        if (requireStable) {
            const stable = await waitForTargetsStable(targets);
            if (!stable) {
                console.warn(s.bakUnstableAuto);
                if (!silent && !isAuto) vscode.window.showWarningMessage(s.bakUnstableAuto);
                return { ok: false, written: 0, reason: 'unstable' };
            }
        }

        const metaPath = path.join(claudePath, META_FILENAME);
        const lockPath = path.join(claudePath, LOCK_FILENAME);
        const useBackup = config.get('createBackup') !== false;

        let claudeVersion = null;
        const pkgTarget = targets.find(t => t.key === 'pkg');
        if (pkgTarget) {
            try { claudeVersion = JSON.parse(fs.readFileSync(pkgTarget.filePath, 'utf8')).version || null; } catch (e) { /* 后面由 meta 补充 */ }
        }
        if (!claudeVersion) claudeVersion = locator.getClaudeCodeVersion();

        // ── 阶段 1（不持锁）：预检查元数据状态、基线指纹、污染与外部修改 ──
        const ms = readMetaState(claudePath);
        if (ms.state === 'corrupt') {
            // meta 文件存在但损坏：绝不退化成 legacy 按中文特征放行（fail-closed）
            console.error(s.errMetaCorrupt);
            if (isAuto) {
                if (extContext) await extContext.globalState.update(KEY_EXTERNAL_MODIFIED, true);
                return { ok: false, written: 0, reason: 'meta-corrupt' };
            }
            throw new Error(s.errMetaCorrupt);
        }
        const meta = ms.state === 'ok' ? ms.meta : null;
        const versionMismatch = !!(meta && meta.claudeVersion && claudeVersion && meta.claudeVersion !== claudeVersion);
        const externalTargets = [];
        const needCapture = new Set();
        const initialLiveHashes = {};   // 阶段 1 采样时刻的线上文件哈希（后续两把锁都与它对照）
        const initialBakHashes = {};    // 阶段 1 采样时刻的 .bak 哈希

        for (const t of targets) {
            const key = t.key || BackupManager.inferTargetKey(t.filePath);
            t.key = key;
            const liveBuf = fs.readFileSync(t.filePath);
            const liveHash = sha256Buffer(liveBuf);
            initialLiveHashes[key] = liveHash;
            const bakPath = backup.backupPathFor(t.filePath);
            const hasBak = fs.existsSync(bakPath);
            const entry = meta && meta.targets ? meta.targets[key] : null;

            if (!useBackup) continue;

            if (hasBak && !versionMismatch) {
                const bakBuf = fs.readFileSync(bakPath);
                const bakHash = sha256Buffer(bakBuf);
                initialBakHashes[key] = bakHash;
                // 有 meta 记录时 .bak 指纹必须与记录一致；两者都必须过污染检测
                if (entry && entry.baselineSha256 && entry.baselineSha256 !== bakHash) {
                    throw new Error(s.errBakTampered(t.label));
                }
                if (backup.isPolluted(bakBuf, t.filePath)) {
                    throw new Error(s.errBakPollutedBase(t.label));
                }
                if (entry) {
                    // 白名单：等于干净基线哈希 或 上次本插件输出哈希（手动还原后等于基线哈希也合法）
                    if (liveHash !== bakHash && liveHash !== entry.lastOutputSha256) externalTargets.push(t);
                } else {
                    // legacy 无 meta 首次迁移：仅放行「等于干净 .bak」或「含本插件中文特征」的线上文件
                    if (liveHash !== bakHash && !backup.isPolluted(liveBuf, t.filePath)) externalTargets.push(t);
                }
            } else {
                // 缺少 .bak，或官方同目录升级导致基线版本过期：需要在锁内重新捕获干净基线
                needCapture.add(key);
                if (backup.isPolluted(liveBuf, t.filePath)) {
                    throw new Error(versionMismatch ? s.errStaleBakDirtyLive : `${s.errNoCleanBak(t.label)}。${s.bakFixAdvice}`);
                }
            }
        }

        if (externalTargets.length) {
            if (isAuto) {
                console.warn('检测到线上文件被外部修改，自动套用已跳过（未覆盖）：', externalTargets.map(t => t.label).join(', '));
                if (extContext) await extContext.globalState.update(KEY_EXTERNAL_MODIFIED, true);
                return { ok: false, written: 0, reason: 'external-modified' };
            }
            const missingBak = externalTargets.some(t => !backup.hasBackup(t.filePath));
            if (missingBak) {
                throw new Error(`${s.errNoCleanBak(externalTargets.map(t => t.label).join(', '))}。${s.bakFixAdvice}`);
            }
            const choice = await vscode.window.showWarningMessage(s.msgExternalConfirm, s.btnOverwriteExternal);
            if (choice !== s.btnOverwriteExternal) return { ok: false, written: 0, reason: 'cancelled' };
        }

        // ── 阶段 2（短锁 1）：复核线上与 .bak 未偏离阶段 1 快照，确保干净基线并读出基底文本 ──
        const baseContents = {};
        const baseHashes = {};
        const lock1 = acquireLockSync(lockPath, { timeoutMs: isAuto ? 0 : 8000 });
        if (!lock1) {
            if (!silent && !isAuto) vscode.window.showWarningMessage(s.warnWriteLocked);
            return { ok: false, written: 0, reason: 'lock' };
        }
        try {
            // 先一次性核对所有目标线上哈希与阶段 1 完全一致，再允许建备份或读取基底
            for (const t of targets) {
                const curLiveHash = sha256Buffer(fs.readFileSync(t.filePath));
                if (curLiveHash !== initialLiveHashes[t.key]) {
                    console.warn(`锁内复核发现线上文件在检查后又被改动（${t.label}），本次放弃`);
                    if (!silent && !isAuto) vscode.window.showWarningMessage(s.warnWriteLocked);
                    return { ok: false, written: 0, reason: 'concurrent-change' };
                }
                if (useBackup && !needCapture.has(t.key) && initialBakHashes[t.key]) {
                    const bakP = backup.backupPathFor(t.filePath);
                    if (!fs.existsSync(bakP) || sha256Buffer(fs.readFileSync(bakP)) !== initialBakHashes[t.key]) {
                        console.warn(`锁内复核发现 .bak 在检查后被改动（${t.label}），本次放弃`);
                        if (!silent && !isAuto) vscode.window.showWarningMessage(s.warnWriteLocked);
                        return { ok: false, written: 0, reason: 'baseline-changed' };
                    }
                }
            }
            for (const t of targets) {
                if (useBackup) {
                    if (needCapture.has(t.key) || !backup.hasBackup(t.filePath)) {
                        if (versionMismatch && backup.hasBackup(t.filePath)) {
                            // 过期 .bak 替换前先确认线上未污染（阶段 1 已查，锁内复查一次）
                            const cur = fs.readFileSync(t.filePath);
                            if (backup.isPolluted(cur, t.filePath)) throw new Error(s.errStaleBakDirtyLive);
                            fs.unlinkSync(backup.backupPathFor(t.filePath));
                        }
                        if (!backup.createBackupSync(t.filePath)) {
                            throw new Error(s.errBackupCreateFailed(t.label, backup.lastError || 'io'));
                        }
                    }
                    const bakRaw = fs.readFileSync(backup.backupPathFor(t.filePath));
                    if (backup.isPolluted(bakRaw, t.filePath)) throw new Error(s.errBakPollutedBase(t.label));
                    baseContents[t.key] = bakRaw.toString('utf8');
                    baseHashes[t.key] = sha256Buffer(bakRaw);
                } else {
                    const liveText = fs.readFileSync(t.filePath, 'utf8');
                    if (backup.isPolluted(liveText, t.filePath)) throw new Error(s.errNoCleanBak(t.label));
                    baseContents[t.key] = liveText;
                    baseHashes[t.key] = null;
                }
            }
        } finally {
            lock1.release();
        }

        // ── 阶段 3（锁外内存计算）：全部目标翻译并预检通过后，才进入提交阶段 ──
        const planned = [];
        const nextMeta = {
            schemaVersion: META_SCHEMA_VERSION,
            claudeVersion,
            updatedAt: new Date().toISOString(),
            targets: {},
        };
        for (const t of targets) {
            const translated = await translator.translate(baseContents[t.key], t.key);
            translator.validateOutput(translated, t.key);
            planned.push({ filePath: t.filePath, content: translated });
            if (useBackup && baseHashes[t.key]) {
                nextMeta.targets[t.key] = {
                    baselineSha256: baseHashes[t.key],
                    lastOutputSha256: sha256Buffer(Buffer.from(translated, 'utf8')),
                };
            }
        }

        // ── 阶段 4（短锁 2）：复核线上未变，原子提交三目标与 meta，失败整体回滚 ──
        let txResult = null;
        const lock2 = acquireLockSync(lockPath, { timeoutMs: isAuto ? 0 : 8000 });
        if (!lock2) {
            if (!silent && !isAuto) vscode.window.showWarningMessage(s.warnWriteLocked);
            return { ok: false, written: 0, reason: 'lock' };
        }
        try {
            for (const t of targets) {
                const nowHash = sha256Buffer(fs.readFileSync(t.filePath));
                if (nowHash !== initialLiveHashes[t.key]) {
                    console.warn(`提交前检测到 ${t.label} 线上文件被并发改动，本次未写入`);
                    return { ok: false, written: 0, reason: 'concurrent-change' };
                }
                if (useBackup && baseHashes[t.key]) {
                    const bakNowHash = sha256Buffer(fs.readFileSync(backup.backupPathFor(t.filePath)));
                    if (bakNowHash !== baseHashes[t.key]) {
                        console.warn(`提交前检测到 ${t.label} 的 .bak 被并发改动，本次未写入`);
                        return { ok: false, written: 0, reason: 'baseline-changed' };
                    }
                }
            }
            txResult = commitFileTransactionSync(planned, {
                metaPath: useBackup ? metaPath : null,
                metaContent: useBackup ? JSON.stringify(nextMeta, null, 2) : null,
            });
        } finally {
            lock2.release();
        }
        if (!txResult.ok) {
            throw new Error(`写入事务失败${txResult.rolledBack ? '（已回滚全部改动）' : '（回滚不完整，请检查官方扩展）'}：${txResult.error}`);
        }

        if (extContext) {
            await extContext.globalState.update(KEY_LAST_TRANSLATION, getFullSignature(translator, config));
            await extContext.globalState.update(KEY_EXTERNAL_MODIFIED, false);
            const allSkipped = [];
            for (const t of targets) {
                const list = (translator.skippedGroupsByTarget && translator.skippedGroupsByTarget[t.key]) || [];
                allSkipped.push(...list);
            }
            await extContext.globalState.update(KEY_LAST_SKIPPED_GROUPS, allSkipped);
        }

        const written = txResult.written.length;
        if (written > 0) webviewStale = true;

        // 清单被改写时同步扫描缓存，必须 await 完成后才刷新状态栏、弹成功通知或进入自动重载
        await syncManifestCacheSafe(claudePath);
        lastOperationError = null;
        // 先立即刷新状态栏颜色与提示，再异步弹通知（通知不阻塞状态栏，也不占用写盘串行队列）
        updateStatusBar(locator, backup, translator, config);
        if (!isAuto && !silent && config.get('showNotifications') !== false) {
            if (written > 0) {
                vscode.window.showInformationMessage(s.applySuccess, s.btnReloadNow, s.btnLater).then(choice => {
                    if (choice === s.btnReloadNow) reloadWindowUnified(locator);
                });
            } else {
                vscode.window.showInformationMessage(s.msgAlreadyApplied);
            }
        }
        return { ok: true, written };
    } catch (error) {
        lastOperationError = error && error.message ? String(error.message) : String(error);
        notifyError(error.message);
        console.error(error);
        return { ok: false, written: 0, reason: 'error', error: error.message };
    }
}

/**
 * 标题栏 $(sync) 按钮：重新应用翻译并直接重新加载整个窗口。
 * 不用 workbench.action.webview.reloadWebviewAction 就地重载：它刷不到宿主 extension.js / package.json，
 * 且会让编辑器分页里的 Claude 对话重载后空白；整窗重载可通过官方序列化器原样恢复对话。
 */
async function reloadClaudeUi(locator, translator, backup, config) {
    if (extContext) await extContext.globalState.update(KEY_RESTORED, false);
    const res = await applyTranslation(locator, translator, backup, config, true, true, false, false);
    if (!res.ok) {
        updateStatusBar(locator, backup, translator, config);
        return;
    }
    webviewStale = false;
    await reloadWindowUnified(locator);
}

/**
 * 启动／更新后刚写入新翻译时提示一次是否重载整个窗口（autoReloadClaudeUi 开启时直接重载）。
 */
async function offerUiReload(locator, translator, backup, config) {
    const s = S();
    if (config.get('autoReloadClaudeUi')) {
        await reloadWindowUnified(locator);
        return;
    }
    if (config.get('showNotifications') === false) return;
    const choice = await vscode.window.showInformationMessage(s.uiApplyPending, s.btnReloadNow, s.btnLater);
    if (choice === s.btnReloadNow) {
        await reloadWindowUnified(locator);
    }
}

/**
 * 还原官方原版（并记住用户选择，避免下次启动又自动套用）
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

        const metaPath = path.join(claudePath, META_FILENAME);
        const lockPath = path.join(claudePath, LOCK_FILENAME);
        // 手动还原与套用走同一把跨窗口短锁与同一事务协议，杜绝两窗口交叉写盘
        const lock = acquireLockSync(lockPath, { timeoutMs: 8000 });
        if (!lock) { vscode.window.showWarningMessage(s.warnWriteLocked); return; }
        try {
            const meta = readMeta(claudePath);
            const updates = [];
            const nextMeta = meta ? JSON.parse(JSON.stringify(meta)) : buildEmptyMeta(locator.getClaudeCodeVersion());
            nextMeta.targets = nextMeta.targets || {};
            for (const target of targets) {
                const key = target.key || BackupManager.inferTargetKey(target.filePath);
                const bakPath = backup.backupPathFor(target.filePath);
                if (!fs.existsSync(bakPath)) {
                    lastOperationError = s.errNoBackup;
                    vscode.window.showErrorMessage(s.errNoBackup);
                    updateStatusBar(locator, backup, null, config);
                    return;
                }
                const bakRaw = fs.readFileSync(bakPath);
                const bakHash = sha256Buffer(bakRaw);
                const entry = meta && meta.targets ? meta.targets[key] : null;
                if (entry && entry.baselineSha256 && entry.baselineSha256 !== bakHash) {
                    lastOperationError = s.errBakTampered(target.label);
                    vscode.window.showErrorMessage(s.errBakTampered(target.label));
                    updateStatusBar(locator, backup, null, config);
                    return;
                }
                if (backup.isPolluted(bakRaw, target.filePath)) {
                    lastOperationError = s.errBakPolluted;
                    vscode.window.showErrorMessage(s.errBakPolluted);
                    updateStatusBar(locator, backup, null, config);
                    return;
                }
                updates.push({ filePath: target.filePath, content: bakRaw });
                nextMeta.targets[key] = { baselineSha256: bakHash, lastOutputSha256: bakHash };
            }
            const tx = commitFileTransactionSync(updates, {
                metaPath,
                metaContent: JSON.stringify(nextMeta, null, 2),
            });
            if (!tx.ok) {
                lastOperationError = String(tx.error || 'restore tx failed');
                vscode.window.showErrorMessage(s.errRestoreFail(tx.error));
                updateStatusBar(locator, backup, null, config);
                return;
            }
        } finally {
            lock.release();
        }

        await syncManifestCacheSafe(claudePath);
        webviewStale = false;
        lastOperationError = null;
        if (extContext) {
            await extContext.globalState.update(KEY_RESTORED, true);
            await extContext.globalState.update(KEY_EXTERNAL_MODIFIED, false);
            await extContext.globalState.update(KEY_LAST_SKIPPED_GROUPS, []);
        }

        updateStatusBar(locator, backup, null, config);
        if (config.get('showNotifications') !== false) {
            vscode.window.showInformationMessage(
                s.restoreSuccess, s.btnReloadNow, s.btnLater
            ).then(choice => {
                if (choice === s.btnReloadNow) reloadWindowUnified(locator);
            });
        }
    } catch (error) {
        lastOperationError = error.message;
        vscode.window.showErrorMessage(s.errRestoreFail(error.message));
        updateStatusBar(locator, backup, null, config);
        console.error(error);
    }
}
/**
 * 扩展宿主退出时调用：
 * 1. 正常重载窗口 / 关闭 VS Code：extensions.json 里仍有本扩展，不做任何事；
 * 2. 用户点过「卸载」后重载窗口 / 点「重新启动扩展」/ 关闭 VS Code：
 *    extensions.json 已除名本扩展，在短锁内用校验过指纹的干净 .bak 同步还原官方三文件，全部成功后删除 .bak 与 meta。
 * 注意：全程同步、不弹窗、不 await，确保在宿主 5 秒停用时限内落盘完成。
 */
function deactivate() {
    if (onDidChangeTimer) { clearTimeout(onDidChangeTimer); onDidChangeTimer = null; }
    if (startupApplyTimer) { clearTimeout(startupApplyTimer); startupApplyTimer = null; }
    if (!extContext || !extContext.extensionPath) return;

    try {
        const extensionsDir = path.dirname(extContext.extensionPath);
        // 停用阶段不读用户配置（避免配置服务关闭时报错），仅加载内置规则做 .bak 污染检测
        const translator = new Translator({ get: () => undefined });
        const backup = new BackupManager({ get: () => true }, createPollutionChecker(translator));
        const result = BackupManager.restoreOfficialOnUninstall({
            extensionsDir,
            ownExtensionId: OWN_EXTENSION_ID,
            lastKnownClaudePath: extContext.globalState.get(KEY_LAST_CLAUDE_PATH) || null,
            backupManager: backup,
        });
        // 卸载自动还原若改写了官方文件，用同步写在宿主退出前同步扫描缓存 manifest
        const scanCacheReports = [];
        if (result && Array.isArray(result.restored) && result.restored.length) {
            const dirs = new Set();
            for (const fp of result.restored) {
                const parent = path.dirname(fp);
                dirs.add(path.basename(fp).toLowerCase() === 'index.js' ? path.dirname(parent) : parent);
            }
            for (const dir of dirs) scanCacheReports.push({ claudeDir: dir, report: syncManifestCacheSafeSync(dir) });
        }
        console.log('卸载还原检查完成：', JSON.stringify({ ...result, scanCache: scanCacheReports }));
    } catch (error) {
        console.error('卸载还原异常：', error);
    }
}

module.exports = { activate, deactivate };
