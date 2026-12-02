import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as AdmZip from 'adm-zip';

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

/**
 * Writes an .app file (a ZIP archive behind a 40 byte header) with the given entries
 */
export function createAppFile(filePath: string, entries: { [entryName: string]: string }): string {
    const zip = new AdmZip();
    for (const entryName of Object.keys(entries)) {
        zip.addFile(entryName, Buffer.from(entries[entryName], 'utf8'));
    }
    const header = Buffer.alloc(40);
    header.write('NAVX');
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, Buffer.concat([header, zip.toBuffer()]));
    return filePath;
}

/**
 * Writes a ZIP archive with the given entries, e.g. a Word (.docx) or Excel (.xlsx) layout
 */
export function createZipFile(filePath: string, entries: { [entryName: string]: string }): string {
    const zip = new AdmZip();
    for (const entryName of Object.keys(entries)) {
        zip.addFile(entryName, Buffer.from(entries[entryName], 'utf8'));
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, zip.toBuffer());
    return filePath;
}

// ============================================================================
// Workspace folder of the test instance (created by runTest.ts)
// ============================================================================

export function getTestWorkspace(): string {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) {
        throw new Error('No workspace folder is open. Start the tests with "npm test", which opens an empty workspace folder.');
    }
    return folders[0].uri.fsPath;
}

export function workspacePath(relativePath: string): string {
    return path.join(getTestWorkspace(), relativePath);
}

export function writeWorkspaceFile(relativePath: string, content: string): string {
    const filePath = workspacePath(relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
    return filePath;
}

export function readWorkspaceFile(relativePath: string): string {
    return fs.readFileSync(workspacePath(relativePath), 'utf8');
}

export async function openWorkspaceFile(relativePath: string): Promise<vscode.TextEditor> {
    await reloadChangedDocuments();
    const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(workspacePath(relativePath)));
    const activeEditor = vscode.window.activeTextEditor;
    if (!activeEditor || activeEditor.document !== editor.document) {
        throw new Error(`${relativePath} is not the active editor, but ${activeEditor ? activeEditor.document.uri.toString() : 'no editor'}`);
    }
    return editor;
}

/**
 * VS Code keeps documents in memory for some minutes after their editors were closed and follows changes
 * on disk with a delay. The tests write their files directly to disk, so documents of an earlier test
 * that differ from their file are reloaded.
 */
export async function reloadChangedDocuments(): Promise<void> {
    const workspace = getTestWorkspace().toLowerCase();
    for (const document of vscode.workspace.textDocuments) {
        const filePath = document.uri.fsPath;
        if (document.uri.scheme !== 'file' || !filePath.toLowerCase().startsWith(workspace) || !fs.existsSync(filePath)) {
            continue;
        }
        if (document.getText() !== fs.readFileSync(filePath, 'utf8')) {
            await vscode.window.showTextDocument(document);
            await vscode.commands.executeCommand('workbench.action.files.revert');
        }
    }
}

/**
 * Closes all editors and removes all files from the workspace folder
 */
export async function clearTestWorkspace(): Promise<void> {
    // Unsaved changes would make "close all editors" ask what to do with them
    await vscode.workspace.saveAll(false);
    await closeAllEditors();
    const workspace = getTestWorkspace();
    const remove = (target: string) => fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    for (const entry of fs.readdirSync(workspace)) {
        const entryPath = path.join(workspace, entry);
        if (entry === '.vscode') {
            // VS Code watches this folder. On Windows a watched folder cannot be created again
            // right after it was removed, so only its content is removed.
            fs.readdirSync(entryPath).forEach(child => remove(path.join(entryPath, child)));
        } else {
            remove(entryPath);
        }
    }
}

/**
 * Changes a setting of AL Navigator. Pass undefined to restore the default.
 */
export async function setSetting(name: string, value: any): Promise<void> {
    await vscode.workspace.getConfiguration('alNavigator').update(name, value, vscode.ConfigurationTarget.Global);
}

// ============================================================================
// Dialogs
// ============================================================================

export interface ShownQuickPick {
    placeHolder: string;
    labels: string[];
    /** Labels of the items that were preselected in a multi selection */
    picked: string[];
}

export interface ShownInputBox {
    prompt: string;
    value: string;
    /** The message of validateInput for the typed text, if it was rejected */
    validationMessage?: string;
}

export interface ShownMessage {
    severity: 'info' | 'warning' | 'error';
    text: string;
    buttons: string[];
}

/**
 * Replaces the quick picks, input boxes and messages of VS Code. A test prepares the answers of the user
 * in the order of the dialogs and checks afterwards which dialogs and messages were shown.
 * A dialog without a prepared answer fails the test, so that no unexpected dialog goes unnoticed.
 */
export class FakeDialogs {
    /** Answer for an input box: confirms the suggested text without changing it */
    static readonly ACCEPT_SUGGESTION = Symbol('accept suggestion');

    readonly quickPicks: ShownQuickPick[] = [];
    readonly inputBoxes: ShownInputBox[] = [];
    readonly messages: ShownMessage[] = [];

    private readonly quickPickAnswers: Array<string | string[] | undefined> = [];
    private readonly inputBoxAnswers: Array<string | symbol | undefined> = [];
    private readonly buttonAnswers: Array<string | undefined> = [];
    private readonly originals: { [name: string]: any } = {};

