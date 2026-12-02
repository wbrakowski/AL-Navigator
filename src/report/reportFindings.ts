import { ReportFontFixer } from './reportFontFixer';
import { RdlExpressionFixer } from './rdlExpressionFixer';
import { extractDataItemNames, extractDatasetColumnNames, extractUsedFieldNames, findDatasetDifferences } from './reportDataset';
import { StringFunctions } from '../additional/stringFunctions';

export type FindingCode = 'font' | 'style-without-font' | 'expression' | 'unused-column' | 'missing-column';

/**
 * One result of the report analysis with its position, used for the output panel, the Problems panel and the agent tools
 */
export interface ReportFinding {
    code: FindingCode;
    severity: 'error' | 'warning' | 'info';
    /** The file the position refers to: the analyzed RDLC layout or the AL report */
    file: 'layout' | 'al';
    /** Zero-based */
    line: number;
    column: number;
    length: number;
    message: string;
    /** The font, column or field the finding is about */
    name?: string;
    /** Number of places in the layout that use a missing field */
    count?: number;
    /** For a missing field of a further layout: its path as written in AL. The position is the one of this path in the AL file. */
    layout?: string;
}

/**
 * What a further layout of the report needs from the dataset: a second RDLC layout, a Word or an Excel layout
 */
export interface LayoutUsage {
    /** Layout path as written in AL */
    path: string;
    kind: 'RDLC' | 'Word' | 'Excel' | 'other';
    /** The columns and dataitems the layout uses. undefined if the layout could not be read. */
    fields?: { name: string; uses: number }[];
    /** Excel: Business Central writes every column of the dataset into the Data sheet, so every column is visible */
    showsAllColumns?: boolean;
}

export interface DatasetAnalysis {
    findings: ReportFinding[];
    unusedColumns: string[];
    /** Why unused columns could not be determined */
    unusedNote?: string;
    missingFields: string[];
    columnCount: number;
    usedFieldCount: number;
}

export function positionAt(content: string, index: number): { line: number; column: number } {
    const before = content.substring(0, index);
    return { line: before.split('\n').length - 1, column: index - (before.lastIndexOf('\n') + 1) };
}

export function findFontFindings(rdlContent: string): ReportFinding[] {
    const lines = rdlContent.split('\n');
    const closingTag = '</FontFamily>';
    const styleTag = '<Style>';

    const wrongFonts = ReportFontFixer.findWrongFonts(rdlContent).map((font): ReportFinding => ({
        code: 'font',
        severity: 'warning',
        file: 'layout',
        line: font.line,
        column: font.column,
        length: lines[font.line].indexOf(closingTag, font.column) + closingTag.length - font.column,
        message: `Font "${font.fontFamily}" should be ${ReportFontFixer.TARGET_FONT}`,
        name: font.fontFamily
    }));
    const stylesWithoutFont = ReportFontFixer.findTextRunsWithoutFont(rdlContent).map((style): ReportFinding => ({
        code: 'style-without-font',
        severity: 'warning',
        file: 'layout',
        line: style.line,
        column: style.column - styleTag.length,
        length: styleTag.length,
        message: 'Style without font family (falls back to Arial)'
    }));
    return [...wrongFonts, ...stylesWithoutFont];
}

export function findExpressionFindings(rdlContent: string): ReportFinding[] {
    return RdlExpressionFixer.findIrregularExpressions(rdlContent).map((expression): ReportFinding => ({
        code: 'expression',
        severity: 'error',
        file: 'layout',
        line: expression.line,
        column: expression.column,
        length: expression.match.length,
        message: `${expression.pattern} - ${expression.match}`,
        name: expression.pattern
    }));
}

// Names as they appear in the data of a layout: a dataitem "Sales Header" becomes Sales_Header
function normalizeName(name: string): string {
    return name.replace(/^"|"$/g, '').replace(/\W/g, '_').toLowerCase();
}

/**
 * Compares the dataset of an AL report with the fields its layouts use.
 * @param rdlContent The RDLC layout whose findings get a position in the layout, undefined if the report has none
 * @param baseReportContent The base report, if alContent is a report extension. Its columns can be used
 * by the layouts, but only the columns of the extension itself are reported as unused.
 * @param otherLayouts The further layouts of the report. A column counts as unused only if no layout uses it.
 */
