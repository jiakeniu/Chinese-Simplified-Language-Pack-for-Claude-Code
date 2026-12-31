'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * 同步 VS Code 用户扩展扫描缓存里 Claude Code 的 manifest。
 *
 * 原因：VS Code 启动时优先读 CachedProfilesData/<配置档>/extensions.user[.<语言>].cache，
 * 随后经 3 秒节流器延迟重扫磁盘并深度比对。若本插件改写了 Claude Code 的 package.json
 * 而缓存未同步，校验会删除缓存并触发 onDidChangeCache，弹出官方通知
 * 「扩展在磁盘上已被修改。请重新加载窗口。」。
 *
 * 安全原则：
 * - 只改目标安装目录 + 目标扩展 ID 匹配项的 manifest，其他字段与其他扩展一律不动；
 * - 序列化结果与原文件完全相同时不写盘；
 * - 临时文件 + 原子替换；任何格式不符、占用或写盘失败都不抛错影响汉化或重载。
 *
 * 返回报告（同步与异步版一致）：
 * {
 *   matched:   含 Claude Code 目标项的缓存文件数（含写失败与已一致的项），
 *   updated:   实际成功写盘的缓存文件数，
 *   unchanged: 已一致而未写盘的缓存文件数，
 *   skipped:   [{ file, reason }]，reason 取值：
 *              'no-cache-dir'（缓存根目录不存在）、'no-matching-entry'（无匹配扩展项）、
 *              'invalid-cache'（JSON 损坏或 result 非数组）、'write-failed'（写盘或重命名失败）
 * }
 */

const CACHE_FILE_RE = /^extensions\.user(\.[a-z0-9-]+)?\.cache$/i;

function emptyReport() {
    return { matched: 0, updated: 0, unchanged: 0, skipped: [] };
}

function normalizeDir(p, platform = process.platform) {
    let s = String(p || '').replace(/\\/g, '/');
    if (platform === 'win32') {
        s = s.replace(/^\/([A-Za-z]:)/, '$1').toLowerCase();
    }
    return s.replace(/\/+$/, '');
}

/** 与 VS Code 扫描器保持一致的 manifest 规范化（Claude 清单无 %...% 占位符，无需本地化） */
function buildManifest(pkgFile) {
    const manifest = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
    if (!manifest.publisher) manifest.publisher = 'undefined_publisher';
    delete manifest.__metadata;
    if (manifest.enabledApiProposals) {
        manifest.originalEnabledApiProposals = manifest.enabledApiProposals;
        manifest.enabledApiProposals = manifest.enabledApiProposals.map((s) => String(s).split('@')[0]);
    }
    return manifest;
}

/**
 * 解析单个缓存并计算替换文本。
 * 返回 { kind: 'invalid' } | { kind: 'no-match' } | { kind: 'matched', nextRaw: string|null }
 * 其中 nextRaw 为 null 表示内容已一致、无需写盘。
 */
function computeUpdatedCacheText(raw, manifest, targetDirNorm, expectedId, platform) {
    let data;
    try { data = JSON.parse(raw); } catch (e) { return { kind: 'invalid' }; }
    if (!data || !Array.isArray(data.result)) return { kind: 'invalid' };
    let touched = false;
    for (const item of data.result) {
        if (!item || typeof item !== 'object') continue;
        const loc = item.location || {};
        const locPath = loc.fsPath || loc.path;
        if (!locPath || normalizeDir(locPath, platform) !== targetDirNorm) continue;
        if (!item.identifier || String(item.identifier.id).toLowerCase() !== expectedId) continue;
        item.manifest = JSON.parse(JSON.stringify(manifest));
        touched = true;
    }
    if (!touched) return { kind: 'no-match' };
    const nextRaw = JSON.stringify(data);
    return { kind: 'matched', nextRaw: nextRaw === raw ? null : nextRaw };
}

function atomicWriteSync(filePath, text) {
    const tmpPath = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
        fs.writeFileSync(tmpPath, text, 'utf8');
        fs.renameSync(tmpPath, filePath);
    } finally {
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (e) { /* 忽略清理异常 */ }
    }
}

async function atomicWrite(filePath, text) {
    const tmpPath = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
        await fs.promises.writeFile(tmpPath, text, 'utf8');
        await fs.promises.rename(tmpPath, filePath);
    } finally {
        try { await fs.promises.unlink(tmpPath); } catch (e) { /* 已重命名或不存在 */ }
    }
}

function collectCacheFilesSync(cacheRoot) {
    const out = [];
    let profs;
    try { profs = fs.readdirSync(cacheRoot); } catch (e) { return out; }
    for (const prof of profs) {
        const profDir = path.join(cacheRoot, prof);
        let names;
        try {
            if (!fs.statSync(profDir).isDirectory()) continue;
            names = fs.readdirSync(profDir);
        } catch (e) { continue; }
        for (const name of names) {
            if (CACHE_FILE_RE.test(name)) out.push(path.join(profDir, name));
        }
    }
    return out;
}

