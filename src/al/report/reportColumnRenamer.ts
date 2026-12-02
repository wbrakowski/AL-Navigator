import * as vscode from 'vscode';
import { variableSync } from './variableSync';
import { isReportObject } from '../../report/reportAlText';
import { resolveReportLayouts } from '../../report/reportFiles';

export const VALID_COLUMN_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/**
 * Finds the name of the dataset column that is defined in a line, e.g. "CustomerName" in
 * column(CustomerName; Customer.Name)
 */
export function findColumnName(lineText: string): { name: string; start: number } | undefined {
    const match = /^(\s*column\s*\(\s*)([A-Za-z_][A-Za-z0-9_]*)\s*;/i.exec(lineText);
    return match ? { name: match[2], start: match[1].length } : undefined;
}

/**
 * Checks if a line belongs to a dataitem (or an add section of a report extension) inside a dataset
 */
export function isInsideDataset(lines: string[], lineNo: number): boolean {
    let insideDataitem = false;
    for (let i = lineNo; i >= 0; i--) {
        const lineText = lines[i].trim().toLowerCase();
        if (/^(dataitem|add|addfirst|addlast|addafter|addbefore)\s*\(/.test(lineText)) {
            insideDataitem = true;
        }
        if (/^dataset\b/.test(lineText)) {
            return insideDataitem;
        }
    }
    return false;
}

/**
 * Renames the dataset column in the cursor line in the AL report and in its RDLC and Word layouts
 */
export async function renameReportColumn(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
        vscode.window.showErrorMessage('No active editor found.');
        return;
    }

    const document = editor.document;
    const content = document.getText();
    if (document.languageId !== 'al' || !isReportObject(content)) {
        vscode.window.showErrorMessage('Rename is only supported for AL Report files.');
        return;
    }

    const lineNo = editor.selection.active.line;
    const column = findColumnName(document.lineAt(lineNo).text);
    if (!column || !isInsideDataset(content.split('\n'), lineNo)) {
        vscode.window.showErrorMessage('Rename is only supported for columns within dataitems in the dataset. Please place the cursor in the line of the column.');
        return;
    }

    const newName = await vscode.window.showInputBox({
        prompt: `Rename '${column.name}' to:`,
        value: column.name,
        validateInput: (input) => VALID_COLUMN_NAME.test(input) ? null : 'Invalid name format.'
    });
    if (!newName || newName === column.name) {
        return;
    }

    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, new vscode.Range(lineNo, column.start, lineNo, column.start + column.name.length), newName);
    if (!(await vscode.workspace.applyEdit(edit))) {
        vscode.window.showErrorMessage('Failed to apply rename edits.');
        return;
    }

    try {
        const layouts = resolveReportLayouts(content, document.uri.fsPath);
        const filesOfType = (type: string) => layouts.filter(layout => layout.type === type).map(layout => layout.filePath);
        const updatedLayouts = [
            ...variableSync.renameFieldInRdlFiles(filesOfType('rdlc'), column.name, newName),
            ...variableSync.renameFieldInWordFiles(filesOfType('word'), column.name, newName)
        ];
        // The names of the columns are also part of the queries inside a workbook, which are not changed
        const excelNote = filesOfType('excel').length > 0 ? ' Excel layouts are not updated.' : '';
        vscode.window.showInformationMessage(
            (updatedLayouts.length > 0
                ? `Renamed '${column.name}' to '${newName}' in the AL file and in ${updatedLayouts.length} layout file(s).`
                : `Renamed '${column.name}' to '${newName}' in the AL file. No layout file uses this column.`) + excelNote
        );
    } catch (error) {
        vscode.window.showErrorMessage(`Renamed '${column.name}' to '${newName}' in the AL file, but the update of the layouts failed: ${error.message}`);
    }
}
