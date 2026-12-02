import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { RdlcFileLocator } from '../al/report/rdlcFileLocator';
import { extractLayoutFiles } from '../al/report/reportLayoutFiles';
import * as FolderHelper from '../files/folderHelper';
import { openAppPackage } from '../files/appPackage';
import { getBaseReportName, isReportObject } from './reportAlText';
import { extractUsedFieldNames } from './reportDataset';
import { DatasetAnalysis, findDatasetFindings, findExpressionFindings, findFontFindings, LayoutUsage, positionAt, ReportFinding } from './reportFindings';
import { replaceDocumentContent } from './reportFontFixer';
import { getWordDatasetFields, readExcelLayout, readWordLayout } from './officeLayouts';
import { StringFunctions } from '../additional/stringFunctions';

export type AnalysisType = 'fonts' | 'expressions' | 'dataset';
export const ALL_ANALYSIS_TYPES: AnalysisType[] = ['fonts', 'expressions', 'dataset'];

export type ReportLayoutType = 'rdlc' | 'word' | 'excel' | 'other';
export const LAYOUT_FILE_HINT = 'a layout file (.rdlc, .rdl, .docx or .xlsx)';

export interface ReportLayout {
    /** Path as written in the AL file */
    path: string;
    /** Absolute path of the file. If the file does not exist, this is the expected location. */
    filePath: string;
    type: ReportLayoutType;
}

export interface AnalysisTarget {
    /** The RDLC layout whose fonts, expressions and fields are analyzed. Without it, only the dataset is compared with the other layouts. */
    rdlcPath?: string;
    /** Content of the RDLC layout, if it is not the one of the file (unsaved changes in an editor) */
    rdlContent?: string;
    /** The AL report. Without it, the dataset is not compared. */
    al?: { uri: vscode.Uri; content: string };
}

export interface ReportAnalysis {
    findings: ReportFinding[];
    dataset?: DatasetAnalysis;
    /** Why the dataset could not be compared */
    datasetError?: string;
    /** The further layouts of the report that were part of the dataset comparison */
    otherLayouts: LayoutUsage[];
    /** The files of these layouts: when one of them changes, the findings change as well */
    otherLayoutFiles: string[];
}

export interface ReportFiles {
    /** The layout to work with: the given layout file, the one selected with layoutPath, otherwise the first RDLC layout or, if the report has none, its first layout */
    layoutPath: string;
    layoutType: ReportLayoutType;
    /** The AL report or report extension of the layout, if it was found */
    alPath?: string;
    /** The further layouts of the report as written in AL */
    otherLayouts: string[];
}

export function isSamePath(path1: string, path2: string): boolean {
    return path.normalize(path1).toLowerCase() === path.normalize(path2).toLowerCase();
}

function findDirtyDocument(filePath: string): vscode.TextDocument | undefined {
    return vscode.workspace.textDocuments.find(document => document.isDirty && document.uri.scheme === 'file' && isSamePath(document.uri.fsPath, filePath));
}

/**
 * Reads a file from disk. Agents write their changes to disk without going through the editor, so the
 * file is the source of truth, unless the user has unsaved changes in an editor.
 */
export function readTextFile(filePath: string): string {
    const dirtyDocument = findDirtyDocument(filePath);
    return dirtyDocument ? dirtyDocument.getText() : fs.readFileSync(filePath, 'utf8');
}

export async function writeTextFile(filePath: string, content: string): Promise<void> {
    const dirtyDocument = findDirtyDocument(filePath);
    if (dirtyDocument) {
        await replaceDocumentContent(dirtyDocument, content);
    } else {
        fs.writeFileSync(filePath, content, 'utf8');
    }
}

/**
 * Returns the absolute path for a path that is absolute or relative to a workspace folder
 */
export function resolveWorkspacePath(filePath: string): string {
    if (path.isAbsolute(filePath)) {
        return path.normalize(filePath);
    }
    const candidates = (vscode.workspace.workspaceFolders || []).map(folder => path.join(folder.uri.fsPath, filePath));
    return candidates.find(candidate => fs.existsSync(candidate)) || candidates[0] || path.resolve(filePath);
}

