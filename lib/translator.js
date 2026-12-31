const path = require('path');
const { LOCALE } = require('./i18n');
const { readPack, describePack } = require('./pack');
const fs = require('fs');
const os = require('os');
const vm = require('vm');
const cp = require('child_process');

let STRUCTURAL_GROUPS = null;
try {
    STRUCTURAL_GROUPS = require('./structuralGroups.json');
} catch (e) {
    STRUCTURAL_GROUPS = null;
}

/** 非重叠精确计数（与 replaceAll 语义一致） */
function countLiteralMatches(text, spec) {
    if (spec.regex) {
        const flags = (spec.flags || '').includes('g') ? (spec.flags || '') : (spec.flags || '') + 'g';
        const re = new RegExp(spec.original, flags);
        let count = 0;
        let m;
        while ((m = re.exec(text)) !== null) {
            count++;
            if (m.index === re.lastIndex) re.lastIndex++;
        }
        return count;
    }
    if (!spec.original) return 0;
    let count = 0;
    let idx = 0;
    while ((idx = text.indexOf(spec.original, idx)) !== -1) {
        count++;
        idx += spec.original.length;
    }
    return count;
}

// 与规则中一致的辅助函数定义原文（供缺定义时在文件头兜底补齐）
const MODEL_MENU_HELPERS = "function __zhModelMenuStr(s){if(typeof s!==\"string\")return s;if(s===\"Default (recommended)\")return \"默认（推荐）\";var a=\"Use the default model (currently \";if(s.indexOf(a)===0&&s.endsWith(\")\")){var inner=s.slice(a.length,-1);if(inner===\"Opus in plan mode, else Sonnet\")inner=\"计划模式下用 Opus，其余用 Sonnet\";return \"使用默认模型（当前：\"+inner+\"）\";}var tiers=[\"Opus\",\"Sonnet\",\"Haiku\",\"Fable\"];for(var i=0;i<tiers.length;i++){var t=tiers[i],p=\"Custom \"+t+\" model\";if(s===p)return \"自定义 \"+t+\" 模型\";if(s.indexOf(p+\" (\")===0&&s.endsWith(\")\"))return \"自定义 \"+t+\" 模型（\"+s.slice(p.length+2,-1).split(\"context\").join(\"上下文\")+\"）\";}return s.split(\"For your toughest challenges\").join(\"应对最棘手难题\").split(\" per Mtok\").join(\" 每百万 token\");}function __zhModelMenuText(s){if(typeof s===\"string\")return __zhModelMenuStr(s);if(Array.isArray(s))return s.map(__zhModelMenuText);if(s&&typeof s===\"object\"&&s.props&&s.props.children!==undefined){var c=s.props.children;if(typeof c===\"string\"||Array.isArray(c))return Object.assign({},s,{props:Object.assign({},s.props,{children:__zhModelMenuText(c)})});}return s;}";
const AUTO_CARD_HELPERS = "function __zhAutoCardDate(s){var ms=[\"January\",\"February\",\"March\",\"April\",\"May\",\"June\",\"July\",\"August\",\"September\",\"October\",\"November\",\"December\"];for(var i=0;i<ms.length;i++){if(s.indexOf(ms[i])===0){var rest=s.slice(ms[i].length).replace(\",\",\" \").trim().split(/\\s+/);if(rest.length===2)return rest[1]+\"年\"+(i+1)+\"月\"+rest[0]+\"日\";}}return s;}function __zhAutoCardText(s){if(typeof s!==\"string\")return s;s=s.split(String.fromCharCode(8217)).join(\"'\");if(s===\"We're changing auto mode to no longer charge for classifier requests in Claude Code.\")return \"我们将调整自动模式：Claude Code 中的分类器请求将不再单独收费。\";var p1=\"However, this session isn't eligible because your requests go through \";if(s.indexOf(p1)===0){var tail=s.slice(p1.length),comma=tail.indexOf(\",\");if(comma>=0)tail=tail.slice(0,comma);if(tail.charAt(tail.length-1)===\".\")tail=tail.slice(0,-1);if(tail)return \"但当前会话不适用：你的请求经由 \"+tail+\"，该接口暂不支持此更新。\";}if(s.indexOf(\"Auto mode works for now\")===0){var pk=\"will end by \",k=s.indexOf(pk),k2=s.indexOf(\". After that\"),ds=k>=0&&k2>k?__zhAutoCardDate(s.slice(k+pk.length,k2)):\"指定日期\";return \"目前自动模式仍可正常使用，其分类器请求仍按原方式计费；这些分类器请求将于 \"+ds+\" 结束。此后，在类似当前会话中，需要检查的操作会先询问你或不执行。自动模式届时需要 Claude 模型，否则请改用其他权限模式。\";}if(s.indexOf(\"To fix it and access the new version of auto mode\")===0){var u=s.indexOf(\"https://\");return \"如需修复并使用新版自动模式，请让你的网关（API 中转）按以下文档实现：\"+(u>=0?s.slice(u):\"相应的接口规范\");}return s;}";

