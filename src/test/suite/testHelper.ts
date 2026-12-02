import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * Opens an untitled document with the given content in the active editor
 */
export async function openEditor(content: string): Promise<vscode.TextEditor> {
    const document = await vscode.workspace.openTextDocument({ content });
    return vscode.window.showTextDocument(document);
}

export function setCursor(editor: vscode.TextEditor, line: number, character: number = 0): void {
    const position = new vscode.Position(line, character);
    editor.selection = new vscode.Selection(position, position);
}

export async function closeAllEditors(): Promise<void> {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
}

export function createTempDir(): string {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'al-navigator-test-'));
}

export function removeTempDir(dir: string): void {
    fs.rmSync(dir, { recursive: true, force: true });
}

/**
 * In-memory replacement for the global and workspace state of an extension
 */
export class FakeMemento implements vscode.Memento {
    private values = new Map<string, any>();

    keys(): readonly string[] {
        return Array.from(this.values.keys());
    }

    get<T>(key: string, defaultValue?: T): T | undefined {
        return this.values.has(key) ? this.values.get(key) : defaultValue;
    }

    async update(key: string, value: any): Promise<void> {
        if (value === undefined) {
            this.values.delete(key);
        } else {
            this.values.set(key, value);
        }
    }
}

export function createFakeExtensionContext(): vscode.ExtensionContext {
    return {
        globalState: new FakeMemento(),
        workspaceState: new FakeMemento(),
        subscriptions: []
    } as any;
}