export function getLayoutTypeOfFile(filePath: string): ReportLayoutType {
    switch (path.extname(filePath).toLowerCase()) {
        case '.rdl':
        case '.rdlc':
            return 'rdlc';
        case '.docx':
            return 'word';
        case '.xlsx':
            return 'excel';
        default:
            return 'other';
    }
}

/**
 * Returns all layouts of an AL report with their files: RDLC, Word and Excel layouts
 */
export function resolveReportLayouts(alContent: string, alPath: string): ReportLayout[] {
    const projectPath = RdlcFileLocator.findAppRoot(alPath) || FolderHelper.getActiveWorkspacePath();
    return extractLayoutFiles(alContent).map(layout => ({
        path: layout.path,
        filePath: RdlcFileLocator.resolveLayoutPath(layout.path, alPath, projectPath),
        type: getLayoutTypeOfFile(layout.fileName)
    }));
}

/**
 * Finds the layout to work with and its report, starting from an AL report or from a layout file.
 * The error messages are written for agents, they name what to pass instead.
 * @param layoutPath Selects one of several layouts of an AL report, by path or file name
 */
export async function findReportFiles(filePath: string, layoutPath?: string): Promise<ReportFiles> {
    if (!filePath) {
        throw new Error(`filePath is missing. Pass the absolute path of an AL report or of ${LAYOUT_FILE_HINT}.`);
    }
    const resolvedPath = resolveWorkspacePath(filePath);
    if (!fs.existsSync(resolvedPath)) {
        throw new Error(`File not found: ${filePath}. Pass the absolute path of an AL report or of ${LAYOUT_FILE_HINT}.`);
    }

    const fileType = getLayoutTypeOfFile(resolvedPath);
    if (fileType !== 'other') {
        const alPath = await findReportOfLayout(resolvedPath);
        return {
            layoutPath: resolvedPath,
            layoutType: fileType,
            alPath,
            otherLayouts: alPath ? listOtherLayouts(readTextFile(alPath), alPath, resolvedPath) : []
        };
    }
    if (!/\.al$/i.test(resolvedPath)) {
        throw new Error(`${filePath} is neither an AL file nor ${LAYOUT_FILE_HINT}.`);
    }

    const alContent = readTextFile(resolvedPath);
    if (!isReportObject(alContent)) {
        throw new Error(`${filePath} does not contain a report or a report extension.`);
    }
    const layouts = resolveReportLayouts(alContent, resolvedPath).filter(layout => layout.type !== 'other');
    if (layouts.length === 0) {
        throw new Error(`The report in ${filePath} has no layout: neither a layout property (RDLCLayout, WordLayout, ExcelLayout) nor a rendering layout with an .rdlc, .rdl, .docx or .xlsx file.`);
    }
    const existingLayouts = layouts.filter(layout => fs.existsSync(layout.filePath));
    if (existingLayouts.length === 0) {
        throw new Error(`Layout file(s) not found: ${layouts.map(layout => layout.filePath).join(', ')}`);
    }

    let selectedLayout = existingLayouts.find(layout => layout.type === 'rdlc') || existingLayouts[0];
    if (layoutPath) {
        const fileName = path.basename(layoutPath).toLowerCase();
        selectedLayout = existingLayouts.find(layout => isSamePath(layout.filePath, resolveWorkspacePath(layoutPath)))
            || existingLayouts.find(layout => path.basename(layout.filePath).toLowerCase() === fileName);
        if (!selectedLayout) {
            throw new Error(`The report has no layout "${layoutPath}". Its layouts: ${existingLayouts.map(layout => layout.filePath).join(', ')}`);
        }
    }
    return {
        layoutPath: selectedLayout.filePath,
        layoutType: selectedLayout.type,
        alPath: resolvedPath,
        otherLayouts: listOtherLayouts(alContent, resolvedPath, selectedLayout.filePath)
    };
}

/**
 * Returns the layouts of a report other than the given one, as written in AL
 */
export function listOtherLayouts(alContent: string, alPath: string, layoutPath: string): string[] {
    return resolveReportLayouts(alContent, alPath)
        .filter(layout => !isSamePath(layout.filePath, layoutPath))
        .map(layout => layout.path);
}

