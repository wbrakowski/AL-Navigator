import * as vscode from 'vscode';
import * as fs from 'fs';
import { ALObject } from './alObject';
import { StringFunctions } from '../additional/stringFunctions';

const HEADER_LINE_COUNT = 50;

/**
 * An AL file of the workspace with the object that it declares
 */
export class ALFile {
    public uri: vscode.Uri;
    public filePath: string;
    public fileName: string;
    public fileText: string;
    public alObject: ALObject = new ALObject();

    constructor(file: vscode.Uri) {
        this.uri = file;
        this.filePath = file.fsPath;
        this.fileName = this.filePath.replace(/^.*[\\\/]/, '');
        this.fileText = fs.readFileSync(this.filePath).toString();
        this.getObjectInfoFromText();
    }

    private getObjectInfoFromText() {
        // The declaration can follow a copyright header, a namespace and using statements. Interfaces have no ID.
        const header = this.fileText.split('\n', HEADER_LINE_COUNT).join('\n');
        const declaration = /^\s*(codeunit|enum|page|pageextension|query|report|table|tableextension|xmlport)\s+([0-9]+)\s+("[^"]*"|\w+)/im.exec(header)
            || /^\s*(interface)\s+()("[^"]*"|\w+)/im.exec(header);
        if (!declaration) {
            return;
        }

        // Variables of tables have the type Record
        const objectType = StringFunctions.titleCaseWord(declaration[1]);
        this.alObject.objectType = objectType === 'Table' ? 'Record' : objectType;
        this.alObject.objectID = declaration[2];
        this.alObject.objectNo = +declaration[2];
        this.alObject.objectName = declaration[3].replace(/"/g, '');
        this.alObject.longVarName = this.alObject.objectName.replace(/[^a-zA-Z]/g, '');
    }
}
