import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { ReportFontFixer, replaceDocumentContent } from './reportFontFixer';
import { RdlExpressionFixer } from './rdlExpressionFixer';
import { getBaseReportName, isProcessingOnlyReport, isReportObject } from './reportAlText';
import { addDatasetColumns, removeDatasetColumns } from './reportDataset';
import { ALL_ANALYSIS_TYPES, analyzeReport, AnalysisType, findReportOfLayout, readBaseReport, ReportAnalysis, resolveReportLayouts } from './reportFiles';
import { ReportFinding } from './reportFindings';
import { ReportDiagnostics } from './reportDiagnostics';

type AnalysisChoice = 'all' | AnalysisType;
type FixType = 'fonts' | 'expressions' | 'dataset-unused' | 'dataset-missing';

interface AnalysisIssue {
    message: string;
    severity: 'error' | 'warning' | 'info';
}

interface AnalysisResult {
    type: AnalysisType;
    title: string;
    issueCount: number;
    issues: AnalysisIssue[];
    unusedFields?: string[];
    missingFields?: string[];
}

/**
 * Unified Report Analyzer
 * Analyzes report files for fonts, expressions, and dataset issues
 * Can be called from both AL files and RDL/RDLC files
 */
export class ReportAnalyzer {
    private static outputChannel: vscode.OutputChannel | undefined;

    /**
     * Main entry point for report analysis
     */
    public static async analyzeReport() {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            vscode.window.showErrorMessage('No active editor found.');
            return;
        }

        const document = editor.document;
        const fileName = document.fileName.toLowerCase();

