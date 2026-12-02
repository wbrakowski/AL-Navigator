import * as vscode from 'vscode';
import { ALFile } from './alFile';
import { ALObject } from './alObject';
import { UpdateTypes } from '../additional/updateTypes';
import { ALVariable } from './alVariable';
import { ALCodeOutlineExtension } from '../al_code_outline/devToolsExtensionContext';
import { ObjectTypes } from './objectTypes';
import { ALVarHelper } from './alVarHelper';
import { StringFunctions } from '../additional/stringFunctions';
import { getActiveWorkspacePath as getActiveFolder } from '../files/folderHelper';

// The variable types that can be declared for an object, by the object type stored in ALObject (lower case).
// A page can be used as Page or TestPage. Extension objects cannot be used as variables.
const VARIABLE_TYPES: { objectType: string; label: string; dataType: string }[] = [
    { objectType: 'record', label: 'Table', dataType: 'Record' },
    { objectType: 'page', label: 'Page', dataType: 'Page' },
    { objectType: 'page', label: 'TestPage', dataType: 'TestPage' },
    { objectType: 'codeunit', label: 'Codeunit', dataType: 'Codeunit' },
    { objectType: 'report', label: 'Report', dataType: 'Report' },
    { objectType: 'query', label: 'Query', dataType: 'Query' },
    { objectType: 'xmlport', label: 'XmlPort', dataType: 'XmlPort' },
    { objectType: 'enum', label: 'Enum', dataType: 'Enum' },
    { objectType: 'interface', label: 'Interface', dataType: 'Interface' }
];


export class ALFiles implements vscode.Disposable {
    populatedFromCache: boolean = false;
    appFilesChanged: boolean = false;
    private _document: vscode.TextDocument | undefined;
    private watchers: vscode.FileSystemWatcher[] = [];
    set document(doc: vscode.TextDocument | undefined) {
        this._document = doc;
    }
    get document(): vscode.TextDocument | undefined {
        return this._document;
    }
    public workspaceALFiles: ALFile[] = new Array();
    public alObjects: ALObject[] = new Array();
    private lastActiveFolder: string = "";

    constructor() {
        this.populateALFilesArray();
        let watcherALFiles = vscode.workspace.createFileSystemWatcher('**/*.al');
        watcherALFiles.onDidCreate(async (e: vscode.Uri) => {
            if (e.fsPath.indexOf('.vscode') === -1) {
                await this.updateALFiles(e, UpdateTypes.insert);
            }
        });

        watcherALFiles.onDidChange(async (e: vscode.Uri) => {
            if (e.fsPath.indexOf('.vscode') === -1) {
                await this.updateALFiles(e, UpdateTypes.modify);
            }
        });

        watcherALFiles.onDidDelete(async (e: vscode.Uri) => {
            if (e.fsPath.indexOf('.vscode') === -1) {
                await this.updateALFiles(e, UpdateTypes.delete);
            }
        });

        let watcherAppFiles = vscode.workspace.createFileSystemWatcher('**/*.app');
        watcherAppFiles.onDidCreate(async (e: vscode.Uri) => {
            if (e.fsPath.indexOf('.alpackages') !== -1) {
                await this.updateAppFiles(e, UpdateTypes.insert);
            }
        });

        this.watchers.push(watcherALFiles, watcherAppFiles);
    }

    public dispose() {
        this.watchers.forEach(watcher => watcher.dispose());
    }

    private getCurrentWorkspaceFolder(): vscode.WorkspaceFolder | undefined {
        if (vscode.workspace.workspaceFolders) {
            let workspaceFolder = vscode.workspace.getWorkspaceFolder(vscode.workspace.workspaceFolders[0].uri);
            let activeTextEditorDocumentUri = null;
            try {
                if (vscode.window.activeTextEditor) {
                    activeTextEditorDocumentUri = vscode.workspace.getWorkspaceFolder(vscode.window.activeTextEditor.document.uri);
                }
            } catch (error) {
                activeTextEditorDocumentUri = null;
            }
            if (activeTextEditorDocumentUri) {
                workspaceFolder = activeTextEditorDocumentUri;
            }
            return workspaceFolder;
        }
    }

    private getAlFilesFromCurrentWorkspace(searchPattern: string) {
        let activeTextEditorDocumentUri = this.getCurrentWorkspaceFolder();

        if (activeTextEditorDocumentUri) {
            return vscode.workspace.findFiles(new vscode.RelativePattern(activeTextEditorDocumentUri, searchPattern));
        } else {
            return vscode.workspace.findFiles(searchPattern);
        }
    }

    private async populateALFilesArray(): Promise<void> {
        try {
            const files = await this.getAlFilesFromCurrentWorkspace('**/*.al');
            for (const file of files) {
                // Files that were reported by the file watcher in the meantime are already known
                if (this.workspaceALFiles.some(workspaceALFile => workspaceALFile.filePath === file.fsPath)) {
                    continue;
                }
                try {
                    const workspaceALFile = this.createWorkspaceALFile(file);
                    this.workspaceALFiles.push(workspaceALFile);
                    this.alObjects.push(workspaceALFile.alObject);
                } catch (error) {
                    // Files that cannot be read are skipped
                }
            }
        } catch (error: any) {
            vscode.window.showErrorMessage(error.message);
        }
    }

