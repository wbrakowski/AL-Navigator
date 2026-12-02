import * as vscode from 'vscode';
import { DiagnosticCodes } from './diagnosticCodes';

export class DiagnosticAnalyzer {
    /**
     * The code of a diagnostic is either a plain value or an object with a value and a link target
     */
    public static getDiagnosticCode(d: vscode.Diagnostic): string {
        const code = d.code as any;
        return String(code && code.value !== undefined ? code.value : code);
    }

    public static isSupportedDiagnostic(d: vscode.Diagnostic): boolean {
        return !!d.code && (Object.values(DiagnosticCodes) as string[]).includes(DiagnosticAnalyzer.getDiagnosticCode(d));
    }

    /**
     * Returns the first diagnostic at the given range that AL Navigator offers a quick fix for
     */
    public static getRelevantDiagnosticOfCurrentPosition(range: vscode.Range, document: vscode.TextDocument | undefined): vscode.Diagnostic | undefined {
        if (!document) {
            return undefined;
        }
        return vscode.languages.getDiagnostics(document.uri)
            .find(d => d.range.contains(range) && DiagnosticAnalyzer.isSupportedDiagnostic(d));
    }
}
