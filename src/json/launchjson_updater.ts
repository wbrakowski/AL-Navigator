import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { RecentlyUsedObjectsManager } from './recentlyUsedObjects';
import { log } from '../additional/console';
import { getAlPackagesFolder } from '../files/folderHelper';
import { openAppPackage } from '../files/appPackage';
import { parseLaunchJson, setStartupObject } from './launchJsonEditor';
import { ScannedObject, scanPagesAndReports, selectLatestAppFiles } from './alObjectScanner';
import {
    extractCaptionCommentTranslations,
    findObjectTranslation,
    getCommentLanguagePrefix,
    parseXlfForObjectTranslations
} from './objectTranslations';

const WORKSPACE_APP_NAME = '*workspace*';
const LEGACY_CACHE_STATE_KEY = 'alNavigator.objectCache.';
const CACHE_STATE_KEY = 'alNavigator.objectCache.v2';
const CURRENT_STARTUP_OBJECT_KEY = 'currentStartupObject';

interface SelectedObject {
    label: string;
    id: number;
    type: string;
}

interface ObjectCache {
    objects: ScannedObject[];
    translations: Map<string, string>;
    cacheKey: string; // Hash of the .app files
    timestamp: number;
    appFiles: string[];
    alFilesHash?: string; // Hash of the workspace .al files
    selectedLanguage?: string;
}

// Maps cannot be stored in the workspace state, so the translations are stored as entries
interface SerializableObjectCache extends Omit<ObjectCache, 'translations'> {
    translations: [string, string][];
}

interface PopularObject {
    id: number;
    name: string;
    type: 'Page' | 'Report';
    category: string;
}

const POPULAR_OBJECTS: PopularObject[] = [
    { id: 9305, name: 'Sales Order List', type: 'Page', category: 'Sales' },
    { id: 42, name: 'Sales Order', type: 'Page', category: 'Sales' },
    { id: 9300, name: 'Sales Quotes', type: 'Page', category: 'Sales' },
    { id: 41, name: 'Sales Quote', type: 'Page', category: 'Sales' },
    { id: 9301, name: 'Sales Invoice List', type: 'Page', category: 'Sales' },
    { id: 43, name: 'Sales Invoice', type: 'Page', category: 'Sales' },
    { id: 9302, name: 'Sales Credit Memos', type: 'Page', category: 'Sales' },
    { id: 44, name: 'Sales Credit Memo', type: 'Page', category: 'Sales' },
    { id: 22, name: 'Customer List', type: 'Page', category: 'Sales' },
    { id: 21, name: 'Customer Card', type: 'Page', category: 'Sales' },

    { id: 9307, name: 'Purchase Order List', type: 'Page', category: 'Purchase' },
    { id: 50, name: 'Purchase Order', type: 'Page', category: 'Purchase' },
    { id: 9306, name: 'Purchase Quotes', type: 'Page', category: 'Purchase' },
    { id: 49, name: 'Purchase Quote', type: 'Page', category: 'Purchase' },
    { id: 9308, name: 'Purchase Invoices', type: 'Page', category: 'Purchase' },
    { id: 51, name: 'Purchase Invoice', type: 'Page', category: 'Purchase' },
    { id: 9309, name: 'Purchase Credit Memos', type: 'Page', category: 'Purchase' },
    { id: 52, name: 'Purchase Credit Memo', type: 'Page', category: 'Purchase' },
    { id: 27, name: 'Vendor List', type: 'Page', category: 'Purchase' },
    { id: 26, name: 'Vendor Card', type: 'Page', category: 'Purchase' },

    { id: 31, name: 'Item List', type: 'Page', category: 'Inventory' },
    { id: 30, name: 'Item Card', type: 'Page', category: 'Inventory' },

    { id: 20, name: 'General Ledger Entries', type: 'Page', category: 'Finance' },
    { id: 39, name: 'General Journal', type: 'Page', category: 'Finance' },
    { id: 16, name: 'Chart of Accounts', type: 'Page', category: 'Finance' },
    { id: 17, name: 'G/L Account Card', type: 'Page', category: 'Finance' },

    { id: 1, name: 'Company Information', type: 'Page', category: 'Setup' },
    { id: 119, name: 'User Setup', type: 'Page', category: 'Setup' },
    { id: 672, name: 'Job Queue Entries', type: 'Page', category: 'Setup' },
    { id: 9800, name: 'Users', type: 'Page', category: 'Setup' }
];