/**
 * 翻译引擎：载入随扩充功能打包的规则档（translations/zh-CN.json），
 * 套用三阶段替换（前置 → 内建 → 后置）。
 *
 * 本 fork 是简体中文专项版：只有一份规则档、没有线上更新快取，
 * 因此载入的是磁碟上那一份，不再与远端版本比新旧。
 */
class Translator {
    constructor(config) {
        this.config = config;
        this.rulesCache = null;
    }

    /** 载入内建规则 */
    loadRules() {
        if (this.rulesCache) return this.rulesCache;

        const file = path.join(__dirname, '..', 'translations', 'zh-CN.json');
        const bundled = readPack(file, LOCALE);
        if (!bundled) console.warn('找不到（或无法解析）内置翻译规则文件：', file);

        this.rulesCache = bundled || { version: '', locale: LOCALE, translations: [] };
        console.log(
            `已加载简体中文翻译规则（内置 ${describePack(bundled)}），共`,
            this.rulesCache.translations.length, '条'
        );
        return this.rulesCache;
    }

    /** 内置规则（含 locale / version / updatedAt / scanIgnore） */
    getCurrentRules() {
        return this.loadRules();
    }

    /** 翻译包的可读版本（版本 + 日期） */
    getPackVersion() {
        return describePack(this.getCurrentRules());
    }

    /**
     * 翻译包的签名：版本 + 更新日期 + 条数。
     * 只要翻译包有任何更新（版本号、日期、条数改变），签名即不同，
     * 供启动时判断「翻译包是否已更新、需重新套用」。
     */
    getSignature() {
        const crypto = require('crypto');
        const r = this.getCurrentRules();
        const hash = crypto.createHash('md5').update(JSON.stringify([
            r.translations || [], r.hostTranslations || [], r.pkgTranslations || []
        ])).digest('hex').slice(0, 12);
        return `${r.version || ''}#${r.updatedAt || ''}~${hash}`;
    }

    /** 取得指定目标文件对应的规则数组（三类规则互相隔离，绝不交叉替换） */
    getRulesForTarget(targetKey) {
        const r = this.getCurrentRules();
        if (targetKey === 'host') return Array.isArray(r.hostTranslations) ? r.hostTranslations : [];
        if (targetKey === 'pkg') return Array.isArray(r.pkgTranslations) ? r.pkgTranslations : [];
        return Array.isArray(r.translations) ? r.translations : [];
    }

    /** 内置规则条数（供状态显示，三类规则合计） */
    getBuiltInCount() {
        const r = this.getCurrentRules();
        return (r.translations?.length || 0) + (r.hostTranslations?.length || 0) + (r.pkgTranslations?.length || 0);
    }

