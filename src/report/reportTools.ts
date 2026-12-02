import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as FolderHelper from '../files/folderHelper';
import { getAllReportsFromAppFiles } from '../files/fileHelper';
import { Report } from '../al/report/report';
import { VALID_COLUMN_NAME } from '../al/report/reportColumnRenamer';
import { variableSync } from '../al/report/variableSync';
import { isReportObject } from './reportAlText';
import { extractDatasetColumnNames, renameDatasetColumn } from './reportDataset';
import { ReportDiagnostics } from './reportDiagnostics';
import { ALL_ANALYSIS_TYPES, analyzeReport, findReportFiles, readTextFile, resolveReportLayouts, resolveWorkspacePath, writeTextFile } from './reportFiles';
import { summarizeFindings } from './reportFindings';
import { ReportFontFixer } from './reportFontFixer';
import { summarizeExcelLayout, summarizeLayout, summarizeWordLayout } from './reportLayoutSummary';
import { readExcelLayout, readWordLayout } from './officeLayouts';
import { log } from '../additional/console';

export interface ReportFileInput {
    /** An AL report or report extension, or a layout file */
    filePath: string;
    /** Selects one of several layouts of the AL report */
    layoutPath?: string;
}

export interface LayoutInput extends ReportFileInput {
    search?: string;
}

export interface RenameColumnInput {
    filePath: string;
    oldName: string;
    newName: string;
}

export interface CopyReportInput {
    /** Object ID or name of the report to copy */
    report: string;
    newName: string;
    createExtension?: boolean;
    targetFolder?: string;
    layoutFolder?: string;
}

function toRelativePath(filePath: string): string {
    return vscode.workspace.asRelativePath(filePath, false);
}

function fileNameOf(filePath: string): string {
    return path.basename(String(filePath || ''));
}

// VS Code does not check the input of a tool against its schema, and a model can leave out a property
function requireText(input: object, property: string, hint: string): string {
    const value = input ? (input as any)[property] : undefined;
    const text = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
    if (!text) {
        throw new Error(`${property} is missing. Pass ${hint}.`);
    }
    return text;
}

// ============================================================================
// The tools as functions that take the input of the agent and return its result
// ============================================================================

export async function analyzeReportForAgent(input: ReportFileInput) {
    const files = await findReportFiles(input.filePath, input.layoutPath);
    // Fonts, expressions and line numbers exist for an RDLC layout only. Word and Excel layouts are part of the dataset comparison.
    const rdlcPath = files.layoutType === 'rdlc' ? files.layoutPath : undefined;
    if (!files.alPath && !rdlcPath) {
        throw new Error(`No AL report refers to ${input.filePath}. A Word or Excel layout can only be checked against its report: pass the AL file of the report.`);
    }
    const al = files.alPath ? { uri: vscode.Uri.file(files.alPath), content: readTextFile(files.alPath) } : undefined;
    const types = ALL_ANALYSIS_TYPES.filter(type => type === 'dataset' ? !!al : !!rdlcPath);
    const analysis = await analyzeReport({ rdlcPath, al }, types);
    ReportDiagnostics.get().publish({ layoutPath: rdlcPath, alPath: files.alPath, otherLayoutFiles: analysis.otherLayoutFiles, types, findings: analysis.findings });

    const { missingColumns, unusedColumns, ...layoutFindings } = summarizeFindings(analysis.findings);
    const notes: string[] = [];
    if (!files.alPath) {
        notes.push('No AL report refers to this layout, so the dataset was not compared.');
    }
    if (analysis.datasetError) {
        notes.push(analysis.datasetError);
    }
    if (analysis.dataset && analysis.dataset.unusedNote) {
        notes.push(analysis.dataset.unusedNote);
    }
    const comparedLayouts = analysis.otherLayouts.filter(layout => !!layout.fields).map(layout => layout.path);

    return {
        report: files.alPath ? toRelativePath(files.alPath) : undefined,
        layout: rdlcPath ? toRelativePath(rdlcPath) : undefined,
        // The further layouts whose fields were compared with the dataset as well
        alsoCompared: comparedLayouts.length > 0 ? comparedLayouts : undefined,
        // Without a comparison the lists are left out, an empty list would read as "nothing found"
        ...(analysis.dataset ? { missingColumns, unusedColumns } : {}),
        ...(rdlcPath ? layoutFindings : {}),
        notes: notes.length > 0 ? notes : undefined
    };
}

export async function getReportLayoutForAgent(input: LayoutInput) {
    const files = await findReportFiles(input.filePath, input.layoutPath);
    const description = files.layoutType === 'word' ? summarizeWordLayout(readWordLayout(fs.readFileSync(files.layoutPath)), input.search)
        : files.layoutType === 'excel' ? summarizeExcelLayout(readExcelLayout(fs.readFileSync(files.layoutPath)), input.search)
            : summarizeLayout(readTextFile(files.layoutPath), input.search);
    return {
        report: files.alPath ? toRelativePath(files.alPath) : undefined,
        layout: toRelativePath(files.layoutPath),
        type: files.layoutType,
        otherLayouts: files.otherLayouts.length > 0 ? files.otherLayouts : undefined,
        ...description
    };
}

