import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { analyzeReport, AnalysisType, isSamePath, listOtherLayouts, readTextFile } from './reportFiles';
import { ReportFinding } from './reportFindings';
import { log } from '../additional/console';

export interface AnalyzedReport {
    layoutPath: string;
    alPath?: string;
    /** Layouts of the report that were not analyzed. They can use columns that are unused in the analyzed layout. */
    otherLayouts: string[];
    types: AnalysisType[];
    findings: ReportFinding[];
}

const SEVERITIES = {
    error: vscode.DiagnosticSeverity.Error,
    warning: vscode.DiagnosticSeverity.Warning,
    info: vscode.DiagnosticSeverity.Information
};

/**
 * Shows the findings of analyzed reports in the Problems panel, where agents read them as well.
 * A report stays under observation after its analysis: when its layout or AL file changes on disk,
 * the analysis runs again, so fixed findings disappear and new ones appear.
 */
export class ReportDiagnostics implements vscode.Disposable {
    public static readonly SOURCE = 'AL Navigator';
    private static instance: ReportDiagnostics | undefined;

    private readonly collection = vscode.languages.createDiagnosticCollection(ReportDiagnostics.SOURCE);
    // Agents write to disk without the editor, so file events are used instead of save events
    private readonly watcher = vscode.workspace.createFileSystemWatcher('**/*.{al,rdl,rdlc}');
    private readonly reports = new Map<string, AnalyzedReport>();

    private constructor() {
        this.watcher.onDidChange(uri => this.refreshFile(uri.fsPath));
        this.watcher.onDidDelete(uri => this.refreshFile(uri.fsPath));
    }

    public static get(): ReportDiagnostics {
        if (!this.instance) {
            this.instance = new ReportDiagnostics();
        }
        return this.instance;
    }

    /**
     * Shows the findings of a report. They replace the findings of an earlier analysis of the same layout.
     */
    public publish(report: AnalyzedReport): void {
        this.reports.set(path.normalize(report.layoutPath).toLowerCase(), report);
        this.updateCollection();
    }

    /**
     * Analyzes the reports again that the given layout or AL file belongs to
     */
    public async refreshFile(filePath: string): Promise<void> {
        const isAffected = (report: AnalyzedReport) => isSamePath(report.layoutPath, filePath) || (!!report.alPath && isSamePath(report.alPath, filePath));
        const affectedReports = Array.from(this.reports.entries()).filter(entry => isAffected(entry[1]));
        if (affectedReports.length === 0) {
            return;
        }

        for (const [key, report] of affectedReports) {
            try {
                if (!fs.existsSync(report.layoutPath) || (report.alPath && !fs.existsSync(report.alPath))) {
                    this.reports.delete(key);
                    continue;
                }
                const al = report.alPath ? { uri: vscode.Uri.file(report.alPath), content: readTextFile(report.alPath) } : undefined;
                report.otherLayouts = al ? listOtherLayouts(al.content, report.alPath, report.layoutPath) : [];
                report.findings = (await analyzeReport(readTextFile(report.layoutPath), al, report.types)).findings;
            } catch (error) {
                log(`Could not analyze ${report.layoutPath} again: ${error.message}`);
                this.reports.delete(key);
            }
        }
        this.updateCollection();
    }

    public clear(): void {
        this.reports.clear();
        this.collection.clear();
    }

    public dispose(): void {
        this.collection.dispose();
        this.watcher.dispose();
        ReportDiagnostics.instance = undefined;
    }

    private updateCollection(): void {
        const diagnostics = new Map<string, vscode.Diagnostic[]>();
        for (const report of this.reports.values()) {
            for (const finding of report.findings) {
                if (finding.code === 'unused-column' && report.otherLayouts.length > 0) {
                    continue;
                }
                const filePath = finding.file === 'al' ? report.alPath : report.layoutPath;
                // The findings in the AL file belong to one of possibly several layouts
                const message = finding.file === 'al' ? `${finding.message} ${path.basename(report.layoutPath)}` : finding.message;
                const range = new vscode.Range(finding.line, finding.column, finding.line, finding.column + finding.length);
                const diagnostic = new vscode.Diagnostic(range, message, SEVERITIES[finding.severity]);
                diagnostic.source = ReportDiagnostics.SOURCE;
                diagnostic.code = finding.code;
                diagnostics.set(filePath, [...(diagnostics.get(filePath) || []), diagnostic]);
            }
        }

        this.collection.clear();
        diagnostics.forEach((fileDiagnostics, filePath) => this.collection.set(vscode.Uri.file(filePath), fileDiagnostics));
    }
}