let objectCache: ObjectCache | undefined;
let detectedLanguage: { key: string; language: string | undefined } | undefined;
let recentlyUsedManager: RecentlyUsedObjectsManager | undefined;
let extensionContext: vscode.ExtensionContext | undefined;

export function initializeRecentlyUsedManager(context: vscode.ExtensionContext) {
    extensionContext = context;
    recentlyUsedManager = new RecentlyUsedObjectsManager(context);

    // Caches of earlier versions were built with a different object scan and are no longer read
    for (const key of context.workspaceState.keys()) {
        if (key.startsWith(LEGACY_CACHE_STATE_KEY) && !key.startsWith(CACHE_STATE_KEY)) {
            context.workspaceState.update(key, undefined);
        }
    }
}

/** The name of the startup object that was selected last, for the status bar */
export function getCurrentStartupObjectName(): { id: number; type: string; name: string } | undefined {
    return extensionContext ? extensionContext.globalState.get(CURRENT_STARTUP_OBJECT_KEY) : undefined;
}

// ============================================================================
// Startup object selection
// ============================================================================

export async function selectStartupObjectId() {
    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (!workspaceFolders) {
        vscode.window.showErrorMessage('No workspace folder found.');
        return;
    }
    const workspaceFolder = workspaceFolders[0].uri.fsPath;

    const currentObject = getCurrentPageOrReport();
    let currentObjectDisplayName: string | undefined;
    if (currentObject) {
        const translation = await findCurrentObjectTranslation(workspaceFolder, currentObject);
        currentObjectDisplayName = translation ? `${currentObject.name} / ${translation}` : currentObject.name;
    }

    const options: Array<vscode.QuickPickItem & { action: 'current' | 'recent' | 'popular' | 'all' }> = [];
    if (currentObject) {
        options.push({
            label: `$(file) Current Object`,
            description: `${currentObject.type} ${currentObject.id}: ${currentObjectDisplayName}`,
            detail: 'Use the currently open Page or Report as startup object',
            action: 'current'
        });
    }
    const recentCount = recentlyUsedManager ? recentlyUsedManager.getRecentlyUsedObjects().length : 0;
    if (recentCount > 0) {
        options.push({
            label: `$(history) Recently Used Objects`,
            description: `${recentCount} recent object${recentCount > 1 ? 's' : ''}`,
            detail: 'Quick access to your recently used startup objects',
            action: 'recent'
        });
    }
    options.push(
        {
            label: '$(star-full) Popular Objects',
            description: 'Select from commonly used Business Central pages',
            detail: 'Quickly access frequently used pages like Sales Order List, Customer List, etc.',
            action: 'popular'
        },
        {
            label: '$(list-unordered) All Objects',
            description: 'Browse all pages and reports in your workspace',
            detail: 'Search through all available AL objects from workspace and .app files',
            action: 'all'
        }
    );

    const choice = await vscode.window.showQuickPick(options, {
        placeHolder: 'How would you like to select the startup object?'
    });
    if (!choice) {
        return;
    }

    let selectedObject: SelectedObject | undefined;
    switch (choice.action) {
        case 'current':
            selectedObject = {
                label: `${currentObject.type} | ID: ${currentObject.id} | ${currentObjectDisplayName}`,
                id: currentObject.id,
                type: currentObject.type
            };
            break;
        case 'recent':
            selectedObject = await showRecentlyUsedObjects();
            break;
        case 'popular':
            selectedObject = await showPopularObjects(currentObject);
            break;
        default:
            selectedObject = await showAllObjects(workspaceFolder, currentObject);
    }

    if (!selectedObject) {
        vscode.window.showInformationMessage('No object selected.');
        return;
    }

    const config = vscode.workspace.getConfiguration('alNavigator');
    const launchJsonFiles = await findLaunchJsonFiles();
    const selectedLaunchJsons = config.get<boolean>('updateAllLaunchJsons', false)
        ? launchJsonFiles
        : await selectLaunchJsonFiles(launchJsonFiles);
    if (!selectedLaunchJsons || selectedLaunchJsons.length === 0) {
        if (selectedLaunchJsons) {
            vscode.window.showErrorMessage('No launch.json file found in the workspace.');
        }
        return;
    }

    let configurationsToUpdate: Map<string, number[]> | undefined;
    if (!config.get<boolean>('updateAllLaunchConfigurations', false)) {
        configurationsToUpdate = await selectLaunchConfigurations(selectedLaunchJsons);
        if (!configurationsToUpdate) {
            return;
        }
    }

    await updateLaunchJsonFiles(selectedLaunchJsons, selectedObject, configurationsToUpdate);
}