/**
 * Finds the AL report whose layout properties point to the given layout file
 */
export async function findReportOfLayout(layoutFilePath: string): Promise<string | undefined> {
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(layoutFilePath));
    if (!workspaceFolder) {
        return undefined;
    }

    const normalizedPath = path.normalize(layoutFilePath).toLowerCase();
    const baseName = path.basename(normalizedPath, path.extname(normalizedPath));
    const type = getLayoutTypeOfFile(normalizedPath);
    const alFiles = await vscode.workspace.findFiles(new vscode.RelativePattern(workspaceFolder, '**/*.al'), '**/node_modules/**');
    let reportWithSameLayoutName: string | undefined;

    for (const file of alFiles) {
        try {
            const content = fs.readFileSync(file.fsPath, 'utf8');
            if (!content.toLowerCase().includes(baseName) || !isReportObject(content)) {
                continue;
            }
            const layoutPaths = resolveReportLayouts(content, file.fsPath).filter(layout => layout.type === type).map(layout => layout.filePath.toLowerCase());
            if (layoutPaths.includes(normalizedPath)) {
                return file.fsPath;
            }
            if (!reportWithSameLayoutName && layoutPaths.some(layoutPath => path.basename(layoutPath, path.extname(layoutPath)) === baseName)) {
                reportWithSameLayoutName = file.fsPath;
            }
        } catch (error) {
            // Files that cannot be read are skipped
        }
    }
    // Without an exact match of the path, a report that names a layout file like this one is the best guess
    return reportWithSameLayoutName;
}

/**
 * Reads the base report of a report extension: from the workspace, via "Go to Definition" from the symbols,
 * otherwise from the app packages of the package cache
 */
export async function readBaseReport(extensionUri: vscode.Uri, extensionContent: string, baseReportName: string): Promise<string | undefined> {
    try {
        const workspaceFile = await findReportInWorkspace(baseReportName);
        if (workspaceFile) {
            return readTextFile(workspaceFile.fsPath);
        }
        const definition = await findBaseReportUsingDefinition(extensionUri, extensionContent, baseReportName);
        if (definition) {
            return (await vscode.workspace.openTextDocument(definition)).getText();
        }
    } catch (error) {
        // The app packages are tried next
    }

    try {
        return readReportFromPackages(baseReportName, extensionUri.fsPath);
    } catch (error) {
        return undefined;
    }
}

function getReportDeclaration(reportName: string): RegExp {
    return new RegExp(`^\\s*report\\s+\\d+\\s+"?${StringFunctions.escapeRegExp(reportName)}"?\\s*$`, 'mi');
}

