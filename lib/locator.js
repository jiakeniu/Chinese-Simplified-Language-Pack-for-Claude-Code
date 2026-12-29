const vscode = require('vscode');
const path = require('path');
const fs = require('fs');

/**
 * 扩充功能定位器：负责找到 Claude Code 扩充功能与其 webview 档案
 */
class Locator {
    constructor(config) {
        this.config = config;
    }

    /** 找到 Claude Code 扩充功能的安装路径 */
    async findClaudeCodeExtension() {
        const extensionId = this.config.get('claudeCodeExtensionId') || 'Anthropic.claude-code';

        // 优先使用 VS Code API（最可靠）
        const extension = vscode.extensions.getExtension(extensionId);
        if (extension) {
            return extension.extensionPath;
        }

        // 备援：直接扫描扩充功能目录（大小写不敏感比对）
        for (const dir of this.getExtensionDirectories()) {
            if (!fs.existsSync(dir)) continue;
            try {
                const files = fs.readdirSync(dir)
                    .filter(f => f.toLowerCase().startsWith('anthropic.claude-code'))
                    .sort();
                if (files.length > 0) {
                    // 取版本号最新（字串排序后的最后一个）
                    const latest = files[files.length - 1];
                    const fullPath = path.join(dir, latest);
                    if (fs.statSync(fullPath).isDirectory()) {
                        return fullPath;
                    }
                }
            } catch (error) {
                console.error('掃描目錄出錯：', dir, error);
            }
        }

        console.error('✗ 找不到 Claude Code 擴充功能');
        return null;
    }

    /** VS Code 扩充功能可能所在的目录 */
    getExtensionDirectories() {
        const userProfile = process.env.USERPROFILE || process.env.HOME || '';
        return [
            path.join(userProfile, '.vscode', 'extensions'),
            path.join(userProfile, '.vscode-insiders', 'extensions'),
            path.join(userProfile, '.vscode-server', 'extensions'),
        ];
    }

    /** 找到 Claude Code 的介面档案（webview/index.js） */
    findMainFile(extensionPath) {
        const possiblePaths = [
            path.join(extensionPath, 'webview', 'index.js'),
        ];
        for (const p of possiblePaths) {
            if (fs.existsSync(p)) return p;
        }
        return null;
    }

    /**
     * 找到本汉化包负责的三类 Claude Code 自身文件（全部位于官方扩展目录内，绝不触碰 VS Code 本体）：
     * - webview：聊天面板界面（webview/index.js）
     * - host：宿主原生弹窗/通知（extension.js，规则来自 hostTranslations）
     * - pkg：插件清单（package.json 中的命令标题与设置描述，规则来自 pkgTranslations）
     */
    findTargetFiles(extensionPath) {
        const targets = [
            { key: 'webview', label: 'webview/index.js', filePath: path.join(extensionPath, 'webview', 'index.js') },
            { key: 'host', label: 'extension.js', filePath: path.join(extensionPath, 'extension.js') },
            { key: 'pkg', label: 'package.json', filePath: path.join(extensionPath, 'package.json') },
        ];
        return targets.filter(t => fs.existsSync(t.filePath));
    }

    /** 读取 Claude Code 扩充功能版本 */
    getClaudeCodeVersion() {
        const extensionId = this.config.get('claudeCodeExtensionId') || 'Anthropic.claude-code';
        const extension = vscode.extensions.getExtension(extensionId);
        if (extension && extension.packageJSON) {
            return extension.packageJSON.version || null;
        }
        return null;
    }
}

module.exports = Locator;