        if (fileName.endsWith('.rdl') || fileName.endsWith('.rdlc')) {
            await this.analyzeFromRdlFile(document);
        } else if (fileName.endsWith('.al')) {
            await this.analyzeFromAlFile(document);
        } else {
            vscode.window.showWarningMessage('This command only works with .al, .rdl, or .rdlc files.');
        }
    }

    private static async analyzeFromRdlFile(rdlDocument: vscode.TextDocument) {
        const alFilePath = await findReportOfLayout(rdlDocument.uri.fsPath);
        const alDocument = alFilePath ? await vscode.workspace.openTextDocument(alFilePath) : undefined;

        const analysisType = await this.promptForAnalysisType(!!alDocument);
        if (analysisType) {
            await this.runAnalysis(analysisType, rdlDocument, alDocument);
        }
    }

    private static async analyzeFromAlFile(alDocument: vscode.TextDocument) {
        const alContent = alDocument.getText();
        if (!isReportObject(alContent)) {
            vscode.window.showWarningMessage('This AL file does not appear to be a report or report extension.');
            return;
        }

        // A report extension without own layout uses the layout of its base report
        const baseReportName = getBaseReportName(alContent);
        if (isProcessingOnlyReport(alContent)) {
            if (!baseReportName) {
                vscode.window.showInformationMessage(
                    'This is a processing-only report. The analyze report functionality is not available for processing-only reports.'
                );
                return;
            }
            const baseReportContent = await readBaseReport(alDocument.uri, alContent, baseReportName);
            if (baseReportContent && isProcessingOnlyReport(baseReportContent)) {
                vscode.window.showInformationMessage(
                    `This report extension extends "${baseReportName}" which is a processing-only report. The analyze report functionality is not available for processing-only reports and their extensions.`
                );
                return;
            }
        }

        const layouts = resolveReportLayouts(alContent, alDocument.uri.fsPath).filter(layout => layout.type !== 'other');
        if (layouts.length === 0) {
            vscode.window.showErrorMessage('No layout files found in the AL report file. Make sure the report has a layout property (RDLCLayout, WordLayout, ExcelLayout) or a rendering section with LayoutFile properties.');
            return;
        }

        const existingLayouts = layouts.filter(layout => fs.existsSync(layout.filePath));
        if (existingLayouts.length === 0) {
            vscode.window.showErrorMessage(`Layout file(s) not found. Searched for: ${layouts.map(layout => layout.filePath).join(', ')}`);
            return;
        }

        const rdlcLayouts = existingLayouts.filter(layout => layout.type === 'rdlc').map(layout => layout.filePath);
        if (rdlcLayouts.length === 0) {
            // Word and Excel layouts have no fonts or expressions to check, only the dataset is compared with them
            await this.runAnalysis('dataset', undefined, alDocument);
            return;
        }

        let selectedLayout = rdlcLayouts[0];
        if (rdlcLayouts.length > 1) {
            const selected = await vscode.window.showQuickPick(
                rdlcLayouts.map(layoutPath => ({
                    label: path.basename(layoutPath),
                    description: path.dirname(layoutPath),
                    filePath: layoutPath
                })),
                { placeHolder: 'Multiple layouts found. Select which one to analyze:' }
            );
            if (!selected) {
                return;
            }
            selectedLayout = selected.filePath;
        }

        const analysisType = await this.promptForAnalysisType(true);
        if (analysisType) {
            await this.runAnalysis(analysisType, await vscode.workspace.openTextDocument(selectedLayout), alDocument);
        }
    }

    private static async promptForAnalysisType(alFileAvailable: boolean): Promise<AnalysisChoice | undefined> {
        const options: Array<vscode.QuickPickItem & { id: AnalysisChoice }> = [
            {
                label: '$(eye) Analyze All',
                description: 'Run all analyses',
                detail: 'Check fonts, expressions, and dataset variables',
                id: 'all'
            },
            {
                label: '$(symbol-color) Analyze Report Fonts',
                description: 'Find non-Segoe UI fonts',
                detail: 'Detects fonts that should be replaced (preserves barcode fonts)',
                id: 'fonts'
            },
            {
                label: '$(symbol-keyword) Analyze Expression Irregularities',
                description: 'Find irregular RDL expressions',
                detail: 'Detects common errors like Code.GetData without parameters',
                id: 'expressions'
            }
        ];

        // The dataset can only be compared when the AL report of the layout is known
        if (alFileAvailable) {
            options.push({
                label: '$(database) Analyze Dataset Variables',
                description: 'Find unused variables and missing fields',
                detail: 'Shows which AL dataset fields are used/unused in the layouts (RDLC, Word, Excel)',
                id: 'dataset'
            });
        }

        const selected = await vscode.window.showQuickPick(options, { placeHolder: 'Select analysis type:' });
        return selected ? selected.id : undefined;
    }

    private static async runAnalysis(choice: AnalysisChoice, rdlDocument: vscode.TextDocument | undefined, alDocument?: vscode.TextDocument) {
        let types: AnalysisType[] = choice === 'all' ? ALL_ANALYSIS_TYPES : [choice];
        if (!alDocument) {
            if (choice === 'dataset') {
                vscode.window.showWarningMessage('Cannot analyze dataset: AL file not found.');
            }
            types = types.filter(type => type !== 'dataset');
        }

        const al = alDocument ? { uri: alDocument.uri, content: alDocument.getText() } : undefined;
        const rdlcPath = rdlDocument ? rdlDocument.uri.fsPath : undefined;
        const analysis = await analyzeReport({ rdlcPath, rdlContent: rdlDocument ? rdlDocument.getText() : undefined, al }, types);
        ReportDiagnostics.get().publish({
            layoutPath: rdlcPath,
            alPath: alDocument ? alDocument.uri.fsPath : undefined,
            otherLayoutFiles: analysis.otherLayoutFiles,
            types,
            findings: analysis.findings
        });

        await this.showResults(this.toResults(types, analysis), rdlDocument, alDocument);
    }

    private static toResults(types: AnalysisType[], analysis: ReportAnalysis): AnalysisResult[] {
        const toIssues = (findings: ReportFinding[]): AnalysisIssue[] => findings.map(finding => ({
            message: `${finding.file === 'al' ? 'AL line' : 'Line'} ${finding.line + 1}: ${finding.message}`,
            severity: finding.severity
        }));
        const results: AnalysisResult[] = [];

        if (types.includes('fonts')) {
            const issues = toIssues(analysis.findings.filter(finding => finding.code === 'font' || finding.code === 'style-without-font'));
            results.push({ type: 'fonts', title: 'Font Analysis', issueCount: issues.length, issues });
        }
        if (types.includes('expressions')) {
            const issues = toIssues(analysis.findings.filter(finding => finding.code === 'expression'));
            results.push({ type: 'expressions', title: 'Expression Analysis', issueCount: issues.length, issues });
        }
        if (analysis.datasetError) {
            results.push({ type: 'dataset', title: 'Dataset Analysis', issueCount: 0, issues: [{ message: analysis.datasetError, severity: 'error' }] });
        } else if (analysis.dataset) {
            const dataset = analysis.dataset;
            const comparedLayouts = analysis.otherLayouts.filter(layout => !!layout.fields).map(layout => layout.path);
            const notes: AnalysisIssue[] = [];
            if (comparedLayouts.length > 0) {
                notes.push({ message: `Also compared with: ${comparedLayouts.join(', ')}`, severity: 'info' });
            }
            if (dataset.unusedNote) {
                notes.push({ message: dataset.unusedNote, severity: 'info' });
            }
            results.push({
                type: 'dataset',
                title: 'Dataset Analysis',
                issueCount: dataset.findings.length,
                issues: [
                    ...toIssues(dataset.findings),
                    ...notes,
                    { message: `Total fields defined in AL: ${dataset.columnCount}`, severity: 'info' },
                    { message: `Total fields used in layout: ${dataset.usedFieldCount}`, severity: 'info' }
                ],
                unusedFields: dataset.unusedColumns,
                missingFields: dataset.missingFields
            });
        }
        return results;
    }

    private static async showResults(results: AnalysisResult[], rdlDocument: vscode.TextDocument | undefined, alDocument?: vscode.TextDocument) {
        const totalIssues = results.reduce((sum, result) => sum + result.issueCount, 0);
        const hasErrors = results.some(result => result.issueCount === 0 && result.issues.some(issue => issue.severity === 'error'));
        if (totalIssues === 0 && !hasErrors) {
            vscode.window.showInformationMessage('Report analysis complete: no issues found.');
            return;
        }

        if (!this.outputChannel) {
            this.outputChannel = vscode.window.createOutputChannel('Report Analysis');
        }
        const output = this.outputChannel;
        output.clear();
        output.appendLine('═══════════════════════════════════════════════════════');
        output.appendLine('  REPORT ANALYSIS RESULTS');
        output.appendLine('═══════════════════════════════════════════════════════');
        output.appendLine('');
        if (rdlDocument) {
            output.appendLine(`Report File: ${path.basename(rdlDocument.fileName)}`);
        }
        if (alDocument) {
            output.appendLine(`AL File: ${path.basename(alDocument.fileName)}`);
        }

        for (const result of results) {
            output.appendLine('');
            output.appendLine(`━━━ ${result.title} ━━━`);
            output.appendLine(`Issues found: ${result.issueCount}`);
            output.appendLine('');
            if (result.issues.length === 0) {
                output.appendLine('No issues found');
            }
            for (const issue of result.issues) {
                const label = issue.severity === 'error' ? '[Error]' : issue.severity === 'warning' ? '[Warning]' : '[Info]';
                output.appendLine(`${label} ${issue.message}`);
            }
        }
        output.appendLine('');
        output.appendLine('═══════════════════════════════════════════════════════');
        // The focus stays in the editor. With the focus in the output panel, VS Code reports the panel
        // as active editor and the next command would not find the report.
        output.show(true);

        const summary = `Found ${totalIssues} issue(s). View details in 'Report Analysis' output panel.`;
        if (totalIssues === 0) {
            vscode.window.showWarningMessage(`Report analysis could not be completed. View details in 'Report Analysis' output panel.`);
        } else if ((await vscode.window.showInformationMessage(summary, 'Fix Issues', 'Close')) === 'Fix Issues') {
            await this.fixIssues(results, rdlDocument, alDocument);
        }
    }

    private static async fixIssues(results: AnalysisResult[], rdlDocument: vscode.TextDocument | undefined, alDocument?: vscode.TextDocument) {
        const fixOptions: Array<vscode.QuickPickItem & { fix: FixType }> = [];
        const unusedFields: string[] = [];
        const missingFields: string[] = [];

        for (const result of results.filter(r => r.issueCount > 0)) {
            if (result.type === 'fonts') {
                fixOptions.push({
                    label: '$(symbol-color) Fix Font Issues',
                    description: `Set ${ReportFontFixer.TARGET_FONT} in ${result.issueCount} place(s)`,
                    fix: 'fonts'
                });
            } else if (result.type === 'expressions') {
                fixOptions.push({
                    label: '$(symbol-keyword) Fix Expression Issues',
                    description: `Fix ${result.issueCount} irregular expression(s)`,
                    fix: 'expressions'
                });
            } else if (result.type === 'dataset' && alDocument) {
                unusedFields.push(...(result.unusedFields || []));
                missingFields.push(...(result.missingFields || []));
                if (unusedFields.length > 0) {
                    fixOptions.push({
                        label: '$(trash) Remove Unused Dataset Variables',
                        description: `Remove ${unusedFields.length} unused field(s) from AL`,
                        fix: 'dataset-unused'
                    });
                }
                if (missingFields.length > 0) {
                    fixOptions.push({
                        label: '$(add) Add Missing Fields to AL Dataset',
                        description: `Add ${missingFields.length} missing field(s) to AL report`,
                        fix: 'dataset-missing'
                    });
                }
            }
        }

        const selected = await vscode.window.showQuickPick(fixOptions, {
            placeHolder: 'Select which issues to fix:',
            canPickMany: true
        });
        if (!selected || selected.length === 0) {
            return;
        }

        const done: string[] = [];
        try {
            for (const option of selected) {
                switch (option.fix) {
                    case 'fonts': {
                        const fonts = await ReportFontFixer.applyFontFixes(rdlDocument);
                        done.push(`replaced ${fonts.replaced} font(s), added a font to ${fonts.added} style(s)`);
                        break;
                    }
                    case 'expressions': {
                        done.push(`fixed ${await RdlExpressionFixer.applyExpressionFixes(rdlDocument)} expression(s)`);
                        break;
                    }
                    case 'dataset-unused': {
                        const removal = removeDatasetColumns(alDocument.getText(), unusedFields);
                        await replaceDocumentContent(alDocument, removal.content);
                        done.push(`removed ${removal.removed.length} unused column(s) (the layout dataset is updated with the next build)`);
                        break;
                    }
                    case 'dataset-missing': {
                        const content = addDatasetColumns(alDocument.getText(), missingFields);
                        if (!content) {
                            vscode.window.showErrorMessage('Could not find a dataitem in the AL file to add fields to.');
                            break;
                        }
                        await replaceDocumentContent(alDocument, content);
                        await vscode.window.showTextDocument(alDocument);
                        done.push(`added ${missingFields.length} column(s), please set their source expressions`);
                        break;
                    }
                }
            }
        } catch (error) {
            vscode.window.showErrorMessage(`Error fixing report issues: ${error.message}`);
        }

        if (done.length > 0) {
            // The fixed files were saved. The Problems panel is updated here and not only by the file watcher,
            // so that it is up to date when the message appears.
            await ReportDiagnostics.get().refreshFile((rdlDocument || alDocument).uri.fsPath);
            vscode.window.showInformationMessage(`Report fixes applied: ${done.join('; ')}.`);
        }
    }
}
