import * as vscode from 'vscode';
import * as fs from 'fs';
import { getCurrentStartupObjectName } from './launchjson_updater';
import { getStartupObject, parseLaunchJson } from './launchJsonEditor';

/** Status bar button that shows the current startup object and opens the startup object selection */
export class QuickLaunchStatusBar {
    private statusBarItem: vscode.StatusBarItem;

    constructor() {
        this.statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
        this.statusBarItem.command = 'extension.selectStartupObjectId';
        this.statusBarItem.tooltip = 'Select Startup Object: Click to change startup object';

        this.updateStatusBarText();
        this.statusBarItem.show();
    }

    async updateStatusBarText(): Promise<void> {
        const startupObject = await this.getCurrentStartupObject();

        if (startupObject) {
            const name = startupObject.name;
            this.statusBarItem.text = `$(rocket) ${startupObject.type} ${startupObject.id}${name ? `: ${name}` : ''}`;
            this.statusBarItem.tooltip = `Select Startup Object: ${startupObject.type} ${startupObject.id}${name ? ` - ${name}` : ''}\nClick to change`;
        } else {
            this.statusBarItem.text = `$(rocket) No Startup`;
            this.statusBarItem.tooltip = 'Select Startup Object: No startup object set\nClick to set one';
        }
    }

    // Reads the startup object from the first launch.json of the workspace
    private async getCurrentStartupObject(): Promise<{ id: number; type: string; name?: string } | undefined> {
        try {
            const launchJsonFiles = await vscode.workspace.findFiles('**/.vscode/launch.json', '**/node_modules/**');
            if (launchJsonFiles.length === 0) {
                return undefined;
            }

            const content = await fs.promises.readFile(launchJsonFiles[0].fsPath, 'utf8');
            const startupObject = getStartupObject(parseLaunchJson(content));
            if (!startupObject) {
                return undefined;
            }

            // launch.json has no property for the name, so it is kept in the extension state
            const saved = getCurrentStartupObjectName();
            const name = saved && saved.id === startupObject.id && saved.type === startupObject.type ? saved.name : undefined;
            return { ...startupObject, name };
        } catch (error) {
            return undefined;
        }
    }

    dispose(): void {
        this.statusBarItem.dispose();
    }
}