// The page or report in the active editor, including unsaved changes
function getCurrentPageOrReport(): ScannedObject | undefined {
    const activeEditor = vscode.window.activeTextEditor;
    if (!activeEditor || activeEditor.document.languageId !== 'al') {
        return undefined;
    }
    return scanPagesAndReports(activeEditor.document.getText(), WORKSPACE_APP_NAME)[0];
}

async function findCurrentObjectTranslation(workspaceFolder: string, currentObject: ScannedObject): Promise<string | undefined> {
    // Building the cache here means the translations are read only once, also when "All Objects" is chosen afterwards
    const language = await detectMostCommonLanguage(workspaceFolder);
    if (!(await ensureCacheIsCurrent(workspaceFolder, language))) {
        await reloadCache(workspaceFolder, language);
    }
    if (!objectCache) {
        return undefined;
    }

    const translations = objectCache.translations;
    return (currentObject.caption && translations.get(`${currentObject.type}-${currentObject.caption}`))
        || translations.get(`${currentObject.type}-${currentObject.name}`);
}

async function showRecentlyUsedObjects(): Promise<SelectedObject | undefined> {
    const recentObjects = recentlyUsedManager ? recentlyUsedManager.getRecentlyUsedObjects() : [];
    if (recentObjects.length === 0) {
        vscode.window.showInformationMessage('No recently used objects found.');
        return undefined;
    }

    const items = recentObjects.map(obj => ({
        label: `${obj.type} | ID: ${obj.id} | ${obj.name}`,
        description: recentlyUsedManager.getTimeAgo(obj.lastUsed),
        id: obj.id,
        type: obj.type
    }));

    return vscode.window.showQuickPick(items, {
        placeHolder: 'Select a recently used object to set as startup object'
    });
}

async function showPopularObjects(currentObject?: ScannedObject): Promise<SelectedObject | undefined> {
    const items = POPULAR_OBJECTS.map(obj => ({
        label: `${obj.type} | ID: ${obj.id} | ${obj.name}`,
        description: obj.category,
        detail: currentObject && currentObject.id === obj.id && currentObject.type === obj.type ? 'Current object' : undefined,
        id: obj.id,
        type: obj.type
    }));

    return vscode.window.showQuickPick(items, {
        placeHolder: currentObject
            ? `Select a popular object (Current: ${currentObject.type} ${currentObject.id})`
            : 'Select a popular Business Central object to set as startup object'
    });
}

