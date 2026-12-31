const fs = require('fs');

/**
 * 翻译包的共用处理：读取、验证、版本比较。
 *
 * 翻译包有两个来源——随扩充功能打包的内建版，以及线上更新后存在 globalStorage 的快取版。
 * 两边都会经过同一套验证，避免一次坏掉的线上更新让整个介面翻不出来。
 */

/** 单一规则是否合法（栏位齐全、正规表达式可编译） */
function isValidRule(rule) {
    if (!rule || typeof rule.original !== 'string' || typeof rule.chinese !== 'string') return false;
    if (!rule.original) return false;
    if (rule.regex) {
        try {
            new RegExp(rule.original, rule.flags || 'g');
        } catch (e) {
            return false;
        }
    }
    return true;
}

/**
 * 验证翻译包结构。
 * @returns {{ok: true, pack: object} | {ok: false, reason: string}}
 */
function validatePack(pack, expectedLocale) {
    if (!pack || typeof pack !== 'object') return { ok: false, reason: '內容不是物件' };
    if (expectedLocale && pack.locale !== expectedLocale) {
        return { ok: false, reason: `locale 为 ${pack.locale}，应为 ${expectedLocale}` };
    }
    if (typeof pack.version !== 'string' || !pack.version) return { ok: false, reason: '缺少 version' };
    if (!Array.isArray(pack.translations) || pack.translations.length === 0) {
        return { ok: false, reason: '没有任何翻译规则' };
    }
    if (pack.scanIgnore !== undefined &&
        (!Array.isArray(pack.scanIgnore) || pack.scanIgnore.some(s => typeof s !== 'string'))) {
        return { ok: false, reason: 'scanIgnore 不是字符串数组' };
    }
    const bad = pack.translations.findIndex(r => !isValidRule(r));
    if (bad !== -1) return { ok: false, reason: `第 ${bad + 1} 条规则不合法` };
    for (const field of ['hostTranslations', 'pkgTranslations']) {
        if (pack[field] === undefined) continue;
        if (!Array.isArray(pack[field])) return { ok: false, reason: `${field} 不是数组` };
        const badSub = pack[field].findIndex(r => !isValidRule(r));
        if (badSub !== -1) return { ok: false, reason: `${field} 第 ${badSub + 1} 条规则不合法` };
    }
    return { ok: true, pack };
}

/** 解析并验证 JSON 文本 */
function parsePack(text, expectedLocale) {
    let data;
    try {
        data = JSON.parse(text);
    } catch (e) {
        return { ok: false, reason: `不是合法 JSON（${e.message}）` };
    }
    return validatePack(data, expectedLocale);
}

/** 读取翻译包文件；文件不存在或不合法时返回 null */
function readPack(filePath, expectedLocale) {
    try {
        if (!fs.existsSync(filePath)) return null;
        const result = parsePack(fs.readFileSync(filePath, 'utf8'), expectedLocale);
        return result.ok ? result.pack : null;
    } catch (e) {
        return null;
    }
}

/** 以数字逐段比较版本字符串（2.1.10 > 2.1.9） */
function compareVersion(a, b) {
    const pa = String(a || '').split('.').map(n => parseInt(n, 10) || 0);
    const pb = String(b || '').split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] || 0) - (pb[i] || 0);
        if (d !== 0) return d < 0 ? -1 : 1;
    }
    return 0;
}

/**
 * 比较两个翻译包的新旧：先比 version，同版再比 updatedAt。
 * 同一版本内若只改了翻译内容（例如补几条漏翻），靠 updatedAt 就能分出先后。
 */
function comparePack(a, b) {
    if (!a) return b ? -1 : 0;
    if (!b) return 1;
    const v = compareVersion(a.version, b.version);
    if (v !== 0) return v;
    const da = String(a.updatedAt || '');
    const db = String(b.updatedAt || '');
    return da === db ? 0 : (da < db ? -1 : 1);
}

/** 供显示用的版本字符串 */
function describePack(pack) {
    if (!pack) return '?';
    return pack.updatedAt ? `${pack.version}（${pack.updatedAt}）` : String(pack.version);
}

module.exports = { isValidRule, validatePack, parsePack, readPack, compareVersion, comparePack, describePack };