    /** 缓存当前目标所属结构分组与规则归属映射 */
    getStructuralPlan(targetKey) {
        this._structuralPlans = this._structuralPlans || {};
        if (this._structuralPlans[targetKey]) return this._structuralPlans[targetKey];
        const groups = (STRUCTURAL_GROUPS && Array.isArray(STRUCTURAL_GROUPS.groups))
            ? STRUCTURAL_GROUPS.groups.filter(g => g.target === targetKey)
            : [];
        const ruleGroupIds = new Map();
        for (const g of groups) {
            for (const m of g.members) ruleGroupIds.set(m.original, g.id);
        }
        const plan = { groups, ruleGroupIds };
        this._structuralPlans[targetKey] = plan;
        return plan;
    }

    /**
     * 在干净基底上一次性校验所有结构分组的精确命中次数：
     * 任一成员未达 expectedHits，该组整组标记为跳过（绝不半组应用）。
     */
    evaluateStructuralGroups(baseContent, targetKey) {
        const { groups } = this.getStructuralPlan(targetKey);
        const skippedIds = new Set();
        const skipped = [];
        for (const g of groups) {
            const mismatches = [];
            for (const m of g.members) {
                const actual = countLiteralMatches(baseContent, m);
                if (actual !== m.expectedHits) {
                    mismatches.push({ original: m.original.slice(0, 60), expected: m.expectedHits, actual });
                }
            }
            if (mismatches.length) {
                skippedIds.add(g.id);
                skipped.push({ id: g.id, target: targetKey, mismatches });
            }
        }
        return { skippedIds, skipped };
    }

    /** 按原规则数组顺序过滤掉被跳过组的成员，其余规则位置与顺序完全不变 */
    filterRulesByGroups(rules, structuralPlan, skippedIds) {
        if (!skippedIds.size) return rules;
        return (rules || []).filter(r => {
            const gid = r && structuralPlan.ruleGroupIds.get(r.original);
            return !gid || !skippedIds.has(gid);
        });
    }

    /** 套用翻译：webview 走前置+内建+后置；宿主与 package.json 走各自专属规则；结构补丁按组整体生效或整体跳过 */
    async translate(content, targetKey = 'webview') {
        const originalLength = content.length;
        // 在任何替换发生前，先基于干净基底评估结构组完整性
        const sgEval = this.evaluateStructuralGroups(content, targetKey);
        this.skippedGroupsByTarget = this.skippedGroupsByTarget || {};
        this.skippedGroupsByTarget[targetKey] = sgEval.skipped;
        if (sgEval.skipped.length) {
            console.warn(`目标 ${targetKey} 有结构补丁组未通过精确命中校验，已整组跳过：`, JSON.stringify(sgEval.skipped.map(s => s.id)));
        }
        const structuralPlan = this.getStructuralPlan(targetKey);

        if (targetKey !== 'webview') {
            const rules = this.filterRulesByGroups(this.getRulesForTarget(targetKey), structuralPlan, sgEval.skippedIds);
            content = this.applyRules(content, rules);
            console.log(`目标 ${targetKey} 翻译完成，文件大小变化：`, originalLength, '->', content.length);
            return content;
        }

        // 阶段 1：前置规则（用户自定义，最优先）
        const preRules = this.config.get('preTranslationRules') || [];
        if (preRules.length > 0) {
            content = this.applyRules(content, preRules);
        }

        // 阶段 2：内建规则（跳过未通过整组校验的结构组成员）
        const builtInRules = this.getCurrentRules();
        const webviewRules = this.filterRulesByGroups(builtInRules.translations || [], structuralPlan, sgEval.skippedIds);
        if (webviewRules.length > 0) {
            content = this.applyRules(content, webviewRules);
        }

        // 阶段 3：后置规则（用户自定义，最后覆盖）
        const postRules = this.config.get('postTranslationRules') || [];
        if (postRules.length > 0) {
            content = this.applyRules(content, postRules);
        }

        content = this.ensureWebviewHelpers(content);

        console.log('翻译完成，文件大小变化：', originalLength, '->', content.length);
        return content;
    }

