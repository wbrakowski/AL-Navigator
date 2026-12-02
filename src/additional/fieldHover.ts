import * as vscode from 'vscode';
import { getTranslationsFromBaseApp } from '../translation/translationService';

interface LineScan {
    /** Positions of the opening and closing quote of every quoted name ("...") and text ('...') */
    quoted: { start: number, end: number }[];
    /** Position of the `//` that starts a comment, -1 if the line has none */
    commentStart: number;
}

function scanLine(lineText: string): LineScan {
    const scan: LineScan = { quoted: [], commentStart: -1 };
    let pos = 0;
    while (pos < lineText.length) {
        const char = lineText[pos];
        if (char === '/' && lineText[pos + 1] === '/') {
            scan.commentStart = pos;
            break;
        }
        if (char === '"' || char === "'") {
            let end = pos + 1;
            while (end < lineText.length && lineText[end] !== char) {
                end++;
            }
            // AL escapes an apostrophe inside a text by doubling it
            while (char === "'" && lineText[end + 1] === "'") {
                end += 2;
                while (end < lineText.length && lineText[end] !== char) {
                    end++;
                }
            }
            if (end >= lineText.length) {
                break;
            }
            scan.quoted.push({ start: pos, end });
            pos = end;
        }
        pos++;
    }
    return scan;
}

/**
 * Returns the text between the pair of single or double quotes that surrounds a position in a line,
 * e.g. the field name "Sell-to Customer No." when the cursor is anywhere inside of it.
 */
export function getQuotedPhraseAt(lineText: string, charPos: number): string | undefined {
    const section = scanLine(lineText).quoted.find(quoted => charPos > quoted.start && charPos <= quoted.end);
    if (!section) {
        return undefined;
    }
    const phrase = lineText.substring(section.start + 1, section.end).trim();
    return (lineText[section.start] === "'" ? phrase.replace(/''/g, "'") : phrase) || undefined;
}

/**
 * Returns the text a hover at a position translates: the quoted name or text around the position,
 * otherwise the word at the position. Comments are not translated.
 * @param wordAtPosition The word the editor finds at the position
 */
export function getHoverPhrase(lineText: string, charPos: number, wordAtPosition: string | undefined): string | undefined {
    const commentStart = scanLine(lineText).commentStart;
    if (commentStart !== -1 && charPos >= commentStart) {
        return undefined;
    }
    return getQuotedPhraseAt(lineText, charPos) || (wordAtPosition || '').replace(/["']/g, '').trim() || undefined;
}

/**
 * Shows the Microsoft Base App translation of the name or text under the mouse.
 * It works on the text alone and does not ask the AL language server, so it also covers declarations,
 * captions and the source of other apps (.dal files).
 */
export class FieldHoverProvider implements vscode.HoverProvider {
    async provideHover(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<vscode.Hover | undefined> {
        if (!vscode.workspace.getConfiguration('alNavigator').get<boolean>('enableHoverProviders', false)) {
            return undefined;
        }
        try {
            const wordRange = document.getWordRangeAtPosition(position);
            const phrase = getHoverPhrase(document.lineAt(position.line).text, position.character, wordRange ? document.getText(wordRange) : undefined);
            if (!phrase) {
                return undefined;
            }

            const translations = await getTranslationsFromBaseApp(phrase, false);
            if (translations.length === 0 || token.isCancellationRequested) {
                return undefined;
            }

            return new vscode.Hover(`${translations.join(', ')} (translated by AL Navigator)`);
        } catch (error) {
            // A hover must never show errors, e.g. when the translation file cannot be downloaded
            return undefined;
        }
    }
}
