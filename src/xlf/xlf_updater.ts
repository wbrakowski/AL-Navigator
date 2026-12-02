import * as vscode from 'vscode';
import { getCommentLanguagePrefix } from '../json/objectTranslations';

// Placeholders that NAB AL Tools writes into targets that still need a translation
const UNTRANSLATED_TARGETS = ['', '[NAB: NOT TRANSLATED]', '[NAB: REVIEW]'];

/**
 * Returns the language prefix used in developer comments (e.g. "DEU") for an XLF file like "MyApp.de-DE.xlf" or "de-DE.xlf"
 */
export function getXlfLanguagePrefix(fileName: string): string | undefined {
    const languageMatch = /(?:^|[.\\/])([a-z]{2}-[a-z]{2})\.xlf$/i.exec(fileName);
    return languageMatch ? getCommentLanguagePrefix(languageMatch[1]) : undefined;
}

/**
 * Copies translations from developer notes like DEU="Debitor" into the target elements of an XLF file.
 * Targets that already contain a translation are left untouched.
 */
export function insertTranslationsFromComments(xlfContent: string, languagePrefix: string): { content: string; updateCount: number } {
    const eol = xlfContent.includes('\r\n') ? '\r\n' : '\n';
    const translationRegex = new RegExp(`\\b(?:${languagePrefix})=(?:"([^"]*)"|&quot;(.*?)&quot;|([^<]+))`, 'i');
    let updateCount = 0;

    const content = xlfContent.replace(/<trans-unit\b[^>]*>[\s\S]*?<\/trans-unit>/g, (unit) => {
        const noteMatch = /<note\b[^>]*from="Developer"[^>]*>([\s\S]*?)<\/note>/i.exec(unit);
        const translationMatch = noteMatch ? translationRegex.exec(noteMatch[1]) : null;
        const translation = translationMatch ? (translationMatch[1] || translationMatch[2] || translationMatch[3] || '').trim() : '';
        if (translation === '') {
            return unit;
        }
        const target = `<target>${translation}</target>`;

        const targetMatch = /<target\b[^>]*?(?:\/>|>([\s\S]*?)<\/target>)/.exec(unit);
        if (targetMatch) {
            if (!UNTRANSLATED_TARGETS.includes((targetMatch[1] || '').trim())) {
                return unit;
            }
            updateCount++;
            return unit.replace(targetMatch[0], () => target);
        }

        const sourceMatch = /^([ \t]*)<source\b[^>]*>[\s\S]*?<\/source>/m.exec(unit);
        if (!sourceMatch) {
            return unit;
        }
        updateCount++;
        return unit.replace(sourceMatch[0], () => `${sourceMatch[0]}${eol}${sourceMatch[1]}${target}`);
    });

    return { content, updateCount };
}

export async function insertTranslationFromComment() {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !editor.document.fileName.toLowerCase().endsWith('.xlf')) {
        vscode.window.showErrorMessage('Please open a valid XLF file.');
        return;
    }

    const document = editor.document;
    if (document.fileName.toLowerCase().endsWith('.g.xlf')) {
        vscode.window.showErrorMessage('Source XLF files (g.xlf) cannot be processed.');
        return;
    }

    const languagePrefix = getXlfLanguagePrefix(document.fileName);
    if (!languagePrefix) {
        vscode.window.showErrorMessage('Unsupported language file. The file name has to contain a supported language code, e.g. MyApp.de-DE.xlf.');
        return;
    }

    const documentText = document.getText();
    const result = insertTranslationsFromComments(documentText, languagePrefix);
    if (result.updateCount === 0) {
        vscode.window.showInformationMessage('No translations were updated.');
        return;
    }

    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(documentText.length)), result.content);
    if (await vscode.workspace.applyEdit(edit)) {
        vscode.window.showInformationMessage(`Translations successfully updated. ${result.updateCount} element(s) were changed.`);
    } else {
        vscode.window.showErrorMessage('Failed to update translations.');
    }
}
