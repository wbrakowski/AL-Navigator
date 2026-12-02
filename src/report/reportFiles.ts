import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { RdlcFileLocator } from '../al/report/rdlcFileLocator';
import { extractLayoutFiles } from '../al/report/reportLayoutFiles';
import * as FolderHelper from '../files/folderHelper';
import { openAppPackage } from '../files/appPackage';
import { getBaseReportName, isReportObject } from './reportAlText';
import { DatasetAnalysis, findDatasetFindings, findExpressionFindings, findFontFindings, positionAt, ReportFinding } from './reportFindings';
import { replaceDocumentContent } from './reportFontFixer';
import { StringFunctions } from '../additional/stringFunctions';

export type AnalysisType = 'fonts' | 'expressions' | 'dataset';
export const ALL_ANALYSIS_TYPES: AnalysisType[] = ['fonts', 'expressions', 'dataset'];

export interface ReportAnalysis {
    findings: ReportFinding[];
    dataset?: DatasetAnalysis;
    /** Why the dataset could not be compared */
    datasetError?: string;
}

export interface ReportFiles {
    layoutPath: string;
    /** The AL report or report extension of the layout, if it was found */
    alPath?: string;
    /** The further layouts of the report as written in AL: other RDLC layouts, Word and Excel layouts */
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

/**
 * Finds the layout to work with and its report, starting from an AL report or from an RDL/RDLC layout.
 * The error messages are written for agents, they name what to pass instead.
 * @param layoutPath Selects one of several RDLC layouts of an AL report, by path or file name
 */
export async function findReportFiles(filePath: string, layoutPath?: string): Promise<ReportFiles> {
    if (!filePath) {
        throw new Error('filePath is missing. Pass the absolute path of an AL report or of an RDL/RDLC layout.');
    }
    const resolvedPath = resolveWorkspacePath(filePath);
    if (!fs.existsSync(resolvedPath)) {
        throw new Error(`File not found: ${filePath}. Pass the absolute path of an AL report or of an RDL/RDLC layout.`);
    }

    if (/\.rdlc?$/i.test(resolvedPath)) {
        const alPath = await findReportOfLayout(resolvedPath);
        return { layoutPath: resolvedPath, alPath, otherLayouts: alPath ? listOtherLayouts(readTextFile(alPath), alPath, resolvedPath) : [] };
    }
    if (!/\.al$/i.test(resolvedPath)) {
        throw new Error(`${filePath} is neither an AL file nor an RDL/RDLC layout.`);
    }

    const alContent = readTextFile(resolvedPath);
    if (!isReportObject(alContent)) {
        throw new Error(`${filePath} does not contain a report or a report extension.`);
    }
    const layoutPaths = RdlcFileLocator.parseALFileForRDLCLayouts(alContent, resolvedPath);
    if (layoutPaths.length === 0) {
        throw new Error(`The report in ${filePath} has no RDLC layout: neither an RDLCLayout property nor a rendering layout with an .rdl or .rdlc file.`);
    }
    const existingLayouts = layoutPaths.filter(candidate => fs.existsSync(candidate));
    if (existingLayouts.length === 0) {
        throw new Error(`Layout file(s) not found: ${layoutPaths.join(', ')}`);
    }

    let selectedLayout = existingLayouts[0];
    if (layoutPath) {
        const fileName = path.basename(layoutPath).toLowerCase();
        selectedLayout = existingLayouts.find(candidate => isSamePath(candidate, resolveWorkspacePath(layoutPath)))
            || existingLayouts.find(candidate => path.basename(candidate).toLowerCase() === fileName);
        if (!selectedLayout) {
            throw new Error(`The report has no RDLC layout "${layoutPath}". Its RDLC layouts: ${existingLayouts.join(', ')}`);
        }
    }
    return { layoutPath: selectedLayout, alPath: resolvedPath, otherLayouts: listOtherLayouts(alContent, resolvedPath, selectedLayout) };
}

/**
 * Returns the layouts of a report other than the given one, as written in AL: further RDLC layouts, Word and Excel layouts
 */
export function listOtherLayouts(alContent: string, alPath: string, layoutPath: string): string[] {
    // Both lists contain the RDLC layouts in the order of the AL file
    const rdlcPaths = RdlcFileLocator.parseALFileForRDLCLayouts(alContent, alPath);
    let rdlcIndex = 0;
    return extractLayoutFiles(alContent)
        .filter(layout => layout.type !== 'rdlc' || !isSamePath(rdlcPaths[rdlcIndex++], layoutPath))
        .map(layout => layout.path);
}

/**
 * Finds the AL report whose layout properties point to the given RDL/RDLC file
 */
export async function findReportOfLayout(rdlPath: string): Promise<string | undefined> {
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(rdlPath));
    if (!workspaceFolder) {
        return undefined;
    }

    const normalizedRdlPath = path.normalize(rdlPath).toLowerCase();
    const rdlBaseName = path.basename(normalizedRdlPath, path.extname(normalizedRdlPath));
    const alFiles = await vscode.workspace.findFiles(new vscode.RelativePattern(workspaceFolder, '**/*.al'), '**/node_modules/**');
    let reportWithSameLayoutName: string | undefined;

    for (const file of alFiles) {
        try {
            const content = fs.readFileSync(file.fsPath, 'utf8');
            if (!content.toLowerCase().includes(rdlBaseName) || !isReportObject(content)) {
                continue;
            }
            const layoutPaths = RdlcFileLocator.parseALFileForRDLCLayouts(content, file.fsPath).map(layoutPath => layoutPath.toLowerCase());
            if (layoutPaths.includes(normalizedRdlPath)) {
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
 * Runs the selected analyses for a layout. The dataset is only compared when the AL report is given.
 */
export async function analyzeReport(rdlContent: string, al: { uri: vscode.Uri; content: string } | undefined, types: AnalysisType[]): Promise<ReportAnalysis> {
    const analysis: ReportAnalysis = { findings: [] };
    if (types.includes('fonts')) {
        analysis.findings.push(...findFontFindings(rdlContent));
    }
    if (types.includes('expressions')) {
        analysis.findings.push(...findExpressionFindings(rdlContent));
    }
    if (types.includes('dataset') && al) {
        // The layout of a report extension can also use the columns of the base report
        const baseReportName = getBaseReportName(al.content);
        const baseReportContent = baseReportName ? await readBaseReport(al.uri, al.content, baseReportName) : undefined;
        if (baseReportName && !baseReportContent) {
            analysis.datasetError = `Cannot analyze report extension: Base report "${baseReportName}" not found. The dataset analysis requires access to the base report to provide accurate results.`;
        } else {
            analysis.dataset = findDatasetFindings(rdlContent, al.content, baseReportContent);
            analysis.findings.push(...analysis.dataset.findings);
        }
    }
    return analysis;
}