    /** 套用一组翻译规则 */
    applyRules(content, rules) {
        for (const rule of rules) {
            if (!rule || !rule.original || !rule.chinese) continue;
            try {
                if (rule.regex) {
                    const flags = rule.flags || 'g';
                    const regex = new RegExp(rule.original, flags);
                    content = content.replace(regex, rule.chinese);
                } else if (rule.replaceAll === false) {
                    content = content.replace(rule.original, rule.chinese);
                } else {
                    content = content.replaceAll(rule.original, rule.chinese);
                }
            } catch (error) {
                console.warn('套用规则出错：', rule, error);
            }
        }
        return content;
    }
    /**
     * 兜底补齐 webview 显示层辅助函数定义：不再依赖压缩函数名锚点（如 function Fyn）。
     * 只要结果中引用了 __zhModelMenuText / __zhAutoCardText 而缺少定义，就在文件头补上，
     * 杜绝版本不同时「只换调用点、漏注定义」导致的 ReferenceError（如 __zhModelMenuText is not defined）。
     */
    ensureWebviewHelpers(content) {
        const prepend = [];
        if ((content.includes('__zhModelMenuText(') || content.includes('__zhModelMenuStr(')) && !content.includes('function __zhModelMenuText(')) {
            prepend.push(MODEL_MENU_HELPERS);
        }
        if (content.includes('__zhAutoCard') && !content.includes('function __zhAutoCardText(')) {
            prepend.push(AUTO_CARD_HELPERS);
        }
        return prepend.length ? prepend.join('\n') + '\n' + content : content;
    }

    /** 写盘前统一校验：pkg 可 JSON 解析、host 过 CJS 语法编译、webview 依赖定义齐全且通过 ESM 语法预检 */
    validateOutput(content, targetKey) {
        if (targetKey === 'pkg') {
            JSON.parse(content);
            return;
        }
        if (targetKey === 'host') {
            new vm.Script(content, { filename: 'extension.js' });
            return;
        }
        if (targetKey !== 'webview') return;

        const called = new Set();
        const re = /\b(__zh[A-Za-z0-9_]+)\s*\(/g;
        let m;
        while ((m = re.exec(content)) !== null) called.add(m[1]);
        const missing = [];
        for (const name of called) {
            const fnRe = new RegExp('function\\s+' + name + '\\s*\\(');
            const varRe = new RegExp('(?:const|let|var)\\s+' + name + '\\b');
            if (!fnRe.test(content) && !varRe.test(content)) missing.push(name);
        }
        if (missing.length) {
            throw new Error(`翻译结果缺少辅助函数定义（已阻止写入）：${missing.join(', ')}`);
        }

        // .mjs 让 node --check 按 ESM 解析（支持 import.meta）；扩展宿主中 Code.exe 靠 ELECTRON_RUN_AS_NODE=1 作为 Node 运行
        const tmpFile = path.join(os.tmpdir(), `zh-wv-check-${process.pid}-${Date.now()}.mjs`);
        try {
            fs.writeFileSync(tmpFile, content, 'utf8');
            const r = cp.spawnSync(process.execPath, ['--check', tmpFile], {
                env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', VSCODE_DEV: '' },
                encoding: 'utf8',
                timeout: 30000,
            });
            if (r.error || r.status !== 0) {
                const raw = r.stderr || (r.error && r.error.message) || `exit ${r.status}`;
                const msg = raw.length > 400 ? raw.slice(-400) : raw;
                throw new Error(`webview 语法预检未通过（已阻止写入）：${msg}`);
            }
        } finally {
            try { fs.unlinkSync(tmpFile); } catch (e) { /* ignore */ }
        }
    }
}

module.exports = Translator;
