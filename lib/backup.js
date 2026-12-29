const fs = require('fs');
const path = require('path');

/**
 * 备份管理器：负责建立与还原原始英文备份（.bak）
 *
 * 安全约束：
 *  - 绝不把已含本包中文翻译特征的文件备份成「原始 .bak」；
 *  - 绝不用已污染的 .bak 还原覆盖线上文件；
 *  - 建立备份采先写临时档再改名，避免中途留下半个 .bak。
 */
class BackupManager {
    constructor(config, isPollutedFn = null) {
        this.config = config;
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

    isPolluted(content, filePath) {
        if (typeof this.isPollutedFn !== 'function') return false;
        try {
            return Boolean(this.isPollutedFn(content, filePath));
        } catch (e) {
            console.error('檢測備份污染特徵時出錯：', e);
            return false;
        }
    }

    backupPathFor(filePath) {
        return filePath + '.bak';
    }

    /** 建立备份档（若已存在则不覆写；若来源已含中文特征或不可读则拒绝建立） */
    async createBackup(filePath) {
        const backupPath = this.backupPathFor(filePath);
        this.lastError = null;
        try {
            if (fs.existsSync(backupPath)) {
                console.log('備份檔已存在，略過建立');
                return true;
            }
            if (!fs.existsSync(filePath)) {
                this.lastError = 'missing';
                console.error('來源文件不存在，拒絕建立備份：', filePath);
                return false;
            }
            const content = fs.readFileSync(filePath, 'utf8');
            if (content.length < 10) {
                this.lastError = 'empty';
                console.error('來源文件為空或過小，拒絕建立備份：', filePath);
                return false;
            }
            if (this.isPolluted(content, filePath)) {
                this.lastError = 'polluted';
                console.error('來源文件已含本包中文翻譯特徵，拒絕備份為原始 .bak：', filePath);
                return false;
            }
            const tmpPath = `${backupPath}.tmp-${process.pid}-${Date.now()}`;
            try {
                fs.writeFileSync(tmpPath, content, 'utf8');
                fs.renameSync(tmpPath, backupPath);
            } finally {
                try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (e) { /* ignore */ }
            }
            console.log('備份建立成功：', backupPath);
            return true;
        } catch (error) {
            console.error('備份建立失敗：', error);
            return false;
        }
    }

    /** 將備份還原回原檔（若 .bak 已被本包中文內容污染則拒絕還原） */
    async restoreBackup(filePath) {
        const backupPath = this.backupPathFor(filePath);
        this.lastError = null;
        try {
            if (!fs.existsSync(backupPath)) {
                this.lastError = 'missing';
                console.log('備份檔不存在');
                return false;
            }
            const bakContent = fs.readFileSync(backupPath, 'utf8');
            if (this.isPolluted(bakContent, filePath)) {
                this.lastError = 'polluted';
                console.error('備份檔 .bak 疑似被中文翻譯內容污染，拒絕還原：', backupPath);
                return false;
            }
            const tmpPath = `${filePath}.restore-${process.pid}-${Date.now()}.tmp`;
            try {
                fs.writeFileSync(tmpPath, bakContent, 'utf8');
                fs.renameSync(tmpPath, filePath);
            } finally {
                try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (e) { /* ignore */ }
            }
            console.log('備份還原成功');
            return true;
        } catch (error) {
            this.lastError = error && error.message ? String(error.message) : 'io';
            console.error('備份還原失敗：', error);
            return false;
        }
    }

    /** 讀取原始英文備份內容（供冪等翻譯使用） */
    readBackup(filePath) {
        const backupPath = this.backupPathFor(filePath);
        if (!fs.existsSync(backupPath)) return null;
        return fs.readFileSync(backupPath, 'utf8');
    }

    /** 刪除備份檔 */
    async deleteBackup(filePath) {
        const backupPath = this.backupPathFor(filePath);
        try {
            if (fs.existsSync(backupPath)) {
                fs.unlinkSync(backupPath);
                console.log('備份檔已刪除');
                return true;
            }
            return false;
        } catch (error) {
            console.error('備份刪除失敗：', error);
            return false;
        }
    }

    /** 備份是否存在 */
    hasBackup(filePath) {
        return fs.existsSync(this.backupPathFor(filePath));
    }
}

module.exports = BackupManager;
