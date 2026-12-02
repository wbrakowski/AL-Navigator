import * as vscode from 'vscode';
import * as fs from 'fs';
import { baseAppTranslationFiles, localBaseAppTranslationFiles } from '../external_resources/BaseAppTranslationFiles';

// Parsing a translation file takes long, so every language is parsed only once per session
const translationMaps = new Map<string, Map<string, string[]>>();

// A failed download is not repeated right away, otherwise every hover would start a new one
const DOWNLOAD_RETRY_INTERVAL_MS = 5 * 60 * 1000;
const failedDownloads = new Map<string, number>();

/**
 * Looks up the Microsoft Base App translation of a text and optionally shows it and copies it to the clipboard.
 * @param reverse true to translate from the target language to English
 */
export async function showBaseAppTranslation(searchString: string | undefined, reverse: boolean, showTranslation: boolean, copyToClipboard: boolean): Promise<string[]> {
    let translations: string[];
    try {
        translations = await getTranslationsFromBaseApp(searchString, reverse);
    } catch (error) {
        vscode.window.showErrorMessage((error as Error).message);
        return [];
    }

    if (copyToClipboard && translations.length > 0) {
        await vscode.env.clipboard.writeText(translations[0]);
    }
    if (showTranslation) {
        vscode.window.showInformationMessage(
            translations.length === 0
                ? `No translation found for "${searchString}"`
                : `Translation of "${searchString}": ${translations.join(' | ')}${copyToClipboard ? ' (copied to clipboard)' : ''}`
        );
    }
    return translations;
}

export async function getTranslationsFromBaseApp(searchString: string | undefined, reverse: boolean): Promise<string[]> {
    const config = vscode.workspace.getConfiguration('alNavigator');
    const maxNoOfTranslations = config.get<number>('maxNoOfShownTranslations', 1);
    const targetLanguage = config.get<string>('translationTargetLanguage', 'de-de');

    const translationMap = await getBaseAppTranslationMap(targetLanguage);
    return translationMap ? matchTranslationsFromTranslationMap(translationMap, searchString, maxNoOfTranslations, reverse) : [];
}

/**
 * Returns the English -> target language map of the Base App. The file is downloaded on first use.
 */
export async function getBaseAppTranslationMap(targetLanguage: string): Promise<Map<string, string[]> | undefined> {
    const targetFilename = targetLanguage.toLowerCase().concat('.json');
    if (translationMaps.has(targetFilename)) {
        return translationMaps.get(targetFilename);
    }

    let localTransFiles = localBaseAppTranslationFiles();
    if (!localTransFiles.has(targetFilename)) {
        const downloadError = new Error(`Failed to download translation map for ${targetLanguage}.`);
        if (Date.now() - (failedDownloads.get(targetFilename) || 0) < DOWNLOAD_RETRY_INTERVAL_MS) {
            throw downloadError;
        }
        const downloadResult = await baseAppTranslationFiles.getBlobs([targetFilename]);
        if (downloadResult.failed.length > 0) {
            failedDownloads.set(targetFilename, Date.now());
            throw downloadError;
        }
        localTransFiles = localBaseAppTranslationFiles();
    }

    const baseAppJsonPath = localTransFiles.get(targetFilename);
    if (baseAppJsonPath === undefined) {
        return undefined;
    }

    let parsedBaseApp: { [source: string]: string[] };
    try {
        parsedBaseApp = JSON.parse(fs.readFileSync(baseAppJsonPath, 'utf8'));
    } catch (error) {
        // A broken download would fail forever, so the file is removed and downloaded again next time
        fs.unlinkSync(baseAppJsonPath);
        throw new Error(`Could not read the translation file for "${targetLanguage}" (${(error as Error).message}). The file was deleted and will be downloaded again.`);
    }

    const translationMap = new Map(Object.entries(parsedBaseApp));
    if (translationMap.size === 0) {
        return undefined;
    }
    translationMaps.set(targetFilename, translationMap);
    return translationMap;
}

/**
 * Finds translations in an English -> target language map.
 * @param reverse true to search the English texts for a target language text
 * @param maxNo Maximum number of returned translations
 */
export function matchTranslationsFromTranslationMap(matchMap: Map<string, string[]>, searchString: string | undefined, maxNo: number, reverse: boolean): string[] {
    if (!searchString) {
        return [];
    }
    if (!reverse) {
        return (matchMap.get(searchString) || []).slice(0, maxNo);
    }

    const translations: string[] = [];
    for (const [source, targets] of matchMap) {
        if (translations.length >= maxNo) {
            break;
        }
        // Sources like "Property ..." or "Table ..." are technical texts, not captions
        if (targets.includes(searchString) && !source.includes('Property') && !source.includes('Table') && !source.includes('Field')) {
            translations.push(source);
        }
    }
    return translations;
}
