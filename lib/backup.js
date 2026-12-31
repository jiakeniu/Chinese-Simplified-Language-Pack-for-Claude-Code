const fs = require('fs');
const path = require('path');
const {
    META_FILENAME,
    LOCK_FILENAME,
    sha256Buffer,
    atomicWriteBufferSync,
    readMeta,
    acquireLockSync,
} = require('./writeSafety');

/**
 * 备份管理器：负责建立与还原官方原始英文备份（.bak）
 *
 * 安全约束：
 * - 绝不把已含本包中文翻译特征的文件备份成原始 .bak；
 * - 绝不用疑似污染的 .bak 还原或作为重打基底；
 * - 污染检测器自身异常时按“污染/可疑”处理（fail-closed），绝不放行；
 * - 读写均用 Buffer 与临时文件原子改名，保证字节逐字节一致。
 */
class BackupManager {
    constructor(config, isPollutedFn = null) {
        this.config = config || { get: () => true };
        this.isPollutedFn = isPollutedFn;
        this.lastError = null;
    }

    /** 由文件路径推断目标类型（webview / host / pkg） */
    static inferTargetKey(filePath) {
        const base = path.basename(filePath || '');
        if (base === 'package.json') return 'pkg';
        if (base === 'extension.js') return 'host';
        return 'webview';
    }

    /** 检测内容是否被本包中文补丁污染；检测器抛错时按污染处理（安全优先） */
    isPolluted(content, filePath) {
        if (typeof this.isPollutedFn !== 'function') return false;
        try {
            const text = Buffer.isBuffer(content) ? content.toString('utf8') : content;
            return Boolean(this.isPollutedFn(text, filePath));
        } catch (e) {
            console.error('检测备份污染特征时出错，按可疑文件拒绝处理：', e);
            return true;
        }
    }

    backupPathFor(filePath) {
        return filePath + '.bak';
    }

    /** 建立原始备份（已存在则校验其未污染后直接复用，不覆写） */
    async createBackup(filePath) {
        return this.createBackupSync(filePath);
    }

    /** 同步建立原始备份；成功返回 true，失败返回 false 并设置 lastError */
    createBackupSync(filePath) {
        const backupPath = this.backupPathFor(filePath);
        this.lastError = null;
        try {
            if (fs.existsSync(backupPath)) {
                const existingBak = fs.readFileSync(backupPath);
                if (this.isPolluted(existingBak, filePath)) {
                    this.lastError = 'polluted';
                    console.error('已有 .bak 疑似被中文翻译内容污染，拒绝复用：', backupPath);
                    return false;
                }
                return true;
            }
            if (!fs.existsSync(filePath)) {
                this.lastError = 'missing';
                console.error('来源文件不存在，拒绝建立备份：', filePath);
                return false;
            }
            const raw = fs.readFileSync(filePath);
            if (raw.length < 10) {
                this.lastError = 'empty';
                console.error('来源文件为空或过小，拒绝建立备份：', filePath);
                return false;
            }
            if (this.isPolluted(raw, filePath)) {
                this.lastError = 'polluted';
                console.error('来源文件已含本包中文翻译特征，拒绝备份为原始 .bak：', filePath);
                return false;
            }
            atomicWriteBufferSync(backupPath, raw);
            return true;
        } catch (error) {
            this.lastError = error && error.message ? String(error.message) : 'io';
            console.error('备份建立失败：', error);
            return false;
        }
    }

    /** 将备份还原回原文件（异步包装，内部走同步实现） */
    async restoreBackup(filePath) {
        return this.restoreBackupSync(filePath);
    }

