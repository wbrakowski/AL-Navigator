import { ReportFontFixer } from './reportFontFixer';
import { RdlExpressionFixer } from './rdlExpressionFixer';
import { extractDatasetColumnNames, extractUsedFieldNames, findDatasetDifferences } from './reportDataset';
import { StringFunctions } from '../additional/stringFunctions';

export type FindingCode = 'font' | 'style-without-font' | 'expression' | 'unused-column' | 'missing-column';

/**
 * One result of the report analysis with its position, used for the output panel, the Problems panel and the agent tools
 */
export interface ReportFinding {
    code: FindingCode;
    severity: 'error' | 'warning' | 'info';
    /** The file the position refers to: the layout or the AL report */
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
}

export interface DatasetAnalysis {
    findings: ReportFinding[];
    unusedColumns: string[];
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

/**
 * Compares the dataset of an AL report with the fields its layout uses.
 * @param baseReportContent The base report, if alContent is a report extension. Its columns can be used
 * by the layout, but only the columns of the extension itself are reported as unused.
 */
export function findDatasetFindings(rdlContent: string, alContent: string, baseReportContent?: string): DatasetAnalysis {
    const ownColumns = extractDatasetColumnNames(alContent);
    const allColumns = baseReportContent ? [...ownColumns, ...extractDatasetColumnNames(baseReportContent)] : ownColumns;
    const usedFields = extractUsedFieldNames(rdlContent);
    const unusedColumns = findDatasetDifferences(ownColumns, usedFields).unused;
    const missingFields = findDatasetDifferences(allColumns, usedFields).missing;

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
            message: `Column "${name}" is not used in the layout`,
            name
        };
    });

    const missingFindings = missingFields.map((name): ReportFinding => {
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

    return {
        findings: [...unusedFindings, ...missingFindings],
        unusedColumns,
        missingFields,
        columnCount: allColumns.length,
        usedFieldCount: usedFields.length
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
        missingColumns: byCode('missing-column').map(finding => ({ name: finding.name, firstLine: finding.line + 1, uses: finding.count })),
        unusedColumns: byCode('unused-column').map(finding => ({ name: finding.name, line: finding.line + 1 })),
        expressions: byCode('expression').map(finding => ({ line: finding.line + 1, problem: finding.message })),
        fonts,
        stylesWithoutFont: byCode('style-without-font').map(finding => finding.line + 1)
    };
}