async function showAllObjects(workspaceFolder: string, currentObject?: ScannedObject): Promise<SelectedObject | undefined> {
    const language = await detectMostCommonLanguage(workspaceFolder);

    if (!(await ensureCacheIsCurrent(workspaceFolder, language))) {
        await reloadCache(workspaceFolder, language);
    }
    if (!objectCache || objectCache.objects.length === 0) {
        vscode.window.showErrorMessage('No AL objects found in the workspace or .app files.');
        return undefined;
    }

    const isCurrent = (obj: ScannedObject) => !!currentObject && obj.id === currentObject.id && obj.type === currentObject.type;
    const sortedObjects = [...objectCache.objects].sort((a, b) => {
        if (isCurrent(a) !== isCurrent(b)) {
            return isCurrent(a) ? -1 : 1;
        }
        if (a.type !== b.type) {
            return a.type === 'Page' ? -1 : 1;
        }
        return a.id - b.id;
    });

    let untranslatedCount = 0;
    const items = sortedObjects.map(obj => {
        const translation = findObjectTranslation(obj, objectCache.translations, language);
        if (!translation) {
            untranslatedCount++;
        }
        return {
            label: `${obj.type} | ID: ${obj.id} | ${translation ? `${obj.name} / ${translation}` : obj.name}`,
            detail: `App: ${obj.appName || 'Unknown'}`,
            id: obj.id,
            type: obj.type
        };
    });
    log(`Object list: ${items.length} objects, ${untranslatedCount} without translation (language: ${language || 'none'})`);

    return vscode.window.showQuickPick(items, {
        placeHolder: currentObject
            ? `Select an object (Current: ${currentObject.type} ${currentObject.id})`
            : 'Select an object to set as the startup object'
    });
}

// ============================================================================
// launch.json selection and update
// ============================================================================

/** The launch.json files of the workspace, sorted by path because the file search returns them in no fixed order */
export async function findLaunchJsonFiles(): Promise<vscode.Uri[]> {
    const files = await vscode.workspace.findFiles('**/.vscode/launch.json', '**/node_modules/**');
    return files.sort((a, b) => a.fsPath.localeCompare(b.fsPath));
}

// The name of the folder that contains the .vscode folder of a launch.json
function getProjectFolderName(launchJsonPath: string): string {
    return path.basename(path.dirname(path.dirname(launchJsonPath)));
}

async function selectLaunchJsonFiles(launchJsonFiles: vscode.Uri[]): Promise<vscode.Uri[] | undefined> {
    if (launchJsonFiles.length <= 1) {
        return launchJsonFiles;
    }

    const options = [
        {
            label: '$(check-all) Update All launch.json Files',
            description: `Update all ${launchJsonFiles.length} launch.json files`,
            detail: 'This will update the startupObjectId in all found launch.json files',
            uris: launchJsonFiles
        },
        ...launchJsonFiles.map(file => ({
            label: `$(file) ${getProjectFolderName(file.fsPath)}`,
            description: path.dirname(path.dirname(file.fsPath)),
            detail: file.fsPath,
            uris: [file]
        }))
    ];

    const selected = await vscode.window.showQuickPick(options, {
        placeHolder: 'Multiple launch.json files found. Please select which one(s) to update:'
    });
    return selected ? selected.uris : undefined;
}

// Lets the user pick configurations from all selected launch.json files in one dialog
async function selectLaunchConfigurations(launchJsonFiles: vscode.Uri[]): Promise<Map<string, number[]> | undefined> {
    const options: Array<vscode.QuickPickItem & { launchJsonPath: string; configIndex: number }> = [];

    for (const launchJsonUri of launchJsonFiles) {
        const launchJsonPath = launchJsonUri.fsPath;
        let configurations: any[];
        try {
            configurations = parseLaunchJson(fs.readFileSync(launchJsonPath, 'utf-8')).configurations || [];
        } catch (error) {
            vscode.window.showErrorMessage(`Error reading ${launchJsonPath}: ${error.message}`);
            return undefined;
        }

        const folderName = getProjectFolderName(launchJsonPath);
        configurations.forEach((config, index) => {
            const label = config.name || `Configuration ${index + 1}`;
            options.push({
                label: configurations.length > 1 ? `  ${label}` : label,
                description: configurations.length > 1
                    ? `${config.server || 'Local'} - ${config.serverInstance || 'N/A'}`
                    : `${folderName} - ${config.server || 'Local'}`,
                detail: `${folderName}/launch.json - Type: ${config.type || 'al'}, Auth: ${config.authentication || 'Windows'}`,
                launchJsonPath,
                configIndex: index,
                picked: true
            });
        });
    }

    if (options.length === 0) {
        vscode.window.showWarningMessage('No launch configurations found in the selected launch.json files.');
        return undefined;
    }

    const selectedItems = await vscode.window.showQuickPick(options, {
        placeHolder: `Select which launch configurations to update (${options.length} configuration${options.length > 1 ? 's' : ''} found)`,
        canPickMany: true,
        ignoreFocusOut: true
    });
    if (!selectedItems || selectedItems.length === 0) {
        vscode.window.showInformationMessage('No configurations selected for update.');
        return undefined;
    }

    const result = new Map<string, number[]>();
    for (const item of selectedItems) {
        result.set(item.launchJsonPath, [...(result.get(item.launchJsonPath) || []), item.configIndex]);
    }
    return result;
}

