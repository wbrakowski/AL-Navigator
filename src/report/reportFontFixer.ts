import * as vscode from 'vscode';

export interface FontIssue {
    line: number;
    column: number;
    fontFamily: string;
}

/**
 * Finds and replaces fonts other than Segoe UI in RDL/RDLC layouts. Barcode fonts are never touched.
 */
export class ReportFontFixer {
    public static readonly TARGET_FONT = 'Segoe UI';
    private static readonly BARCODE_FONT_PATTERNS = [
        /idautomation/i,
        /barcode/i,
        /code128/i,
        /code39/i,
        /ean/i,
        /upc/i,
        /qr/i,
        /datamatrix/i
    ];

    public static isBarcodeFont(fontFamily: string): boolean {
        return this.BARCODE_FONT_PATTERNS.some(pattern => pattern.test(fontFamily));
    }

    private static isWrongFont(fontFamily: string): boolean {
        // Font names are not case-sensitive, and variants like "Segoe UI Semibold" are a choice of the layout
        return !fontFamily.toLowerCase().startsWith(this.TARGET_FONT.toLowerCase()) && !this.isBarcodeFont(fontFamily);
    }

    /**
     * Finds all font families that should be replaced with Segoe UI
     */
    public static findWrongFonts(rdlContent: string): FontIssue[] {
        const wrongFonts: FontIssue[] = [];
        const fontFamilyRegex = /<FontFamily>(.*?)<\/FontFamily>/g;

        rdlContent.split('\n').forEach((line, lineNo) => {
            let match: RegExpExecArray | null;
            fontFamilyRegex.lastIndex = 0;
            while ((match = fontFamilyRegex.exec(line)) !== null) {
                const fontFamily = match[1].trim();
                if (this.isWrongFont(fontFamily)) {
                    wrongFonts.push({ line: lineNo, column: match.index, fontFamily });
                }
            }
        });

        return wrongFonts;
    }

    /**
     * Finds the styles of text runs that define no font family and therefore fall back to Arial.
     * The returned position is the one right after the opening Style tag.
     */
    public static findTextRunsWithoutFont(rdlContent: string): { line: number; column: number }[] {
        const stylesWithoutFont: { line: number; column: number }[] = [];
        let inTextRun = false;
        let inStyle = false;
        let hasFontFamily = false;
        let styleStart = { line: -1, column: -1 };

        rdlContent.split('\n').forEach((line, lineNo) => {
            if (line.includes('<TextRun>')) {
                inTextRun = true;
                inStyle = false;
            }
            const styleIndex = line.indexOf('<Style>');
            if (inTextRun && styleIndex !== -1) {
                inStyle = true;
                hasFontFamily = false;
                styleStart = { line: lineNo, column: styleIndex + '<Style>'.length };
            }
            if (inStyle && line.includes('<FontFamily>')) {
                hasFontFamily = true;
            }
            if (inStyle && line.includes('</Style>')) {
                if (!hasFontFamily) {
                    stylesWithoutFont.push(styleStart);
                }
                inStyle = false;
            }
            if (line.includes('</TextRun>')) {
                inTextRun = false;
            }
        });

        return stylesWithoutFont;
    }

    /**
     * Replaces wrong font families with Segoe UI and adds Segoe UI to text run styles without a font family.
     */
    public static fixFonts(rdlContent: string): { content: string; replaced: number; added: number } {
        const eol = rdlContent.includes('\r\n') ? '\r\n' : '\n';
        const lines = rdlContent.split('\n');
        const stylesWithoutFont = this.findTextRunsWithoutFont(rdlContent);

        // From the end to the start, so that earlier positions stay valid
        for (const style of [...stylesWithoutFont].reverse()) {
            const line = lines[style.line];
            const indentation = (/^\s*/.exec(line) || [''])[0];
            const restOfLine = line.substring(style.column);
            lines[style.line] = line.substring(0, style.column)
                + `${eol}${indentation}  <FontFamily>${this.TARGET_FONT}</FontFamily>`
                + (restOfLine.trim() === '' ? restOfLine : `${eol}${indentation}  ${restOfLine.replace(/^\s+/, '')}`);
        }

        let replaced = 0;
        const content = lines.join('\n').replace(/<FontFamily>(.*?)<\/FontFamily>/g, (original, fontFamily) => {
            if (!this.isWrongFont(String(fontFamily).trim())) {
                return original;
            }
            replaced++;
            return `<FontFamily>${this.TARGET_FONT}</FontFamily>`;
        });

        return { content, replaced, added: stylesWithoutFont.length };
    }

    /**
     * Applies the font fixes to a layout document and saves it.
     */
    public static async applyFontFixes(document: vscode.TextDocument): Promise<{ replaced: number; added: number }> {
        const result = this.fixFonts(document.getText());
        await replaceDocumentContent(document, result.content);
        return { replaced: result.replaced, added: result.added };
    }
}

/**
 * Replaces the whole content of a document and saves it. Does nothing if the content is unchanged.
 */
export async function replaceDocumentContent(document: vscode.TextDocument, newContent: string): Promise<void> {
    const oldContent = document.getText();
    if (newContent === oldContent) {
        return;
    }

    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(oldContent.length)), newContent);
    if (!(await vscode.workspace.applyEdit(edit))) {
        throw new Error(`Could not update ${document.fileName}.`);
    }
    await document.save();
}