async function collectCacheFiles(cacheRoot) {
    const out = [];
    let profs;
    try { profs = await fs.promises.readdir(cacheRoot); } catch (e) { return out; }
    for (const prof of profs) {
        const profDir = path.join(cacheRoot, prof);
        let names;
        try {
            if (!(await fs.promises.stat(profDir)).isDirectory()) continue;
            names = await fs.promises.readdir(profDir);
        } catch (e) { continue; }
        for (const name of names) {
            if (CACHE_FILE_RE.test(name)) out.push(path.join(profDir, name));
        }
    }
    return out;
}

function prepareTarget(pkgFile, platform) {
    const manifest = buildManifest(pkgFile);
    const targetDirNorm = normalizeDir(path.dirname(pkgFile), platform);
    const expectedId = `${manifest.publisher}.${manifest.name}`.toLowerCase();
    return { manifest, targetDirNorm, expectedId };
}

/** 同步版：供卸载还原等扩展宿主即将退出的路径使用，绝不抛异常，返回报告对象 */
function syncManifestCacheSync(pkgFile, userDataDir, platform = process.platform) {
    const report = emptyReport();
    const cacheRoot = userDataDir ? path.join(userDataDir, 'CachedProfilesData') : String(userDataDir || '');
    try {
        if (!pkgFile || !userDataDir || !fs.existsSync(cacheRoot)) {
            report.skipped.push({ file: cacheRoot, reason: 'no-cache-dir' });
            return report;
        }
        const { manifest, targetDirNorm, expectedId } = prepareTarget(pkgFile, platform);
        for (const cacheFile of collectCacheFilesSync(cacheRoot)) {
            let comp;
            try {
                comp = computeUpdatedCacheText(fs.readFileSync(cacheFile, 'utf8'), manifest, targetDirNorm, expectedId, platform);
            } catch (e) {
                report.skipped.push({ file: cacheFile, reason: 'invalid-cache' });
                continue;
            }
            if (comp.kind === 'invalid') { report.skipped.push({ file: cacheFile, reason: 'invalid-cache' }); continue; }
            if (comp.kind === 'no-match') { report.skipped.push({ file: cacheFile, reason: 'no-matching-entry' }); continue; }
            report.matched++;
            if (comp.nextRaw === null) { report.unchanged++; continue; }
            try {
                atomicWriteSync(cacheFile, comp.nextRaw);
                report.updated++;
            } catch (e) {
                report.skipped.push({ file: cacheFile, reason: 'write-failed' });
            }
        }
        return report;
    } catch (e) {
        report.skipped.push({ file: cacheRoot, reason: 'invalid-cache' });
        return report;
    }
}

/** 异步原子写版：调用方必须 await 完成后再发成功通知或触发重载；绝不抛异常，返回报告对象 */
async function syncManifestCache(pkgFile, userDataDir, platform = process.platform) {
    const report = emptyReport();
    const cacheRoot = userDataDir ? path.join(userDataDir, 'CachedProfilesData') : String(userDataDir || '');
    try {
        if (!pkgFile || !userDataDir || !fs.existsSync(cacheRoot)) {
            report.skipped.push({ file: cacheRoot, reason: 'no-cache-dir' });
            return report;
        }
        const { manifest, targetDirNorm, expectedId } = prepareTarget(pkgFile, platform);
        for (const cacheFile of await collectCacheFiles(cacheRoot)) {
            let comp;
            try {
                comp = computeUpdatedCacheText(await fs.promises.readFile(cacheFile, 'utf8'), manifest, targetDirNorm, expectedId, platform);
            } catch (e) {
                report.skipped.push({ file: cacheFile, reason: 'invalid-cache' });
                continue;
            }
            if (comp.kind === 'invalid') { report.skipped.push({ file: cacheFile, reason: 'invalid-cache' }); continue; }
            if (comp.kind === 'no-match') { report.skipped.push({ file: cacheFile, reason: 'no-matching-entry' }); continue; }
            report.matched++;
            if (comp.nextRaw === null) { report.unchanged++; continue; }
            try {
                await atomicWrite(cacheFile, comp.nextRaw);
                report.updated++;
            } catch (e) {
                report.skipped.push({ file: cacheFile, reason: 'write-failed' });
            }
        }
        return report;
    } catch (e) {
        report.skipped.push({ file: cacheRoot, reason: 'invalid-cache' });
        return report;
    }
}

/** 从 VS Code context.globalStorageUri 推导 userDataDir（.../User/globalStorage/<extId> 上三级） */
function resolveUserDataDir(context, platform = process.platform, env = process.env) {
    if (context && context.globalStorageUri && context.globalStorageUri.fsPath) {
        return path.resolve(context.globalStorageUri.fsPath, '..', '..', '..');
    }
    if (platform === 'win32' && env.APPDATA) return path.join(env.APPDATA, 'Code');
    if (platform === 'darwin') return path.join(env.HOME || '', 'Library', 'Application Support', 'Code');
    if (env.XDG_CONFIG_HOME) return path.join(env.XDG_CONFIG_HOME, 'Code');
    return path.join(env.HOME || '', '.config', 'Code');
}

module.exports = {
    syncManifestCache,
    syncManifestCacheSync,
    resolveUserDataDir,
    buildManifest,
};