async function updateLaunchJsonFiles(
    launchJsonFiles: vscode.Uri[],
    selectedObject: SelectedObject,
    configurationsToUpdate?: Map<string, number[]>
): Promise<void> {
    let updatedFiles = 0;
    let updatedConfigs = 0;

    for (const launchJsonUri of launchJsonFiles) {
        const launchJsonPath = launchJsonUri.fsPath;
        try {
            const content = fs.readFileSync(launchJsonPath, 'utf-8');
            const configurations = parseLaunchJson(content).configurations || [];
            if (configurations.length === 0) {
                vscode.window.showWarningMessage(`No configurations found in ${launchJsonPath}`);
                continue;
            }

            // Without a selection dialog all configurations are updated, otherwise only the selected ones
            const indices = configurationsToUpdate
                ? configurationsToUpdate.get(launchJsonPath) || []
                : configurations.map((_, index) => index);
            if (indices.length === 0) {
                continue;
            }

            fs.writeFileSync(launchJsonPath, setStartupObject(content, indices, selectedObject.id, selectedObject.type), 'utf-8');
            log(`Updated ${indices.length} configuration(s) in ${launchJsonPath}: ${selectedObject.type} ${selectedObject.id}`);
            updatedFiles++;
            updatedConfigs += indices.length;
        } catch (error) {
            log(`ERROR updating ${launchJsonPath}: ${error.stack || error.message}`);
            vscode.window.showErrorMessage(`Error updating ${launchJsonPath}: ${error.message}`);
        }
    }

    if (updatedFiles === 0) {
        vscode.window.showErrorMessage('Failed to update any launch.json files.');
        return;
    }

    vscode.window.showInformationMessage(
        `Updated startupObjectId to ${selectedObject.label} in ${updatedConfigs} configuration${updatedConfigs === 1 ? '' : 's'} across ${updatedFiles} launch.json file${updatedFiles === 1 ? '' : 's'}.`
    );

    // The label has the format "<Type> | ID: <id> | <name>"
    const name = selectedObject.label.split('|').slice(2).join('|').trim();
    if (extensionContext) {
        await extensionContext.globalState.update(CURRENT_STARTUP_OBJECT_KEY, { id: selectedObject.id, type: selectedObject.type, name });
    }
    if (recentlyUsedManager) {
        await recentlyUsedManager.addRecentlyUsedObject(selectedObject.id, name, selectedObject.type);
    }
}

// ============================================================================
// Object cache
// ============================================================================

function getCacheStorageKey(workspaceFolder: string): string {
    return `${CACHE_STATE_KEY}.${Buffer.from(workspaceFolder).toString('base64')}`;
}

function listAppFiles(workspaceFolder: string): { folder: string; files: string[] } | undefined {
    const folder = getAlPackagesFolder(workspaceFolder);
    if (!folder) {
        return undefined;
    }
    try {
        return { folder, files: fs.readdirSync(folder).filter(file => file.endsWith('.app')).sort() };
    } catch (error) {
        log(`Error reading .alpackages folder ${folder}: ${error.message}`);
        return undefined;
    }
}