async function findReportInWorkspace(reportName: string): Promise<vscode.Uri | undefined> {
    const declaration = getReportDeclaration(reportName);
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

async function findBaseReportUsingDefinition(extensionUri: vscode.Uri, extensionContent: string, baseReportName: string): Promise<vscode.Uri | undefined> {
    const match = new RegExp(`extends\\s+"?${StringFunctions.escapeRegExp(baseReportName)}`, 'i').exec(extensionContent);
    if (!match) {
        return undefined;
    }

    // A position inside the base report name
    const { line, column } = positionAt(extensionContent, match.index + match[0].length - 1);
    const definitions = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', extensionUri, new vscode.Position(line, column));
    return definitions && definitions.length > 0 ? definitions[0].uri : undefined;
}

// Searching the app packages takes seconds, and an analyzed report is analyzed again whenever its files change
const packagedReports = new Map<string, string | undefined>();

/**
 * Reads the source of a report from the app packages of the package cache. This does not need the
 * AL language server, which may not be running or may not have loaded the symbols when an agent calls a tool.
 * Only apps that include their source code can be read.
 */
function readReportFromPackages(reportName: string, alFilePath: string): string | undefined {
    const projectFolder = RdlcFileLocator.findAppRoot(alFilePath) || FolderHelper.getActiveWorkspacePath();
    const packagesFolder = projectFolder ? FolderHelper.getAlPackagesFolder(projectFolder) : undefined;
    if (!packagesFolder) {
        return undefined;
    }

    const appFiles = fs.readdirSync(packagesFolder).filter(file => file.endsWith('.app')).map(file => path.join(packagesFolder, file));
    const key = [reportName.toLowerCase(), ...appFiles.map(appFile => `${appFile}:${fs.statSync(appFile).mtimeMs}`)].join('|');
    if (!packagedReports.has(key)) {
        packagedReports.set(key, findReportInPackages(reportName, appFiles));
    }
    return packagedReports.get(key);
}

function findReportInPackages(reportName: string, appFiles: string[]): string | undefined {
    const declaration = getReportDeclaration(reportName);
    for (const appFile of appFiles) {
        try {
            for (const entry of openAppPackage(appFile).getEntries()) {
                if (!entry.entryName.endsWith('.al')) {
                    continue;
                }
                const content = entry.getData().toString('utf8');
                if (declaration.test(content)) {
                    return content;
                }
            }
        } catch (error) {
            // Packages that cannot be read are skipped
        }
    }
    return undefined;
}

/**
 * Reads what a layout needs from the dataset. A layout that cannot be read has no fields.
 */
function readLayoutUsage(layout: ReportLayout): LayoutUsage {
    const unread: LayoutUsage = { path: layout.path, kind: layout.type === 'word' ? 'Word' : layout.type === 'excel' ? 'Excel' : layout.type === 'rdlc' ? 'RDLC' : 'other' };
    try {
        if (layout.type === 'rdlc') {
            const rdlContent = readTextFile(layout.filePath);
            const fields = extractUsedFieldNames(rdlContent).map(name => ({
                name,
                uses: rdlContent.match(new RegExp(`Fields!${StringFunctions.escapeRegExp(name)}(?![A-Za-z0-9_])`, 'gi')).length
            }));
            return { ...unread, fields };
        }
        if (layout.type === 'word') {
            return { ...unread, fields: getWordDatasetFields(readWordLayout(fs.readFileSync(layout.filePath))) };
        }
        if (layout.type === 'excel') {
            const dataColumns = readExcelLayout(fs.readFileSync(layout.filePath)).dataColumns;
            return dataColumns ? { ...unread, fields: dataColumns.map(name => ({ name, uses: 1 })), showsAllColumns: true } : unread;
        }
    } catch (error) {
        // Missing, locked or damaged file
    }
    return unread;
}

/**
 * Runs the selected analyses for a report. Fonts and expressions need an RDLC layout, the dataset needs the AL report.
 * The dataset is compared with all layouts of the report: RDLC, Word and Excel.
 */
export async function analyzeReport(target: AnalysisTarget, types: AnalysisType[]): Promise<ReportAnalysis> {
    const analysis: ReportAnalysis = { findings: [], otherLayouts: [], otherLayoutFiles: [] };
    const al = target.al;
    const rdlContent = target.rdlcPath === undefined ? undefined : target.rdlContent ?? readTextFile(target.rdlcPath);

    if (rdlContent !== undefined && types.includes('fonts')) {
        analysis.findings.push(...findFontFindings(rdlContent));
    }
    if (rdlContent !== undefined && types.includes('expressions')) {
        analysis.findings.push(...findExpressionFindings(rdlContent));
    }
    if (types.includes('dataset') && al) {
        const otherLayouts = resolveReportLayouts(al.content, al.uri.fsPath).filter(layout => !target.rdlcPath || !isSamePath(layout.filePath, target.rdlcPath));
        analysis.otherLayouts = otherLayouts.map(readLayoutUsage);
        analysis.otherLayoutFiles = otherLayouts.map(layout => layout.filePath);

        // The layouts of a report extension can also use the columns of the base report
        const baseReportName = getBaseReportName(al.content);
        const baseReportContent = baseReportName ? await readBaseReport(al.uri, al.content, baseReportName) : undefined;
        if (baseReportName && !baseReportContent) {
            analysis.datasetError = `Cannot analyze report extension: Base report "${baseReportName}" not found. The dataset analysis requires access to the base report to provide accurate results.`;
        } else {
            analysis.dataset = findDatasetFindings(rdlContent, al.content, baseReportContent, analysis.otherLayouts);
            analysis.findings.push(...analysis.dataset.findings);
        }
    }
    return analysis;
}
