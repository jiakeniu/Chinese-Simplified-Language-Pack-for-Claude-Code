const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * 写盘安全底座（纯 Node 实现，不依赖 vscode API）：
 * - SHA-256 哈希；
 * - 同目录临时文件 + 原子改名写入；
 * - 多文件 + 元数据统一提交，任一步失败回滚已写文件；
 * - 跨窗口非阻塞短锁（wx 原子创建、PID 存活判断、随机 token 校验持有者）；
 * - 覆盖引擎代码与规则的全内容签名。
 */

const META_FILENAME = '.claude-code-zh.meta.json';
const LOCK_FILENAME = '.claude-code-zh.lock';
const META_SCHEMA_VERSION = 1;

// 同步休眠用的共享缓冲（仅创建一次）
const sleepCell = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
    if (ms <= 0) return;
    try {
        Atomics.wait(sleepCell, 0, 0, ms);
    } catch (e) { /* 不支持时直接继续 */ }
}

function sha256Buffer(buf) {
    return crypto.createHash('sha256').update(buf).digest('hex');
}

function toBuffer(content) {
    return Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
}

/** 同目录临时文件写入再原子改名，避免留下半截文件 */
function atomicWriteBufferSync(filePath, buf) {
    const data = toBuffer(buf);
    const tmpPath = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
        fs.writeFileSync(tmpPath, data);
        fs.renameSync(tmpPath, filePath);
    } finally {
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (e) { /* ignore */ }
    }
}

/**
 * 读取元数据并区分三种状态：
 * missing（文件不存在，允许老用户 legacy 迁移一次）/
 * ok（读取成功且结构合法）/
 * corrupt（文件存在但不可读、JSON 损坏或结构非法，调用方必须 fail-closed，不得降级为 legacy）。
 */
function readMetaState(claudeDir) {
    const p = path.join(claudeDir, META_FILENAME);
    let exists = false;
    try { exists = fs.existsSync(p); } catch (e) { return { state: 'corrupt', meta: null }; }
    if (!exists) return { state: 'missing', meta: null };
    try {
        const obj = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { state: 'corrupt', meta: null };
        if (!obj.targets || typeof obj.targets !== 'object' || Array.isArray(obj.targets)) {
            return { state: 'corrupt', meta: null };
        }
        return { state: 'ok', meta: obj };
    } catch (e) {
        return { state: 'corrupt', meta: null };
    }
}

/** 只取有效元数据；不存在或损坏均返回 null（新代码判断缺失/损坏请用 readMetaState） */
function readMeta(claudeDir) {
    const r = readMetaState(claudeDir);
    return r.state === 'ok' ? r.meta : null;
}

function buildEmptyMeta(claudeVersion) {
    return {
        schemaVersion: META_SCHEMA_VERSION,
        claudeVersion: claudeVersion || null,
        updatedAt: new Date().toISOString(),
        targets: {},
    };
}

/** 检查进程是否仍存活（同机 PID 测试） */
function isPidAlive(pid) {
    if (!pid || typeof pid !== 'number' || pid <= 0) return false;
    if (pid === process.pid) return true;
    try {
        process.kill(pid, 0);
        return true;
    } catch (err) {
        return err && err.code === 'EPERM';
    }
}

/**
 * 尝试获取跨窗口短锁（同步）。
 * 非阻塞调用（timeoutMs=0）在锁被占用时立即返回 null，绝不排队等待；
 * timeoutMs>0 时最多短暂等待指定毫秒数（仅供手动命令或停用阶段使用）。
 */
function acquireLockSync(lockPath, options = {}) {
    const timeoutMs = options.timeoutMs || 0;
    const staleMs = options.staleMs || 30000;
    const maxStaleMs = options.maxStaleMs || 120000;
    const deadline = Date.now() + timeoutMs;

    for (;;) {
        const token = crypto.randomUUID();
        let fd = null;
        try {
            fd = fs.openSync(lockPath, 'wx');
            const payload = JSON.stringify({ pid: process.pid, token, createdAt: Date.now() });
            fs.writeSync(fd, payload, 0, 'utf8');
            fs.closeSync(fd);
            fd = null;

            let released = false;
            return {
                lockPath,
                token,
                release() {
                    if (released) return;
                    released = true;
                    try {
                        const cur = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
                        // 只删自己持有的锁，绝不误删后来者重建的锁
                        if (cur && cur.token === token) fs.unlinkSync(lockPath);
                    } catch (e) { /* 锁已不存在时忽略 */ }
                },
            };
        } catch (err) {
            if (fd !== null) {
                try { fs.closeSync(fd); } catch (e) { /* ignore */ }
            }
            if (err && err.code !== 'EEXIST') return null;
        }

        // EEXIST：检查是否为可清理的陈旧锁
        try {
            const raw = fs.readFileSync(lockPath, 'utf8');
            const info = JSON.parse(raw);
            const st = fs.statSync(lockPath);
            const created = Number(info.createdAt) || st.mtimeMs;
            const age = Date.now() - created;
            if (age > staleMs && (!isPidAlive(Number(info.pid)) || age > maxStaleMs)) {
                // 二次确认文件未被他人重建后再删
                if (fs.readFileSync(lockPath, 'utf8') === raw) {
                    try { fs.unlinkSync(lockPath); } catch (e) { /* 可能已被别的窗口清理 */ }
                    continue;
                }
            }
        } catch (e) {
            // 锁文件刚被释放或正被创建，直接进入重试判断
        }

        if (Date.now() >= deadline) return null;
        sleepSync(Math.min(40, Math.max(1, deadline - Date.now())));
    }
}