    /** 同步还原备份；若 .bak 不存在或疑似被污染则拒绝覆盖并返回 false */
    restoreBackupSync(filePath) {
        const backupPath = this.backupPathFor(filePath);
        this.lastError = null;
        try {
            if (!fs.existsSync(backupPath)) {
                this.lastError = 'missing';
                return false;
            }
            const bakRaw = fs.readFileSync(backupPath);
            if (this.isPolluted(bakRaw, filePath)) {
                this.lastError = 'polluted';
                console.error('备份 .bak 疑似被中文翻译内容污染，拒绝还原：', backupPath);
                return false;
            }
            atomicWriteBufferSync(filePath, bakRaw);
            return true;
        } catch (error) {
            this.lastError = error && error.message ? String(error.message) : 'io';
            console.error('备份还原失败：', error);
            return false;
        }
    }

    /** 读取原始英文备份文本（供幂等翻译作为基底） */
    readBackup(filePath) {
        const backupPath = this.backupPathFor(filePath);
        try {
            if (!fs.existsSync(backupPath)) return null;
            return fs.readFileSync(backupPath, 'utf8');
        } catch (e) {
            return null;
        }
    }

    /** 删除指定目标对应的 .bak 备份 */
    deleteBackup(filePath) {
        const backupPath = this.backupPathFor(filePath);
        try {
            if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
            return true;
        } catch (error) {
            return false;
        }
    }

    /** 备份是否存在 */
    hasBackup(filePath) {
        return fs.existsSync(this.backupPathFor(filePath));
    }
}

/**
 * 读取 extensions.json 判断本扩展是否已被除名：present / absent / unknown
 * 读不到或格式异常一律返回 unknown，调用方绝不据此还原。
 */
function readOwnManifestState(extensionsDir, ownExtensionId) {
    try {
        const manifestPath = path.join(extensionsDir, 'extensions.json');
        const list = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (!Array.isArray(list)) return 'unknown';
        const target = ownExtensionId.toLowerCase();
        const found = list.some(item =>
            item && item.identifier && typeof item.identifier.id === 'string'
            && item.identifier.id.toLowerCase() === target
        );
        return found ? 'present' : 'absent';
    } catch (e) {
        return 'unknown';
    }
}

/** 比较目录名中的版本号，新的排前面（避免字符串排序把 2.1.9 排在 2.1.10 后面） */
function compareClaudeDirDesc(a, b) {
    const numParts = (name) => name.match(/\d+/g).map(Number);
    const pa = numParts(a);
    const pb = numParts(b);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const x = pa[i] || 0;
        const y = pb[i] || 0;
        if (x !== y) return y - x;
    }
    return b.localeCompare(a);
}

/** 同步列出扩展目录下的官方 Claude Code 目录（新的在前，忽略点开头的目录） */
function listClaudeDirs(extensionsDir, prefix = 'anthropic.claude-code') {
    const out = [];
    let entries = [];
    try {
        entries = fs.readdirSync(extensionsDir);
    } catch (e) {
        return out;
    }
    const lowerPrefix = prefix.toLowerCase();
    for (const name of entries) {
        if (name.startsWith('.')) continue;
        if (!name.toLowerCase().startsWith(lowerPrefix)) continue;
        const full = path.join(extensionsDir, name);
        try {
            if (fs.statSync(full).isDirectory()) out.push(full);
        } catch (e) { /* 忽略无法访问的目录 */ }
    }
    return out.sort((a, b) => compareClaudeDirDesc(path.basename(a), path.basename(b)));
}

/** 默认三目标文件列表（与 lib/locator.js 保持一致） */
function defaultTargetFiles(claudeDir) {
    return [
        path.join(claudeDir, 'webview', 'index.js'),
        path.join(claudeDir, 'extension.js'),
        path.join(claudeDir, 'package.json'),
    ].filter(p => fs.existsSync(p));
}

/**
 * 卸载后自动还原（在扩展宿主退出 deactivate 中同步执行）：
 * - 只有 extensions.json 已除名本扩展才执行；
 * - 在 Claude 目录短锁内用通过指纹与污染校验的 .bak 同步还原；
 * - 全部目标成功后才删除 .bak 与 meta.json；任一失败保留剩余 .bak 与 meta 供下次恢复。
 */