export async function renameReportColumnForAgent(input: RenameColumnInput) {
    const filePath = requireText(input, 'filePath', 'the absolute path of the AL report that defines the column');
    const oldName = requireText(input, 'oldName', 'the current name of the column');
    const newName = requireText(input, 'newName', 'the new name of the column');

    const alPath = resolveWorkspacePath(filePath);
    if (!/\.al$/i.test(alPath) || !fs.existsSync(alPath)) {
        throw new Error(`AL file not found: ${filePath}. Pass the absolute path of the AL report that defines the column.`);
    }
    const alContent = readTextFile(alPath);
    if (!isReportObject(alContent)) {
        throw new Error(`${filePath} does not contain a report or a report extension.`);
    }
    if (!VALID_COLUMN_NAME.test(newName)) {
        throw new Error(`"${newName}" is not a valid column name. Use letters, digits and underscores, and do not start with a digit.`);
    }

    const columns = extractDatasetColumnNames(alContent);
    const renamed = renameDatasetColumn(alContent, oldName, newName);
    if (!renamed) {
        throw new Error(`The dataset of ${filePath} has no column "${oldName}". Its columns: ${columns.join(', ')}`);
    }
    if (columns.some(column => column.toLowerCase() === newName.toLowerCase() && column !== renamed.oldName)) {
        throw new Error(`The dataset already has a column "${newName}".`);
    }

    await writeTextFile(alPath, renamed.content);
    const layouts = resolveReportLayouts(alContent, alPath);
    const filesOfType = (type: string) => layouts.filter(layout => layout.type === type).map(layout => layout.filePath);
    const updatedLayouts = [
        ...variableSync.renameFieldInRdlFiles(filesOfType('rdlc'), renamed.oldName, newName),
        ...variableSync.renameFieldInWordFiles(filesOfType('word'), renamed.oldName, newName)
    ];
    await ReportDiagnostics.get().refreshFile(alPath);

    const excelLayouts = layouts.filter(layout => layout.type === 'excel').map(layout => layout.path);
    log(`Renamed column ${renamed.oldName} to ${newName} in ${alPath} and ${updatedLayouts.length} layout(s)`);
    return {
        report: toRelativePath(alPath),
        renamed: { from: renamed.oldName, to: newName },
        updatedLayouts: updatedLayouts.map(toRelativePath),
        note: excelLayouts.length > 0
            ? `Excel layouts are not updated: ${excelLayouts.join(', ')}. Their queries and pivot tables still use the old name and have to be changed in Excel.`
            : undefined
    };
}

export async function fixReportFontsForAgent(input: ReportFileInput) {
    const files = await findReportFiles(input.filePath, input.layoutPath);
    if (files.layoutType !== 'rdlc') {
        throw new Error(`${fileNameOf(files.layoutPath)} is not an RDLC layout. The font can only be set in RDLC layouts.`);
    }
    const result = ReportFontFixer.fixFonts(readTextFile(files.layoutPath));
    if (result.replaced + result.added > 0) {
        await writeTextFile(files.layoutPath, result.content);
        await ReportDiagnostics.get().refreshFile(files.layoutPath);
        log(`Set ${ReportFontFixer.TARGET_FONT} in ${files.layoutPath}: replaced ${result.replaced} font(s), added a font to ${result.added} style(s)`);
    }
    return {
        layout: toRelativePath(files.layoutPath),
        font: ReportFontFixer.TARGET_FONT,
        replacedFonts: result.replaced,
        stylesWithAddedFont: result.added,
        note: 'Barcode fonts are left unchanged.'
    };
}