    constructor() {
        const window = vscode.window as any;
        const replace = (name: string, replacement: (...args: any[]) => Promise<any>) => {
            this.originals[name] = window[name];
            window[name] = replacement;
        };

        replace('showQuickPick', (items, options) => this.showQuickPick(items, options || {}));
        replace('showInputBox', (options) => this.showInputBox(options || {}));
        replace('showInformationMessage', (text, ...rest) => this.showMessage('info', text, rest));
        replace('showWarningMessage', (text, ...rest) => this.showMessage('warning', text, rest));
        replace('showErrorMessage', (text, ...rest) => this.showMessage('error', text, rest));
    }

    restore(): void {
        const window = vscode.window as any;
        for (const name of Object.keys(this.originals)) {
            window[name] = this.originals[name];
        }
    }

    /**
     * Prepares the answers for the next quick picks: the label of the item to select or a part of it (the
     * first item that contains it), undefined to cancel the quick pick, or a list of labels for a multi
     * selection, where every label part selects all items that contain it.
     */
    pick(...answers: Array<string | string[] | undefined>): this {
        this.quickPickAnswers.push(...answers);
        return this;
    }

    /** Prepares the texts for the next input boxes, undefined cancels the input box */
    type(...answers: Array<string | symbol | undefined>): this {
        this.inputBoxAnswers.push(...answers);
        return this;
    }

    /** Prepares the buttons to press in the next messages that have buttons, undefined closes the message */
    press(...buttons: Array<string | undefined>): this {
        this.buttonAnswers.push(...buttons);
        return this;
    }

    texts(severity: 'info' | 'warning' | 'error'): string[] {
        return this.messages.filter(message => message.severity === severity).map(message => message.text);
    }

    /** Fails if a prepared answer was not used, which means that an expected dialog was not shown */
    assertAllAnswersUsed(): void {
        const unused = this.quickPickAnswers.length + this.inputBoxAnswers.length + this.buttonAnswers.length;
        if (unused > 0) {
            throw new Error(`${unused} prepared answer(s) were not used. Shown quick picks: ${JSON.stringify(this.quickPicks.map(q => q.placeHolder))}`);
        }
    }

    private async showQuickPick(itemsOrPromise: any, options: vscode.QuickPickOptions): Promise<any> {
        const items: any[] = await itemsOrPromise;
        const labelOf = (item: any): string => typeof item === 'string' ? item : item.label;
        const shown: ShownQuickPick = {
            placeHolder: options.placeHolder || '',
            labels: items.map(labelOf),
            picked: items.filter(item => typeof item !== 'string' && item.picked).map(labelOf)
        };
        this.quickPicks.push(shown);

        if (this.quickPickAnswers.length === 0) {
            throw new Error(`No answer prepared for the quick pick "${shown.placeHolder}"`);
        }
        const answer = this.quickPickAnswers.shift();
        if (answer === undefined) {
            return undefined;
        }

        const matches = (labelPart: string) => {
            // An item with exactly this label wins, e.g. "Integer" must not select "BigInteger"
            const exact = items.filter(candidate => labelOf(candidate) === labelPart);
            const matching = exact.length > 0 ? exact : items.filter(candidate => labelOf(candidate).includes(labelPart));
            if (matching.length === 0) {
                throw new Error(`The quick pick "${shown.placeHolder}" has no item "${labelPart}". Items: ${shown.labels.join(' | ')}`);
            }
            return matching;
        };
        if (options.canPickMany) {
            const selected = new Set<any>();
            (Array.isArray(answer) ? answer : [answer]).forEach(labelPart => matches(labelPart).forEach(item => selected.add(item)));
            return items.filter(item => selected.has(item));
        }
        if (Array.isArray(answer)) {
            throw new Error(`The quick pick "${shown.placeHolder}" allows only one selection.`);
        }
        return matches(answer)[0];
    }

    private async showInputBox(options: vscode.InputBoxOptions): Promise<string | undefined> {
        const shown: ShownInputBox = { prompt: options.prompt || options.placeHolder || '', value: options.value || '' };
        this.inputBoxes.push(shown);

        if (this.inputBoxAnswers.length === 0) {
            throw new Error(`No answer prepared for the input box "${shown.prompt}"`);
        }
        const prepared = this.inputBoxAnswers.shift();
        const answer = prepared === FakeDialogs.ACCEPT_SUGGESTION ? shown.value : prepared as string | undefined;
        if (answer !== undefined && options.validateInput) {
            const validation = await options.validateInput(answer);
            const validationMessage = typeof validation === 'string' ? validation : validation ? validation.message : undefined;
            if (validationMessage) {
                // VS Code does not accept rejected input, the user can only correct it or cancel
                shown.validationMessage = validationMessage;
                return undefined;
            }
        }
        return answer;
    }

    private async showMessage(severity: ShownMessage['severity'], text: string, rest: any[]): Promise<any> {
        // The optional second argument are message options, everything else are buttons
        const buttons = rest.filter(item => typeof item === 'string' || (item && typeof item.title === 'string'));
        const titleOf = (button: any): string => typeof button === 'string' ? button : button.title;
        this.messages.push({ severity, text, buttons: buttons.map(titleOf) });

        if (buttons.length === 0 || this.buttonAnswers.length === 0) {
            return undefined;
        }
        const answer = this.buttonAnswers.shift();
        if (answer === undefined) {
            return undefined;
        }
        const button = buttons.find(candidate => titleOf(candidate) === answer);
        if (button === undefined) {
            throw new Error(`The message "${text}" has no button "${answer}".`);
        }
        return button;
    }
}