// Changes when .app files are added, removed or replaced
function generateCacheKey(workspaceFolder: string): string {
    const hash = crypto.createHash('md5');
    const packages = listAppFiles(workspaceFolder);
    if (packages) {
        for (const file of packages.files) {
            try {
                const stats = fs.statSync(path.join(packages.folder, file));
                hash.update(`${file}-${stats.size}-${stats.mtimeMs}`);
            } catch (error) {
                // The file was removed in the meantime
            }
        }
    }
    return hash.digest('hex');
}

async function findWorkspaceAlFiles(workspaceFolder: string): Promise<string[]> {
    const files = await vscode.workspace.findFiles(new vscode.RelativePattern(workspaceFolder, '**/*.al'), '**/node_modules/**');
    return files.map(file => file.fsPath).sort();
}

// Changes when workspace .al files are added, removed or modified
async function generateAlFilesHash(workspaceFolder: string): Promise<string> {
    const hash = crypto.createHash('md5');
    const alFiles = await findWorkspaceAlFiles(workspaceFolder);
    for (const filePath of alFiles) {
        try {
            hash.update(`${path.relative(workspaceFolder, filePath)}-${fs.statSync(filePath).mtimeMs}`);
        } catch (error) {
            // The file was removed in the meantime
        }
    }
    hash.update(`alfiles-${alFiles.length}`);
    return hash.digest('hex');
}

function loadCacheFromStorage(workspaceFolder: string): void {
    if (!extensionContext) {
        return;
    }
    const stored = extensionContext.workspaceState.get<SerializableObjectCache>(getCacheStorageKey(workspaceFolder));
    if (stored && Array.isArray(stored.objects) && Array.isArray(stored.translations)) {
        objectCache = { ...stored, translations: new Map(stored.translations) };
        log(`Loaded object cache from storage: ${objectCache.objects.length} objects, ${objectCache.translations.size} translations`);
    }
}

async function saveCacheToStorage(workspaceFolder: string): Promise<void> {
    if (!extensionContext || !objectCache) {
        return;
    }
    const serializable: SerializableObjectCache = { ...objectCache, translations: Array.from(objectCache.translations.entries()) };
    await extensionContext.workspaceState.update(getCacheStorageKey(workspaceFolder), serializable);
}

/**
 * Makes sure the cache matches the workspace. Changed workspace .al files are rescanned in place.
 * Returns false when the cache has to be rebuilt (no cache, changed .app files or another language).
 */
async function ensureCacheIsCurrent(workspaceFolder: string, language?: string): Promise<boolean> {
    if (!objectCache) {
        loadCacheFromStorage(workspaceFolder);
    }
    if (!objectCache
        || objectCache.cacheKey !== generateCacheKey(workspaceFolder)
        || objectCache.selectedLanguage !== language
        || (language && objectCache.translations.size === 0)) {
        return false;
    }

    const alFilesHash = await generateAlFilesHash(workspaceFolder);
    if (alFilesHash !== objectCache.alFilesHash) {
        const workspace = await scanWorkspaceAlFiles(workspaceFolder, language);
        objectCache = {
            ...objectCache,
            objects: [...workspace.objects, ...objectCache.objects.filter(obj => obj.appName !== WORKSPACE_APP_NAME)],
            translations: new Map([...objectCache.translations, ...workspace.commentTranslations]),
            timestamp: Date.now(),
            alFilesHash
        };
        await saveCacheToStorage(workspaceFolder);
        log(`Object cache: rescanned workspace .al files (${workspace.objects.length} pages and reports)`);
    }
    return true;
}

