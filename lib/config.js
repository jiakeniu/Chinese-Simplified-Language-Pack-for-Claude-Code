const vscode = require('vscode');

/**
 * 设定管理器：负责读取与管理扩充功能设定。
 *
 * 本 fork 是简体中文专项版，只有一种目标语言，因此没有 language 设定、
 * 也没有语言侦测——需要语言的两处（载入哪份规则档、显示哪份文案）都直接用常数。
 */
class ConfigManager {
    constructor() {
        this.configPrefix = 'claudeCodeZh';
    }

    /** 取得单一设定项 */
    get(key) {
        const config = vscode.workspace.getConfiguration(this.configPrefix);
        return config.get(key);
    }

    /** 设定单一设定项 */
    async set(key, value, global = true) {
        const config = vscode.workspace.getConfiguration(this.configPrefix);
        await config.update(
            key,
            value,
            global ? vscode.ConfigurationTarget.Global : vscode.ConfigurationTarget.Workspace
        );
    }

    /** 取得全部设定 */
    getAll() {
        const config = vscode.workspace.getConfiguration(this.configPrefix);
        return {
            autoApplyOnStartup: config.get('autoApplyOnStartup'),
            autoApplyOnUpdate: config.get('autoApplyOnUpdate'),
            preTranslationRules: config.get('preTranslationRules'),
            postTranslationRules: config.get('postTranslationRules'),
            createBackup: config.get('createBackup'),
            showNotifications: config.get('showNotifications'),
            showStatusBar: config.get('showStatusBar'),
            claudeCodeExtensionId: config.get('claudeCodeExtensionId'),
            scanOnUpdate: config.get('scanOnUpdate')
        };
    }

    /** 监听设定变更 */
    onDidChange(callback) {
        return vscode.workspace.onDidChangeConfiguration(event => {
            if (event.affectsConfiguration(this.configPrefix)) {
                callback(this.getAll(), event);
            }
        });
    }
}

module.exports = ConfigManager;