/**
 * 多目标事务提交（同步）：
 * - 内容与线上字节完全相同的目标直接跳过，不写盘、不改 mtime；
 * - 全部目标原子替换完成后才原子写入元数据；
 * - 任一目标写入失败或元数据写入失败，按原字节回滚所有已改文件；
 * - beforeWrite(kind, filePath) 为可选测试钩子（用于故障注入）。
 */
function commitFileTransactionSync(updates, options = {}) {
    const metaPath = options.metaPath || null;
    const metaContent = options.metaContent != null ? options.metaContent : null;
    const beforeWrite = typeof options.beforeWrite === 'function' ? options.beforeWrite : null;

    const pending = [];
    const unchanged = [];
    for (const u of updates || []) {
        if (!u || !u.filePath) continue;
        const nextBuf = toBuffer(u.content);
        let prevBuf = null;
        try { prevBuf = fs.readFileSync(u.filePath); } catch (e) { prevBuf = null; }
        if (prevBuf !== null && prevBuf.equals(nextBuf)) {
            unchanged.push(u.filePath);
        } else {
            pending.push({ filePath: u.filePath, nextBuf, prevBuf });
        }
    }

    let metaPrev = null;
    let metaPending = false;
    const metaBuf = metaContent != null ? toBuffer(metaContent) : null;
    if (metaPath && metaBuf) {
        try { metaPrev = fs.readFileSync(metaPath); } catch (e) { metaPrev = null; }
        metaPending = !(metaPrev && metaPrev.equals(metaBuf));
    }

    const done = [];
    try {
        for (const item of pending) {
            if (beforeWrite) beforeWrite('target', item.filePath);
            atomicWriteBufferSync(item.filePath, item.nextBuf);
            done.push(item);
        }
        if (metaPending) {
            if (beforeWrite) beforeWrite('meta', metaPath);
            atomicWriteBufferSync(metaPath, metaBuf);
            done.push({ filePath: metaPath, prevBuf: metaPrev, isMeta: true });
        }
        return {
            ok: true,
            written: pending.map(p => p.filePath),
            unchanged,
        };
    } catch (error) {
        const rollbackErrors = [];
        for (let i = done.length - 1; i >= 0; i--) {
            const item = done[i];
            try {
                if (item.prevBuf !== null) {
                    atomicWriteBufferSync(item.filePath, item.prevBuf);
                } else if (fs.existsSync(item.filePath)) {
                    fs.unlinkSync(item.filePath);
                }
            } catch (rbErr) {
                // 原子回滚失败时再退化为直接覆写抢救
                try {
                    if (item.prevBuf !== null) fs.writeFileSync(item.filePath, item.prevBuf);
                    rollbackErrors.push(String(rbErr.message || rbErr));
                } catch (rb2) {
                    rollbackErrors.push(String(rb2.message || rb2));
                }
            }
        }
        return {
            ok: false,
            error: error && error.message ? String(error.message) : String(error),
            written: [],
            unchanged,
            rolledBack: rollbackErrors.length === 0,
            rollbackErrors,
        };
    }
}

/**
 * 计算覆盖所有影响输出内容的完整签名：
 * 自身 extension.js + lib 下所有 .js/.json 内容 + 三组翻译规则 + 用户前后置规则。
 */
function computeFullContentSignature(extensionRoot, rulesObj, preRules, postRules) {
    const hash = crypto.createHash('sha256');
    const relFiles = ['extension.js'];
    const libDir = path.join(extensionRoot, 'lib');
    try {
        const names = fs.readdirSync(libDir)
            .filter(f => f.endsWith('.js') || f.endsWith('.json'))
            .sort();
        for (const n of names) relFiles.push(`lib/${n}`);
    } catch (e) { /* lib 目录不可读时仅靠 extension.js */ }

    for (const rel of relFiles) {
        hash.update(rel + '\0');
        try {
            hash.update(fs.readFileSync(path.join(extensionRoot, rel)));
        } catch (e) {
            hash.update('MISSING');
        }
        hash.update('\0');
    }
    hash.update(JSON.stringify([
        (rulesObj && rulesObj.translations) || [],
        (rulesObj && rulesObj.hostTranslations) || [],
        (rulesObj && rulesObj.pkgTranslations) || [],
        preRules || [],
        postRules || [],
    ]));
    return hash.digest('hex');
}

module.exports = {
    META_FILENAME,
    LOCK_FILENAME,
    META_SCHEMA_VERSION,
    sha256Buffer,
    atomicWriteBufferSync,
    readMeta,
    readMetaState,
    buildEmptyMeta,
    acquireLockSync,
    commitFileTransactionSync,
    computeFullContentSignature,
};