async function reloadCache(workspaceFolder: string, language?: string): Promise<void> {
    const startTime = Date.now();
    await vscode.window.withProgress(
        {
            location: vscode.ProgressLocation.Notification,
            title: language ? `Loading AL Objects (${language})...` : 'Loading AL Objects...',
            cancellable: false
        },
        async (progress) => {
            try {
                progress.report({ message: 'Extracting objects from .app files...' });
                const appObjects = extractObjectsFromAppFiles(workspaceFolder);

                progress.report({ message: 'Extracting objects from .al files...' });
                const workspace = await scanWorkspaceAlFiles(workspaceFolder, language);

                progress.report({ message: 'Loading translations...' });
                const translations = new Map<string, string>([
                    ...extractTranslationsFromAppFiles(workspaceFolder, language),
                    ...extractTranslationsFromWorkspaceXlf(workspaceFolder, language),
                    ...workspace.commentTranslations
                ]);

                const packages = listAppFiles(workspaceFolder);
                objectCache = {
                    objects: [...workspace.objects, ...appObjects],
                    translations,
                    cacheKey: generateCacheKey(workspaceFolder),
                    timestamp: Date.now(),
                    appFiles: packages ? packages.files : [],
                    alFilesHash: await generateAlFilesHash(workspaceFolder),
                    selectedLanguage: language
                };
                if (objectCache.objects.length > 0) {
                    await saveCacheToStorage(workspaceFolder);
                }
            } catch (error) {
                log(`ERROR loading AL objects: ${error.stack || error.message}`);
                vscode.window.showErrorMessage(`Error loading AL objects: ${error.message}`);
            }
        }
    );
    log(`Object cache rebuilt in ${Date.now() - startTime} ms: ${objectCache ? objectCache.objects.length : 0} objects, ${objectCache ? objectCache.translations.size : 0} translations`);
}

export async function clearObjectCache(): Promise<void> {
    objectCache = undefined;
    detectedLanguage = undefined;

    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (extensionContext && workspaceFolders && workspaceFolders.length > 0) {
        await extensionContext.workspaceState.update(getCacheStorageKey(workspaceFolders[0].uri.fsPath), undefined);
    }
    vscode.window.showInformationMessage('AL Navigator: Object cache cleared. Objects will be reloaded on next selection.');
}

// ============================================================================
// Objects and translations from .app files and the workspace
// ============================================================================

function getWorkspaceAppName(workspaceFolder: string): string | undefined {
    try {
        return JSON.parse(fs.readFileSync(path.join(workspaceFolder, 'app.json'), 'utf-8')).name;
    } catch (error) {
        return undefined;
    }
}

function extractObjectsFromAppFiles(workspaceFolder: string): ScannedObject[] {
    const packages = listAppFiles(workspaceFolder);
    if (!packages) {
        vscode.window.showWarningMessage("AL Navigator: No .alpackages folder found. Please check the 'al.packageCachePath' setting if you use a custom path.");
        return [];
    }

    // Older versions of the same app and the workspace app itself would only add duplicates
    const objects: ScannedObject[] = [];
    for (const file of selectLatestAppFiles(packages.files, getWorkspaceAppName(workspaceFolder))) {
        try {
            for (const entry of openAppPackage(path.join(packages.folder, file)).getEntries()) {
                if (entry.entryName.endsWith('.al')) {
                    objects.push(...scanPagesAndReports(entry.getData().toString('utf-8'), file));
                }
            }
        } catch (error) {
            log(`Error reading objects from ${file}: ${error.message}`);
        }
    }
    return objects;
}

function isTranslationXlf(entryName: string): boolean {
    // *.g.xlf files are the generated source files and contain no translations
    return entryName.includes('Translations/') && entryName.endsWith('.xlf') && !entryName.endsWith('.g.xlf');
}

function matchesLanguage(fileName: string, language?: string): boolean {
    return !language || fileName.toLowerCase().includes(`.${language.toLowerCase()}.xlf`);
}

/**
 * Returns the language (e.g. "de-de") that most .app files provide translations for.
 * The result is kept until the .app files change.
 */