export async function copyReportForAgent(input: CopyReportInput) {
    const wanted = requireText(input, 'report', 'the object ID or the exact object name of the report to copy').toLowerCase();
    const newName = requireText(input, 'newName', 'the object name of the new report');

    const workspaceFolder = FolderHelper.getActiveWorkspacePath();
    if (!workspaceFolder) {
        throw new Error('No workspace folder is open.');
    }
    const packagesFolder = FolderHelper.getAlPackagesFolder(workspaceFolder);
    if (!packagesFolder) {
        throw new Error("No package cache folder found. The user has to download the symbols or check the 'al.packageCachePath' setting.");
    }

    const reports = getAllReportsFromAppFiles(packagesFolder);
    const report = reports.find(candidate => String(candidate.id) === wanted)
        || reports.find(candidate => candidate.name.toLowerCase() === wanted)
        || reports.find(candidate => (candidate.caption || '').toLowerCase() === wanted);
    if (!report) {
        throw new Error(`Report "${input.report}" was not found in the app packages in ${packagesFolder}. Pass its object ID or its exact object name. Only apps that include their source code can be read.`);
    }

    const createExtension = !!input.createExtension;
    const alFolder = input.targetFolder ? resolveWorkspacePath(input.targetFolder) : Report.findAlFolders(workspaceFolder, createExtension)[0];
    const layoutFolder = input.layoutFolder
        ? resolveWorkspacePath(input.layoutFolder)
        : FolderHelper.findFoldersWithReportLayouts(workspaceFolder)[0] || alFolder;
    for (const folder of [alFolder, layoutFolder]) {
        const relativeFolder = path.relative(workspaceFolder, folder);
        if (relativeFolder === '..' || relativeFolder.startsWith('..' + path.sep) || path.isAbsolute(relativeFolder)) {
            throw new Error(`${folder} is outside of the workspace folder ${workspaceFolder}. Pass a folder inside of it.`);
        }
    }

    const result = await Report.createReportFiles(report, newName, createExtension, workspaceFolder, alFolder, layoutFolder);
    if (!result) {
        throw new Error(`Report '${report.name}' not found in ${report.appName}.`);
    }
    if (result.createdFiles.length === 0) {
        throw new Error(`Nothing was created: ${path.basename(result.alFilePath)} and its layouts already exist. Pass another newName.`);
    }

    log(`Created ${result.createdFiles.join(', ')} from ${report.appName}`);
    // Without a suggested ID a copy keeps the ID of the original report, a report extension gets the ID 0
    const objectId = result.objectId || (createExtension ? 0 : report.id);
    let note: string | undefined;
    if (result.objectId === 0) {
        note = createExtension
            ? 'No free object ID could be suggested, so the report extension has the ID 0 and does not compile. Assign a free ID.'
            : 'No free object ID could be suggested, so the ID of the original report was kept. Assign a free ID.';
    }
    return {
        report: toRelativePath(result.alFilePath),
        createdFiles: result.createdFiles,
        layoutFolder: toRelativePath(layoutFolder),
        source: `report ${report.id} "${report.name}" from ${report.appName}`,
        objectId,
        note
    };
}

// ============================================================================
// Registration as language model tools
// ============================================================================

interface ToolDefinition<T> {
    /** Shown in the chat while the tool runs */
    invocationMessage: (input: T) => string;
    /** Only for tools that change files: what the user is asked to confirm */
    confirmation?: (input: T) => string;
    run: (input: T) => Promise<object>;
}

class AgentTool<T> implements vscode.LanguageModelTool<T> {
    constructor(private readonly name: string, private readonly definition: ToolDefinition<T>) { }

    prepareInvocation(options: vscode.LanguageModelToolInvocationPrepareOptions<T>): vscode.PreparedToolInvocation {
        const input = options.input || {} as T;
        return {
            invocationMessage: this.definition.invocationMessage(input),
            confirmationMessages: this.definition.confirmation
                ? { title: 'AL Navigator', message: this.definition.confirmation(input) }
                : undefined
        };
    }

    async invoke(options: vscode.LanguageModelToolInvocationOptions<T>): Promise<vscode.LanguageModelToolResult> {
        try {
            const result = await this.definition.run(options.input || {} as T);
            return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(JSON.stringify(result))]);
        } catch (error) {
            // The message goes back to the agent, which can correct its input
            log(`${this.name} failed: ${error.message}`);
            throw error;
        }
    }
}

function defineTool<T>(name: string, definition: ToolDefinition<T>): [string, vscode.LanguageModelTool<T>] {
    return [name, new AgentTool(name, definition)];
}

/**
 * The tools by their name. Every tool listed here also has to be declared in package.json (contributes.languageModelTools).
 */
export const REPORT_TOOLS = new Map<string, vscode.LanguageModelTool<any>>([
    defineTool<ReportFileInput>('alnavigator_analyze_report', {
        invocationMessage: input => `Analyzing the report ${fileNameOf(input.filePath)}`,
        run: analyzeReportForAgent
    }),
    defineTool<LayoutInput>('alnavigator_get_report_layout', {
        invocationMessage: input => `Reading the layout of ${fileNameOf(input.filePath)}`,
        run: getReportLayoutForAgent
    }),
    defineTool<RenameColumnInput>('alnavigator_rename_report_column', {
        invocationMessage: input => `Renaming the column ${input.oldName} to ${input.newName}`,
        confirmation: input => `Rename the dataset column "${input.oldName}" to "${input.newName}" in ${fileNameOf(input.filePath)} and in its RDLC layouts?`,
        run: renameReportColumnForAgent
    }),
    defineTool<ReportFileInput>('alnavigator_fix_report_fonts', {
        invocationMessage: input => `Setting ${ReportFontFixer.TARGET_FONT} in the layout of ${fileNameOf(input.filePath)}`,
        confirmation: input => `Replace all fonts except barcode fonts with ${ReportFontFixer.TARGET_FONT} in the layout of ${fileNameOf(input.filePath)}?`,
        run: fixReportFontsForAgent
    }),
    defineTool<CopyReportInput>('alnavigator_copy_report', {
        invocationMessage: input => `Copying the report ${input.report}`,
        confirmation: input => input.createExtension
            ? `Create the report extension "${input.newName}" for the report ${input.report} with copies of its layouts?`
            : `Copy the report ${input.report} and its layouts into the workspace as "${input.newName}"?`,
        run: copyReportForAgent
    })
]);

export function registerReportTools(): vscode.Disposable[] {
    return Array.from(REPORT_TOOLS.entries()).map(([name, tool]) => vscode.lm.registerTool(name, tool));
}