    public async getALVariableByName(varName: string, ignorePrefix: string, ignoreSuffix: string): Promise<ALVariable | undefined> {
        await this.fillObjects();
        let varNameSearchString = varName;
        let alVariable = new ALVariable(varName);

        // Check if string starts with Temp followed by an uppercase letter (e.g., TempCustomer but not Template)
        if (varName.length > 4 && varName.substring(0, 4) === 'Temp') {
            let charAfterTemp = varName.charAt(4);
            // Check if the character after 'Temp' is uppercase
            if (charAfterTemp === charAfterTemp.toUpperCase() && charAfterTemp !== charAfterTemp.toLowerCase()) {
                varNameSearchString = varName.substr(4);
                alVariable.isTemporary = true;
            }
        }
        // Check if string has a trailing number
        let lastChar = varNameSearchString.charAt(varNameSearchString.length - 1);
        if (!isNaN(+lastChar)) {
            varNameSearchString = varNameSearchString.substr(0, varNameSearchString.length - 1);
        }

        let alObjects = this.alObjects.filter(i => varNameSearchString.toUpperCase() === i.longVarName.toUpperCase());

        if (alObjects.length === 0) {
            alObjects = this.alObjects.filter(f => varNameSearchString.toUpperCase() === f.shortVarName.toUpperCase());
        }

        // One candidate per variable type, in the order of VARIABLE_TYPES
        const candidates: { label: string; dataType: string; objectName: string }[] = [];
        for (const variableType of VARIABLE_TYPES) {
            const alObject = alObjects.find(i => i.objectType.toLowerCase() === variableType.objectType);
            if (alObject) {
                candidates.push({ label: variableType.label, dataType: variableType.dataType, objectName: alObject.objectName });
            }
        }

        if (candidates.length === 1) {
            alVariable.setDataType(candidates[0].dataType, 1, candidates[0].objectName);
        }
        else if (candidates.length > 1) {
            const selectedType = await vscode.window.showQuickPick(candidates.map(candidate => candidate.label), {
                canPickMany: false,
                placeHolder: 'Select object type'
            });
            const candidate = candidates.find(c => c.label === selectedType);
            if (!candidate) {
                return;
            }
            alVariable.setDataType(candidate.dataType, 1, candidate.objectName);
        }
        else {
            // No object with this name: see if the name matches a var type pattern
            ALVarHelper.varNameMatchesPattern(alVariable, varNameSearchString);
        }

        return alVariable;
    }

    public async updateALFiles(uri: vscode.Uri, updateType: UpdateTypes) {
        // Remove the previous state of the file first. A deleted file can no longer be read, so it is found by its path.
        const existingIndex = this.workspaceALFiles.findIndex(file => file.filePath === uri.fsPath);
        if (existingIndex !== -1) {
            const objectIndex = this.alObjects.indexOf(this.workspaceALFiles[existingIndex].alObject);
            if (objectIndex !== -1) {
                this.alObjects.splice(objectIndex, 1);
            }
            this.workspaceALFiles.splice(existingIndex, 1);
        }
        if (updateType === UpdateTypes.delete) {
            return;
        }

        try {
            const workspaceALFile = this.createWorkspaceALFile(uri);
            this.workspaceALFiles.push(workspaceALFile);
            this.alObjects.push(workspaceALFile.alObject);
        } catch (error) {
            // The file was removed again before it could be read
        }
    }

    private createWorkspaceALFile(uri: vscode.Uri): ALFile {
        const workspaceALFile = new ALFile(uri);
        workspaceALFile.alObject.workspaceFile = true;
        workspaceALFile.alObject.fsPath = uri.fsPath;
        workspaceALFile.alObject.shortVarName = ALVarHelper.getShortVarName(workspaceALFile.alObject.objectName);
        return workspaceALFile;
    }

    public async updateAppFiles(uri: vscode.Uri, updateType: UpdateTypes) {
        if (updateType === UpdateTypes.insert) {
            this.appFilesChanged = true;
            // The AL language server needs a moment to load the new symbols
            await this.delay(2000);
            await this.fillObjects();
            this.appFilesChanged = false;
        }
    }

    public async fillObjects() {
        let activeFolder = getActiveFolder();
        if (this.populatedFromCache && !this.appFilesChanged && this.lastActiveFolder === activeFolder) {
            return;
        }

        const objectTypes = [
            ObjectTypes.table, ObjectTypes.page, ObjectTypes.codeunit, ObjectTypes.report, ObjectTypes.enum,
            ObjectTypes.query, ObjectTypes.xmlport, ObjectTypes.controlAddIn, ObjectTypes.interface
        ];
        const objectLists = await Promise.all(objectTypes.map(objectType => ALCodeOutlineExtension.getObjectList(objectType)));
        if (objectLists.every(list => list.length === 0)) {
            return;
        }

        const knownObjects = new Set(this.alObjects.map(alObject => `${alObject.objectType}|${alObject.objectName}`));
        objectTypes.forEach((objectType, index) => this.pushToObjects(objectLists[index], objectType, knownObjects));

        this.populatedFromCache = true;
        this.lastActiveFolder = activeFolder;
    }

    public getObjectList(objectType: ObjectTypes): string[] {
        let checkString = objectType === ObjectTypes.table ? "RECORD" : objectType.toUpperCase();
        return this.alObjects
            .filter(obj => obj.objectType.toUpperCase() === checkString)
            .map(obj => obj.objectName);
    }

    // Objects that are already known, e.g. from workspace files, are not added a second time
    private pushToObjects(newObjects: string[], objectType: ObjectTypes, knownObjects: Set<string>) {
        const alObjectType = objectType === ObjectTypes.table ? 'Record' : StringFunctions.titleCaseWord(objectType);
        for (const objectName of newObjects) {
            const key = `${alObjectType}|${objectName}`;
            if (knownObjects.has(key)) {
                continue;
            }
            knownObjects.add(key);

            let alObject = new ALObject();
            alObject.objectName = objectName;
            alObject.objectType = alObjectType;
            alObject.longVarName = ALVarHelper.getLongVarName(objectName);
            alObject.shortVarName = ALVarHelper.getShortVarName(objectName);
            this.alObjects.push(alObject);
        }
    }

    private delay(ms: number) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

}
