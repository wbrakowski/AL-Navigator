import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { log } from '../additional/console';

export function getActiveWorkspacePath(): string {
    const activeTextEditor = vscode.window.activeTextEditor;
    const activeWorkspaceFolder = activeTextEditor ? vscode.workspace.getWorkspaceFolder(activeTextEditor.document.uri) : undefined;
    if (activeWorkspaceFolder) {
        return activeWorkspaceFolder.uri.fsPath;
    }

    const folders = vscode.workspace.workspaceFolders;
    return folders && folders.length > 0 ? folders[0].uri.fsPath : '';
}

/**
 * Returns a folder the way AL layout properties reference it, e.g. "./src/report/".
 */
export function toWorkspaceRelativeFolder(workspacePath: string, folder: string): string {
    const relativePath = path.relative(workspacePath, folder).replace(/\\/g, '/');
    return relativePath ? `./${relativePath}/` : './';
}

function findFirstExistingFolder(workspacePath: string, folderNames: string[]): string | undefined {
    for (const parent of ['src', 'app']) {
        for (const folderName of folderNames) {
            const folder = path.join(workspacePath, parent, folderName);
            if (fs.existsSync(folder)) {
                return folder;
            }
        }
    }
    return undefined;
}

export function findReportFolder(workspacePath: string): string | undefined {
    return findFirstExistingFolder(workspacePath, ['report', 'reports']);
}

export function findReportExtensionFolder(workspacePath: string): string | undefined {
    return findFirstExistingFolder(workspacePath, ['reportextension', 'reportextensions']);
}

// Hidden folders (.git, .alpackages, ...) and node_modules are skipped, the depth is limited for performance
function findFoldersWithFiles(workspacePath: string, isMatch: (filePath: string, fileName: string) => boolean): string[] {
    const folders: Set<string> = new Set();

    const searchFolder = (dir: string, depth: number) => {
        if (depth > 5) {
            return;
        }
        let entries: fs.Dirent[];
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch (error) {
            return;
        }

        for (const entry of entries) {
            if (entry.name.startsWith('.') || entry.name === 'node_modules') {
                continue;
            }
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                searchFolder(fullPath, depth + 1);
            } else if (entry.isFile() && !folders.has(dir) && isMatch(fullPath, entry.name)) {
                folders.add(dir);
            }
        }
    };

    searchFolder(workspacePath, 0);
    return Array.from(folders).sort();
}

/**
 * Finds all folders containing .rdl or .rdlc files in the workspace
 */
export function findFoldersWithReportLayouts(workspacePath: string): string[] {
    return findFoldersWithFiles(workspacePath, (_, fileName) => /\.rdlc?$/i.test(fileName));
}

/**
 * Finds all folders containing .al files with a report or report extension in the workspace
 */
export function findFoldersWithReportAlFiles(workspacePath: string): string[] {
    return findFoldersWithFiles(workspacePath, (filePath, fileName) => {
        if (!fileName.toLowerCase().endsWith('.al')) {
            return false;
        }
        try {
            return /^\s*(report|reportextension)\s+\d+/mi.test(fs.readFileSync(filePath, 'utf-8'));
        } catch (error) {
            return false;
        }
    });
}

/**
 * Prompts the user to select a folder if multiple are found
 * @returns Selected folder path or undefined if cancelled
 */
export async function promptForFolderSelection(folders: string[], fileType: 'layout' | 'AL'): Promise<string | undefined> {
    if (folders.length <= 1) {
        return folders[0];
    }

    const workspacePath = getActiveWorkspacePath();
    const items = folders.map(folder => ({
        label: path.basename(folder),
        description: path.relative(workspacePath, folder),
        detail: folder,
        folder: folder
    }));

    const selected = await vscode.window.showQuickPick(items, {
        placeHolder: `Multiple folders with ${fileType} files found. Select the target folder:`
    });

    return selected ? selected.folder : undefined;
}

let lastLoggedPackagesFolder: string | undefined;

/**
 * Returns the folder with the .app symbol files of a workspace.
 * Paths from the AL setting al.packageCachePath are checked first, then the default .alpackages folder.
 */
export function getAlPackagesFolder(workspacePath: string): string | undefined {
    // Older AL versions store a single path, newer ones a list of paths
    const configured = vscode.workspace.getConfiguration('al', vscode.Uri.file(workspacePath)).get<string | string[]>('packageCachePath');
    const configuredPaths = Array.isArray(configured) ? configured : configured ? [configured] : [];

    const candidates = [
        ...configuredPaths.map(configuredPath => path.resolve(workspacePath, configuredPath)),
        path.join(workspacePath, '.alpackages')
    ];
    const folder = candidates.find(candidate => fs.existsSync(candidate));

    // This function is called often, so the result is only logged when it changes
    const logKey = `${workspacePath}|${folder}`;
    if (logKey !== lastLoggedPackagesFolder) {
        lastLoggedPackagesFolder = logKey;
        log(folder
            ? `Using package cache folder: ${folder}`
            : `No package cache folder found. Checked: ${candidates.join(', ')}. Please check the 'al.packageCachePath' setting.`);
    }
    return folder;
}
