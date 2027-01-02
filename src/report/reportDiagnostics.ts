import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { analyzeReport, AnalysisTarget, AnalysisType, isSamePath, readTextFile, ReportAnalysis, resolveReportLayouts } from './reportFiles';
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

interface Refresh {
    timer?: NodeJS.Timeout;
    running: boolean;
    pending: boolean;
    result?: AnalyzedReport;
    waiters: Array<() => void>;
}

const SEVERITIES = {
    error: vscode.DiagnosticSeverity.Error,
    warning: vscode.DiagnosticSeverity.Warning,
    info: vscode.DiagnosticSeverity.Information
};

function reportKey(layoutPath?: string, alPath?: string): string {
    return path.normalize(layoutPath || alPath).toLowerCase();
}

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
    private readonly directories = new Map<string, { watcher: fs.FSWatcher; identity: fs.BigIntStats }>();
    private readonly refreshes = new Map<string, Refresh>();
    private readonly analyses = new Map<string, { files: string[]; changed: boolean }>();

    private constructor() {
        const changed = (uri: vscode.Uri) => {
            const directory = path.dirname(uri.fsPath);
            if (this.directories.has(directory)) {
                // A moved ancestor leaves the native handle watching the old directory.
                this.watchDirectory(directory);
            } else {
                this.schedule(uri.fsPath);
            }
        };
        this.watcher.onDidChange(changed);
        this.watcher.onDidCreate(changed);
        this.watcher.onDidDelete(changed);
    }

    private files(report: AnalyzedReport): string[] {
        return [report.layoutPath, report.alPath, ...report.otherLayoutFiles].filter((file): file is string => !!file);
    }

    private invalidate(filePath: string, directoryOnly = false): string[] {
        const matches = (file: string) => isSamePath(directoryOnly ? path.dirname(file) : file, filePath);
        const keys: string[] = [];
        for (const [key, report] of this.reports) {
            if (this.files(report).some(matches)) {
                keys.push(key);
            }
        }
        // A lookup can outlive a disk refresh, even one that removes the report.
        for (const analysis of this.analyses.values()) {
            if (analysis.files.some(matches)) {
                analysis.changed = true;
            }
        }
        return keys;
    }

    private schedule(filePath: string, directoryOnly = false): void {
        for (const key of this.invalidate(filePath, directoryOnly)) {
            this.enqueue(key, true);
        }
    }

    private syncDirectories(): void {
        // The recursive workspace watcher can miss writes under recently recreated Linux directories.
        if (process.platform !== 'linux') {
            return;
        }
        const needed = new Set<string>();
        for (const report of this.reports.values()) {
            for (const file of this.files(report)) {
                needed.add(path.dirname(file));
            }
        }
        for (const [directory, { watcher }] of this.directories) {
            if (!needed.has(directory)) {
                this.directories.delete(directory);
                watcher.close();
            }
        }
        for (const directory of needed) {
            this.watchDirectory(directory);
        }
    }

    private watchDirectory(directory: string): void {
        const previous = this.directories.get(directory);
        let identity: fs.BigIntStats | undefined;
        try {
            // Leave redirected paths and files outside the workspace to VS Code.
            if (vscode.workspace.getWorkspaceFolder(vscode.Uri.file(directory)) && fs.realpathSync(directory) === path.resolve(directory)) {
                identity = fs.statSync(directory, { bigint: true });
            }
        } catch (error) {
            log(`Could not watch ${directory}: ${error.message}`);
        }
        if (previous) {
            if (identity?.dev === previous.identity.dev && identity.ino === previous.identity.ino) {
                return;
            }
            this.directories.delete(directory);
            previous.watcher.close();
            this.schedule(directory, true);
        }
        if (!identity?.isDirectory()) {
            return;
        }
        try {
            const watcher = fs.watch(directory, { persistent: false }, (event, name) => {
                if (this.directories.get(directory)?.watcher !== watcher) {
                    return;
                }
                if (event === 'rename' && name === path.basename(directory)) {
                    this.directories.delete(directory);
                    watcher.close();
                    this.schedule(directory, true);
                } else if (!name) {
                    this.schedule(directory, true);
                } else {
                    this.schedule(path.join(directory, name));
                }
            });
            this.directories.set(directory, { watcher, identity });
            watcher.on('error', error => {
                if (this.directories.get(directory)?.watcher === watcher) {
                    this.directories.delete(directory);
                    watcher.close();
                    log(`Could not watch ${directory}: ${error.message}`);
                    this.schedule(directory, true);
                }
            });
        } catch (error) {
            log(`Could not watch ${directory}: ${error.message}`);
        }
    }

    public static get(): ReportDiagnostics {
        if (!this.instance) {
            this.instance = new ReportDiagnostics();
        }
        return this.instance;
    }

    /** Only the latest analysis of a layout may publish, regardless of lookup completion order. */
    public async analyzeAndPublish(target: AnalysisTarget, types: AnalysisType[]): Promise<ReportAnalysis> {
        const layoutPath = target.rdlcPath;
        const alPath = target.al?.uri.fsPath;
        const key = reportKey(layoutPath, alPath);
        const files = [layoutPath, alPath].filter(Boolean);
        if (target.al && types.includes('dataset')) {
            files.push(...resolveReportLayouts(target.al.content, alPath).map(layout => layout.filePath));
        }
        const current = { files, changed: false };
        this.analyses.set(key, current);
        try {
            const analysis = await analyzeReport(target, types);
            if (this.analyses.get(key) === current) {
                const { findings, otherLayoutFiles } = analysis;
                this.storeReport(key, { layoutPath, alPath, types, findings, otherLayoutFiles }, current.changed);
            }
            return analysis;
        } finally {
            if (this.analyses.get(key) === current) {
                this.analyses.delete(key);
            }
        }
    }

    /**
     * Shows the findings of a report. They replace the findings of an earlier analysis of the same layout.
     */
    public publish(report: AnalyzedReport): void {
        const key = reportKey(report.layoutPath, report.alPath);
        this.analyses.delete(key);
        this.storeReport(key, report, false);
    }

    private storeReport(key: string, report: AnalyzedReport, changed: boolean): void {
        const refresh = this.refreshes.get(key);
        const stale = changed || this.missingPrimaryFile(report);
        // Keep the new selection, but never install findings read before a change.
        const previous = this.reports.get(key);
        const findings = previous && previous.alPath === report.alPath ? previous.findings : [];
        this.reports.set(key, stale ? { ...report, findings } : report);
        // A pending read will use the new selection. An already started read cannot.
        if ((stale || refresh) && !refresh?.pending) {
            this.enqueue(key, true);
        }
        if (stale) {
            this.syncDirectories();
        } else {
            this.updateCollection();
        }
    }

    /**
     * Analyzes the reports again that the given layout or AL file belongs to
     */
    public async refreshFile(filePath: string): Promise<void> {
        await Promise.all(this.invalidate(filePath).map(key => new Promise<void>(resolve => {
            this.enqueue(key, false, resolve);
        })));
    }

    private enqueue(key: string, debounce: boolean, resolve?: () => void): void {
        let refresh = this.refreshes.get(key);
        if (!refresh) {
            refresh = { pending: false, running: false, waiters: [] };
            this.refreshes.set(key, refresh);
        }
        if (resolve) {
            refresh.waiters.push(resolve);
        }
        refresh.pending = true;
        clearTimeout(refresh.timer);
        // Preserve the replacement window even when a previous read is still in flight.
        if (debounce) {
            refresh.timer = setTimeout(() => {
                refresh.timer = undefined;
                void this.run(key, refresh);
            }, 50);
        } else {
            refresh.timer = undefined;
            void this.run(key, refresh);
        }
    }

    private async run(key: string, refresh: Refresh): Promise<void> {
        if (refresh.running) {
            return;
        }
        refresh.running = true;
        do {
            refresh.pending = false;
            refresh.result = await this.refreshReport(this.reports.get(key));
            if (this.refreshes.get(key) !== refresh) {
                return; // Cleared or disposed while awaiting analysis.
            }
        } while (refresh.pending && !refresh.timer);
        refresh.running = false;
        if (!refresh.pending) {
            this.commitReady();
        }
    }

    private commitReady(): void {
        // Publish layouts sharing an AL file together, without waiting for unrelated lookups.
        const group = (key: string) => path.normalize(this.reports.get(key).alPath || key).toLowerCase();
        const busy = new Set<string>();
        for (const [key, refresh] of this.refreshes) {
            if (refresh.running || refresh.pending) {
                busy.add(group(key));
            }
        }
        const completed: string[] = [];
        for (const [key, refresh] of this.refreshes) {
            if (busy.has(group(key))) {
                continue;
            }
            if (refresh.result) {
                this.reports.set(key, refresh.result);
            } else {
                this.reports.delete(key);
            }
            completed.push(key);
        }
        if (completed.length) {
            this.updateCollection();
            // Keep waiters attached if rebinding a replaced directory queued another read.
            for (const key of completed) {
                const refresh = this.refreshes.get(key);
                if (refresh && !refresh.pending) {
                    this.refreshes.delete(key);
                    refresh.waiters.forEach(resolve => resolve());
                }
            }
        }
    }

    private missingPrimaryFile(report: AnalyzedReport): boolean {
        return (!!report.layoutPath && !fs.existsSync(report.layoutPath)) || (!!report.alPath && !fs.existsSync(report.alPath));
    }

    private async refreshReport(report: AnalyzedReport): Promise<AnalyzedReport | undefined> {
        try {
            if (this.missingPrimaryFile(report)) {
                return undefined;
            }
            const al = report.alPath ? { uri: vscode.Uri.file(report.alPath), content: readTextFile(report.alPath) } : undefined;
            const analysis = await analyzeReport({ rdlcPath: report.layoutPath, al }, report.types);
            return { ...report, findings: analysis.findings, otherLayoutFiles: analysis.otherLayoutFiles };
        } catch (error) {
            log(`Could not analyze ${report.layoutPath || report.alPath} again: ${error.message}`);
            return undefined;
        }
    }

    public clear(): void {
        for (const refresh of this.refreshes.values()) {
            clearTimeout(refresh.timer);
            refresh.waiters.forEach(resolve => resolve());
        }
        this.refreshes.clear();
        this.analyses.clear();
        this.reports.clear();
        this.syncDirectories();
        this.collection.clear();
    }

    public dispose(): void {
        this.clear();
        this.collection.dispose();
        this.watcher.dispose();
        ReportDiagnostics.instance = undefined;
    }

    private updateCollection(): void {
        this.syncDirectories();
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
