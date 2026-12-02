import * as vscode from 'vscode';

export class CustomConsole {
    public static customConsole: vscode.OutputChannel;
}

/** Writes a line to the AL Navigator output channel. Does nothing before the extension is activated. */
export function log(message: string): void {
    if (CustomConsole.customConsole) {
        CustomConsole.customConsole.appendLine(`[AL Navigator] ${message}`);
    }
}
