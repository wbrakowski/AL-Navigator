import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { analyzeReport, AnalysisType, isSamePath, readTextFile } from './reportFiles';
import { ReportFinding } from './reportFindings';
import { log } from '../additional/console';

export interface AnalyzedReport {
    /** The RDLC layout that was analyzed. A report with Word or Excel layouts only has none. */
    layoutPath?: string;
    alPath?: string;
    /** The files of the further layouts of the report. Their fields are part of the dataset comparison. */
    otherLayoutFiles: string[];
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
 * A report stays under observation after its analysis: when one of its layouts or its AL file changes
 * on disk, the analysis runs again, so fixed findings disappear and new ones appear.
 */
export class ReportDiagnostics implements vscode.Disposable {
    public static readonly SOURCE = 'AL Navigator';
    private static instance: ReportDiagnostics | undefined;

    private readonly collection = vscode.languages.createDiagnosticCollection(ReportDiagnostics.SOURCE);
    // Agents write to disk without the editor, so file events are used instead of save events
    private readonly watcher = vscode.workspace.createFileSystemWatcher('**/*.{al,rdl,rdlc,docx,xlsx}');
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
        this.reports.set(path.normalize(report.layoutPath || report.alPath).toLowerCase(), report);
        this.updateCollection();
    }

    /**
     * Analyzes the reports again that the given layout or AL file belongs to
     */
    public async refreshFile(filePath: string): Promise<void> {
        const isAffected = (report: AnalyzedReport) => [report.layoutPath, report.alPath, ...report.otherLayoutFiles]
            .some(reportFile => !!reportFile && isSamePath(reportFile, filePath));
        const affectedReports = Array.from(this.reports.entries()).filter(entry => isAffected(entry[1]));
        if (affectedReports.length === 0) {
            return;
        }

        for (const [key, report] of affectedReports) {
            try {
                if ((report.layoutPath && !fs.existsSync(report.layoutPath)) || (report.alPath && !fs.existsSync(report.alPath))) {
                    this.reports.delete(key);
                    continue;
                }
                const al = report.alPath ? { uri: vscode.Uri.file(report.alPath), content: readTextFile(report.alPath) } : undefined;
                const analysis = await analyzeReport({ rdlcPath: report.layoutPath, al }, report.types);
                report.findings = analysis.findings;
                report.otherLayoutFiles = analysis.otherLayoutFiles;
            } catch (error) {
                log(`Could not analyze ${report.layoutPath || report.alPath} again: ${error.message}`);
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
                const filePath = finding.file === 'al' ? report.alPath : report.layoutPath;
                const fileDiagnostics = diagnostics.get(filePath) || [];
                const range = new vscode.Range(finding.line, finding.column, finding.line, finding.column + finding.length);
                // Two analyzed RDLC layouts of one report have the same findings in the AL file
                if (fileDiagnostics.some(known => known.message === finding.message && known.range.isEqual(range))) {
                    continue;
                }
                const diagnostic = new vscode.Diagnostic(range, finding.message, SEVERITIES[finding.severity]);
                diagnostic.source = ReportDiagnostics.SOURCE;
                diagnostic.code = finding.code;
                diagnostics.set(filePath, [...fileDiagnostics, diagnostic]);
            }
        }

        this.collection.clear();
        diagnostics.forEach((fileDiagnostics, filePath) => this.collection.set(vscode.Uri.file(filePath), fileDiagnostics));
    }
}
