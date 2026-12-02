import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { ReportFontFixer, replaceDocumentContent } from './reportFontFixer';
import { RdlExpressionFixer } from './rdlExpressionFixer';
import { RdlcFileLocator } from '../al/report/rdlcFileLocator';
import { getBaseReportName, isProcessingOnlyReport, isReportObject } from './reportAlText';
import { addDatasetColumns, extractDatasetColumnNames, extractUsedFieldNames, findDatasetDifferences, removeDatasetColumns } from './reportDataset';
import { StringFunctions } from '../additional/stringFunctions';

type AnalysisType = 'all' | 'fonts' | 'expressions' | 'dataset';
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
        const alFilePath = await this.findCorrespondingAlFile(rdlDocument.uri);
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
            const baseReportContent = await this.readBaseReport(alDocument, baseReportName);
            if (baseReportContent && isProcessingOnlyReport(baseReportContent)) {
                vscode.window.showInformationMessage(
                    `This report extension extends "${baseReportName}" which is a processing-only report. The analyze report functionality is not available for processing-only reports and their extensions.`
                );
                return;
            }
        }

        const layoutPaths = RdlcFileLocator.parseALFileForRDLCLayouts(alContent, alDocument.uri.fsPath);
        if (layoutPaths.length === 0) {
            vscode.window.showErrorMessage('No RDL/RDLC layout files found in the AL report file. Make sure the report has RDLCLayout or rendering section with LayoutFile properties.');
            return;
        }

        const existingLayouts = layoutPaths.filter(layoutPath => fs.existsSync(layoutPath));
        if (existingLayouts.length === 0) {
            vscode.window.showErrorMessage(`Layout file(s) not found. Searched for: ${layoutPaths.join(', ')}`);
            return;
        }

        let selectedLayout = existingLayouts[0];
        if (existingLayouts.length > 1) {
            const selected = await vscode.window.showQuickPick(
                existingLayouts.map(layoutPath => ({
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

    private static async promptForAnalysisType(alFileAvailable: boolean): Promise<AnalysisType | undefined> {
        const options: Array<vscode.QuickPickItem & { id: AnalysisType }> = [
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
                detail: 'Shows which AL dataset fields are used/unused in the layout',
                id: 'dataset'
            });
        }

        const selected = await vscode.window.showQuickPick(options, { placeHolder: 'Select analysis type:' });
        return selected ? selected.id : undefined;
    }

    private static async runAnalysis(analysisType: AnalysisType, rdlDocument: vscode.TextDocument, alDocument?: vscode.TextDocument) {
        const results: AnalysisResult[] = [];
        const rdlContent = rdlDocument.getText();

        if (analysisType === 'all' || analysisType === 'fonts') {
            results.push(this.analyzeFonts(rdlContent));
        }
        if (analysisType === 'all' || analysisType === 'expressions') {
            results.push(this.analyzeExpressions(rdlContent));
        }
        if (analysisType === 'all' || analysisType === 'dataset') {
            if (alDocument) {
                results.push(await this.analyzeDataset(rdlContent, alDocument));
            } else if (analysisType === 'dataset') {
                vscode.window.showWarningMessage('Cannot analyze dataset: AL file not found.');
            }
        }

        await this.showResults(results, rdlDocument, alDocument);
    }

    private static analyzeFonts(rdlContent: string): AnalysisResult {
        const issues: AnalysisIssue[] = [
            ...ReportFontFixer.findWrongFonts(rdlContent).map(font => ({
                message: `Line ${font.line + 1}: Font "${font.fontFamily}" should be ${ReportFontFixer.TARGET_FONT}`,
                severity: 'warning' as const
            })),
            ...ReportFontFixer.findTextRunsWithoutFont(rdlContent).map(style => ({
                message: `Line ${style.line + 1}: Style without font family (falls back to Arial)`,
                severity: 'warning' as const
            }))
        ];
        return { type: 'fonts', title: 'Font Analysis', issueCount: issues.length, issues };
    }

    private static analyzeExpressions(rdlContent: string): AnalysisResult {
        const issues = RdlExpressionFixer.findIrregularExpressions(rdlContent).map(expression => ({
            message: `Line ${expression.line + 1}: ${expression.pattern} - ${expression.match}`,
            severity: 'error' as const
        }));
        return { type: 'expressions', title: 'Expression Analysis', issueCount: issues.length, issues };
    }

    private static async analyzeDataset(rdlContent: string, alDocument: vscode.TextDocument): Promise<AnalysisResult> {
        const result: AnalysisResult = { type: 'dataset', title: 'Dataset Analysis', issueCount: 0, issues: [] };
        const alContent = alDocument.getText();
        const ownColumns = extractDatasetColumnNames(alContent);
        let allColumns = ownColumns;

        // The layout of a report extension can also use the columns of the base report
        const baseReportName = getBaseReportName(alContent);
        if (baseReportName) {
            const baseReportContent = await this.readBaseReport(alDocument, baseReportName);
            if (!baseReportContent) {
                result.issues.push({
                    message: `Cannot analyze report extension: Base report "${baseReportName}" not found. The dataset analysis requires access to the base report to provide accurate results.`,
                    severity: 'error'
                });
                return result;
            }
            allColumns = [...ownColumns, ...extractDatasetColumnNames(baseReportContent)];
        }

        const usedFields = extractUsedFieldNames(rdlContent);
        result.unusedFields = findDatasetDifferences(ownColumns, usedFields).unused;
        result.missingFields = findDatasetDifferences(allColumns, usedFields).missing;
        result.issueCount = result.unusedFields.length + result.missingFields.length;
        result.issues = [
            ...result.unusedFields.map(field => ({ message: `Unused in layout: column "${field}"`, severity: 'info' as const })),
            ...result.missingFields.map(field => ({ message: `Missing in AL dataset: Fields!${field}`, severity: 'error' as const })),
            { message: `Total fields defined in AL: ${allColumns.length}`, severity: 'info' },
            { message: `Total fields used in layout: ${usedFields.length}`, severity: 'info' }
        ];
        return result;
    }

    private static async showResults(results: AnalysisResult[], rdlDocument: vscode.TextDocument, alDocument?: vscode.TextDocument) {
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
        output.appendLine(`Report File: ${path.basename(rdlDocument.fileName)}`);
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

    private static async fixIssues(results: AnalysisResult[], rdlDocument: vscode.TextDocument, alDocument?: vscode.TextDocument) {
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
            vscode.window.showInformationMessage(`Report fixes applied: ${done.join('; ')}.`);
        }
    }

    /**
     * Reads the base report of a report extension: from the workspace, otherwise via "Go to Definition" from the symbols
     */
    private static async readBaseReport(extensionDocument: vscode.TextDocument, baseReportName: string): Promise<string | undefined> {
        try {
            const baseReportUri = (await this.findReportInWorkspace(baseReportName))
                || (await this.findBaseReportUsingDefinition(extensionDocument, baseReportName));
            return baseReportUri ? (await vscode.workspace.openTextDocument(baseReportUri)).getText() : undefined;
        } catch (error) {
            return undefined;
        }
    }

    private static async findReportInWorkspace(reportName: string): Promise<vscode.Uri | undefined> {
        const declaration = new RegExp(`^\\s*report\\s+\\d+\\s+"?${StringFunctions.escapeRegExp(reportName)}"?\\s*$`, 'mi');
        for (const file of await vscode.workspace.findFiles('**/*.al', '**/node_modules/**')) {
            try {
                if (declaration.test(fs.readFileSync(file.fsPath, 'utf8'))) {
                    return file;
                }
            } catch (error) {
                // Files that cannot be read are skipped
            }
        }
        return undefined;
    }

    private static async findBaseReportUsingDefinition(extensionDocument: vscode.TextDocument, baseReportName: string): Promise<vscode.Uri | undefined> {
        const match = new RegExp(`extends\\s+"?${StringFunctions.escapeRegExp(baseReportName)}`, 'i').exec(extensionDocument.getText());
        if (!match) {
            return undefined;
        }

        // A position inside the base report name
        const position = extensionDocument.positionAt(match.index + match[0].length - 1);
        const definitions = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', extensionDocument.uri, position);
        return definitions && definitions.length > 0 ? definitions[0].uri : undefined;
    }

    /**
     * Finds the AL report whose layout properties point to the given RDL/RDLC file
     */
    private static async findCorrespondingAlFile(rdlUri: vscode.Uri): Promise<string | undefined> {
        const workspaceFolder = vscode.workspace.getWorkspaceFolder(rdlUri);
        if (!workspaceFolder) {
            return undefined;
        }

        const rdlPath = path.normalize(rdlUri.fsPath).toLowerCase();
        const rdlBaseName = path.basename(rdlPath, path.extname(rdlPath));
        const alFiles = await vscode.workspace.findFiles(new vscode.RelativePattern(workspaceFolder, '**/*.al'), '**/node_modules/**');
        let reportWithSameLayoutName: string | undefined;

        for (const file of alFiles) {
            try {
                const content = fs.readFileSync(file.fsPath, 'utf8');
                if (!content.toLowerCase().includes(rdlBaseName) || !isReportObject(content)) {
                    continue;
                }
                const layoutPaths = RdlcFileLocator.parseALFileForRDLCLayouts(content, file.fsPath).map(layoutPath => layoutPath.toLowerCase());
                if (layoutPaths.includes(rdlPath)) {
                    return file.fsPath;
                }
                if (!reportWithSameLayoutName && layoutPaths.some(layoutPath => path.basename(layoutPath, path.extname(layoutPath)) === rdlBaseName)) {
                    reportWithSameLayoutName = file.fsPath;
                }
            } catch (error) {
                // Files that cannot be read are skipped
            }
        }
        // Without an exact match of the path, a report that names a layout file like this one is the best guess
        return reportWithSameLayoutName;
    }
}