function restoreOfficialOnUninstall({
    extensionsDir,
    ownExtensionId,
    lastKnownClaudePath = null,
    backupManager,
    claudePrefix = 'anthropic.claude-code',
}) {
    if (!extensionsDir || !ownExtensionId || !backupManager) {
        return { action: 'skip', reason: 'bad-args', restored: [], failed: [] };
    }
    const manifestState = readOwnManifestState(extensionsDir, ownExtensionId);
    if (manifestState !== 'absent') {
        return { action: 'skip', reason: manifestState, restored: [], failed: [] };
    }

    const candidates = listClaudeDirs(extensionsDir, claudePrefix);
    if (lastKnownClaudePath && !candidates.includes(lastKnownClaudePath) && fs.existsSync(lastKnownClaudePath)) {
        candidates.push(lastKnownClaudePath);
    }

    const restored = [];
    const failed = [];
    const allRel = ['webview/index.js', 'extension.js', 'package.json'];
    for (const dir of candidates) {
        const allTargets = allRel.map(rel => path.join(dir, rel));
        const bakTargets = allTargets.filter(p => fs.existsSync(backupManager.backupPathFor(p)));
        const metaPath = path.join(dir, META_FILENAME);
        // 没有 .bak 但残留 meta（例如上次 meta 删除失败）也要进入清理重试
        if (!bakTargets.length && !fs.existsSync(metaPath)) continue;

        const lock = acquireLockSync(path.join(dir, LOCK_FILENAME), { timeoutMs: 2500 });
        if (!lock) {
            failed.push({ filePath: dir, error: 'lock-timeout' });
            continue;
        }
        try {
            // 卸载场景已处于卸载流程，meta 若损坏只退回 .bak 自身的 fail-closed 污染检测，不阻塞恢复官方文件
            const meta = readMeta(dir);
            let dirRestoreFailed = 0;
            for (const filePath of bakTargets) {
                const key = BackupManager.inferTargetKey(filePath);
                const entry = meta && meta.targets ? meta.targets[key] : null;
                if (entry && entry.baselineSha256) {
                    try {
                        const bakHash = sha256Buffer(fs.readFileSync(backupManager.backupPathFor(filePath)));
                        if (bakHash !== entry.baselineSha256) {
                            failed.push({ filePath, error: 'baseline-hash-mismatch' });
                            dirRestoreFailed++;
                            continue;
                        }
                    } catch (e) {
                        failed.push({ filePath, error: 'bak-unreadable' });
                        dirRestoreFailed++;
                        continue;
                    }
                }
                const ok = backupManager.restoreBackupSync(filePath);
                if (ok) {
                    restored.push(filePath);
                } else {
                    failed.push({ filePath, error: backupManager.lastError });
                    dirRestoreFailed++;
                }
            }
            if (dirRestoreFailed === 0) {
                // 全部还原成功才清理 .bak 与 meta；任何删除失败/删后仍存在都记入 failed，保证下次可重试
                for (const t of allTargets) {
                    const bakP = backupManager.backupPathFor(t);
                    if (!fs.existsSync(bakP)) continue;
                    try { fs.unlinkSync(bakP); } catch (e) { /* 下面用 existsSync 统一判定 */ }
                    if (fs.existsSync(bakP)) failed.push({ filePath: bakP, error: 'cleanup-failed' });
                }
                if (fs.existsSync(metaPath)) {
                    try { fs.unlinkSync(metaPath); } catch (e) { /* 下面统一判定 */ }
                    if (fs.existsSync(metaPath)) failed.push({ filePath: metaPath, error: 'cleanup-failed' });
                }
            }
        } finally {
            lock.release();
        }
    }

    const action = failed.length ? 'partial' : (restored.length ? 'restored' : 'noop');
    return { action, reason: 'uninstalled', restored, failed };
}

module.exports = BackupManager;
module.exports.restoreOfficialOnUninstall = restoreOfficialOnUninstall;
module.exports.readOwnManifestState = readOwnManifestState;