export async function detectMostCommonLanguage(workspaceFolder: string): Promise<string | undefined> {
    const key = `${workspaceFolder}|${generateCacheKey(workspaceFolder)}`;
    if (detectedLanguage && detectedLanguage.key === key) {
        return detectedLanguage.language;
    }

    const languageCounts = new Map<string, number>();
    const packages = listAppFiles(workspaceFolder);
    for (const file of packages ? packages.files : []) {
        try {
            for (const entry of openAppPackage(path.join(packages.folder, file)).getEntries()) {
                const languageMatch = isTranslationXlf(entry.entryName) && /\.([a-z]{2}-[A-Z]{2})\.xlf$/.exec(entry.entryName);
                if (languageMatch) {
                    const language = languageMatch[1].toLowerCase();
                    languageCounts.set(language, (languageCounts.get(language) || 0) + 1);
                }
            }
        } catch (error) {
            // Packages that cannot be read have no translations to offer
        }
    }

    let language: string | undefined;
    let maxCount = 0;
    languageCounts.forEach((count, candidate) => {
        if (count > maxCount) {
            maxCount = count;
            language = candidate;
        }
    });

    log(`Translation language: ${language || 'none found in .app files'}`);
    detectedLanguage = { key, language };
    return language;
}

function extractTranslationsFromAppFiles(workspaceFolder: string, language?: string): Map<string, string> {
    const translations = new Map<string, string>();
    const packages = listAppFiles(workspaceFolder);

    for (const file of packages ? packages.files : []) {
        try {
            for (const entry of openAppPackage(path.join(packages.folder, file)).getEntries()) {
                if (isTranslationXlf(entry.entryName) && matchesLanguage(path.basename(entry.entryName), language)) {
                    parseXlfForObjectTranslations(entry.getData().toString('utf-8'), translations);
                }
            }
        } catch (error) {
            log(`Error reading translations from ${file}: ${error.message}`);
        }
    }
    return translations;
}

function extractTranslationsFromWorkspaceXlf(workspaceFolder: string, language?: string): Map<string, string> {
    const translations = new Map<string, string>();
    const translationsFolder = path.join(workspaceFolder, 'Translations');

    try {
        if (!fs.existsSync(translationsFolder)) {
            return translations;
        }
        for (const file of fs.readdirSync(translationsFolder)) {
            if (file.endsWith('.xlf') && !file.endsWith('.g.xlf') && matchesLanguage(file, language)) {
                parseXlfForObjectTranslations(fs.readFileSync(path.join(translationsFolder, file), 'utf-8'), translations);
            }
        }
    } catch (error) {
        log(`Error reading workspace translations: ${error.message}`);
    }
    return translations;
}

// Reads every workspace .al file once for both its pages/reports and its caption comment translations
async function scanWorkspaceAlFiles(workspaceFolder: string, language?: string): Promise<{ objects: ScannedObject[]; commentTranslations: Map<string, string> }> {
    const objects: ScannedObject[] = [];
    const commentTranslations = new Map<string, string>();
    const languagePrefix = language ? getCommentLanguagePrefix(language) : undefined;

    for (const filePath of await findWorkspaceAlFiles(workspaceFolder)) {
        try {
            const content = fs.readFileSync(filePath, 'utf-8');
            objects.push(...scanPagesAndReports(content, WORKSPACE_APP_NAME));
            if (languagePrefix) {
                extractCaptionCommentTranslations(content, languagePrefix, commentTranslations);
            }
        } catch (error) {
            // The file was removed in the meantime
        }
    }
    return { objects, commentTranslations };
}

/**
 * Returns the page and report name translations of a workspace, from the object cache if it is up to date.
 * Priority: AL caption comments, then workspace XLF files, then .app files.
 */
export async function loadObjectTranslations(workspaceFolder: string): Promise<{ language: string | undefined; translations: Map<string, string> }> {
    const language = await detectMostCommonLanguage(workspaceFolder);
    if (await ensureCacheIsCurrent(workspaceFolder, language)) {
        return { language, translations: objectCache.translations };
    }

    const workspace = await scanWorkspaceAlFiles(workspaceFolder, language);
    return {
        language,
        translations: new Map<string, string>([
            ...extractTranslationsFromAppFiles(workspaceFolder, language),
            ...extractTranslationsFromWorkspaceXlf(workspaceFolder, language),
            ...workspace.commentTranslations
        ])
    };
}