export function findDatasetFindings(rdlContent: string | undefined, alContent: string, baseReportContent?: string, otherLayouts: LayoutUsage[] = []): DatasetAnalysis {
    const ownColumns = extractDatasetColumnNames(alContent);
    const allColumns = baseReportContent ? [...ownColumns, ...extractDatasetColumnNames(baseReportContent)] : ownColumns;
    const rdlFields = rdlContent === undefined ? [] : extractUsedFieldNames(rdlContent);
    const otherFields = otherLayouts.reduce((names, layout) => names.concat((layout.fields || []).map(field => field.name)), [] as string[]);
    const layoutCount = otherLayouts.length + (rdlContent === undefined ? 0 : 1);

    let unusedColumns: string[] = [];
    let unusedNote: string | undefined;
    const unreadLayout = otherLayouts.find(layout => !layout.fields);
    const excelLayout = otherLayouts.find(layout => layout.showsAllColumns);
    if (unreadLayout) {
        unusedNote = `Unused columns are not reported, because the layout ${unreadLayout.path} could not be read.`;
    } else if (excelLayout) {
        unusedNote = `Unused columns are not reported, because the Excel layout ${excelLayout.path} shows every column of the dataset in its Data sheet.`;
    } else {
        unusedColumns = findDatasetDifferences(ownColumns, [...rdlFields, ...otherFields]).unused;
    }

    const unusedFindings = unusedColumns.map((name): ReportFinding => {
        const declaration = new RegExp(`^([ \\t]*column\\s*\\(\\s*)${StringFunctions.escapeRegExp(name)}\\s*;`, 'im').exec(alContent);
        const position = positionAt(alContent, declaration.index + declaration[1].length);
        return {
            code: 'unused-column',
            severity: 'info',
            file: 'al',
            line: position.line,
            column: position.column,
            length: name.length,
            message: layoutCount > 1 ? `Column "${name}" is not used in any of the ${layoutCount} layouts` : `Column "${name}" is not used in the layout`,
            name
        };
    });

    const missingInRdl = findDatasetDifferences(allColumns, rdlFields).missing;
    const missingFindings = missingInRdl.map((name): ReportFinding => {
        const references = new RegExp(`Fields!${StringFunctions.escapeRegExp(name)}(?![A-Za-z0-9_])`, 'gi');
        const first = references.exec(rdlContent);
        const position = positionAt(rdlContent, first.index);
        const count = rdlContent.match(references).length;
        return {
            code: 'missing-column',
            severity: 'error',
            file: 'layout',
            line: position.line,
            column: position.column,
            length: first[0].length,
            message: `Fields!${name} is used in the layout${count > 1 ? ` (${count} places)` : ''} but is not a column of the AL dataset`,
            name,
            count
        };
    });

    // A Word layout is also bound to dataitems (repeaters), so their names are known names as well
    const dataItems = [...extractDataItemNames(alContent), ...(baseReportContent ? extractDataItemNames(baseReportContent) : [])];
    const knownNames = new Set([...allColumns, ...dataItems].map(normalizeName));
    const missingInOtherLayouts: ReportFinding[] = [];
    for (const layout of otherLayouts) {
        const pathIndex = alContent.indexOf(layout.path);
        const position = positionAt(alContent, Math.max(pathIndex, 0));
        const fileName = layout.path.split(/[\\/]/).pop();
        for (const field of layout.fields || []) {
            const name = normalizeName(field.name);
            const isFormatField = layout.kind === 'RDLC' && name.endsWith('format') && knownNames.has(name.slice(0, -'format'.length));
            if (knownNames.has(name) || isFormatField) {
                continue;
            }
            missingInOtherLayouts.push({
                code: 'missing-column',
                severity: 'error',
                file: 'al',
                line: position.line,
                column: position.column,
                length: pathIndex === -1 ? 0 : layout.path.length,
                message: layout.kind === 'Excel'
                    ? `The Excel layout ${fileName} has the column ${field.name} in its Data sheet, but it is not a column of the AL dataset`
                    : `The ${layout.kind} layout ${fileName} uses ${field.name}${field.uses > 1 ? ` (${field.uses} places)` : ''}, but it is not a column of the AL dataset`,
                name: field.name,
                count: field.uses,
                layout: layout.path
            });
        }
    }

    const missingFields = [...missingInRdl];
    for (const finding of missingInOtherLayouts) {
        if (!missingFields.some(name => name.toLowerCase() === finding.name.toLowerCase())) {
            missingFields.push(finding.name);
        }
    }
    return {
        findings: [...unusedFindings, ...missingFindings, ...missingInOtherLayouts],
        unusedColumns,
        unusedNote,
        missingFields,
        columnCount: allColumns.length,
        usedFieldCount: new Set([...rdlFields, ...otherFields].map(name => name.toLowerCase())).size
    };
}

/**
 * Condenses findings for an agent: fonts are grouped, every other finding is listed with its one-based line.
 */
export function summarizeFindings(findings: ReportFinding[]) {
    const byCode = (code: FindingCode) => findings.filter(finding => finding.code === code);

    const fonts: { font: string; count: number; firstLine: number }[] = [];
    for (const finding of byCode('font')) {
        const font = fonts.find(f => f.font === finding.name);
        if (font) {
            font.count++;
        } else {
            fonts.push({ font: finding.name, count: 1, firstLine: finding.line + 1 });
        }
    }

    return {
        // Findings of a further layout have no line in a layout file, they name the layout instead
        missingColumns: byCode('missing-column').map(finding => finding.layout
            ? { name: finding.name, layout: finding.layout, uses: finding.count }
            : { name: finding.name, firstLine: finding.line + 1, uses: finding.count }),
        unusedColumns: byCode('unused-column').map(finding => ({ name: finding.name, line: finding.line + 1 })),
        expressions: byCode('expression').map(finding => ({ line: finding.line + 1, problem: finding.message })),
        fonts,
        stylesWithoutFont: byCode('style-without-font').map(finding => finding.line + 1)
    };
}
