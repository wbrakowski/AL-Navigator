import { ExcelLayout, WordLayout } from './officeLayouts';

const MAX_TEXTBOXES = 300;
const MAX_VALUE_LENGTH = 300;

export interface LayoutTextbox {
    name: string;
    /** One-based line of the Textbox element */
    line: number;
    /** The text or expression of the textbox, the values of several text runs are joined */
    value: string;
    /** The innermost tablix that contains the textbox */
    tablix?: string;
    /** Set for textboxes of the page header or page footer */
    section?: 'header' | 'footer';
    /** The visibility expression, if the textbox can be hidden */
    hidden?: string;
}

export interface LayoutTablix {
    name: string;
    /** One-based line of the Tablix element */
    line: number;
    dataSet?: string;
    /** The tablix that contains this one */
    parent?: string;
    columns: number;
    rows: number;
    groups: { name: string; expressions?: string[] }[];
}

export interface LayoutSummary {
    lines: number;
    page: { width?: string; height?: string; header: boolean; footer: boolean };
    dataSets: { name: string; fields: string[] }[];
    parameters: string[];
    /** Number of uses per font family */
    fonts: { [fontFamily: string]: number };
    /** Functions and subs of the custom code of the layout */
    codeFunctions: string[];
    tablixes: LayoutTablix[];
    /** Number of textboxes in the layout, also when only some of them are listed */
    textboxCount: number;
    textboxes: LayoutTextbox[];
    /** Set when not all textboxes are listed */
    note?: string;
}

interface ElementRange {
    name: string;
    start: number;
    end: number;
    parent?: ElementRange;
}

function decodeXml(text: string): string {
    return text
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&');
}

function matchAll(regex: RegExp, text: string): RegExpExecArray[] {
    const matches: RegExpExecArray[] = [];
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
        matches.push(match);
    }
    return matches;
}

function firstValue(regex: RegExp, text: string): string | undefined {
    const match = regex.exec(text);
    return match ? match[1].trim() : undefined;
}

// Tablixes can contain other tablixes, so the ranges are built with a stack
function findTablixRanges(rdlContent: string): ElementRange[] {
    const ranges: ElementRange[] = [];
    const open: ElementRange[] = [];
    for (const tag of matchAll(/<Tablix Name="([^"]*)"[^>]*>|<\/Tablix>/g, rdlContent)) {
        if (tag[1] !== undefined) {
            const range: ElementRange = { name: tag[1], start: tag.index, end: rdlContent.length, parent: open[open.length - 1] };
            ranges.push(range);
            open.push(range);
        } else if (open.length > 0) {
            open.pop().end = tag.index + tag[0].length;
        }
    }
    return ranges;
}

function findRange(rdlContent: string, element: string): { start: number; end: number } | undefined {
    const start = rdlContent.indexOf(`<${element}>`);
    const end = rdlContent.indexOf(`</${element}>`, start);
    return start === -1 || end === -1 ? undefined : { start, end };
}

function innermostRange(ranges: ElementRange[], index: number): ElementRange | undefined {
    // A nested tablix starts after its parent, so the last range that contains the index is the innermost one
    return [...ranges].reverse().find(range => index > range.start && index < range.end);
}

// The content of a tablix without the content of the tablixes nested in it
function ownContent(rdlContent: string, range: ElementRange, ranges: ElementRange[]): string {
    let content = '';
    let position = range.start;
    for (const child of ranges.filter(candidate => candidate.parent === range)) {
        content += rdlContent.substring(position, child.start);
        position = child.end;
    }
    return content + rdlContent.substring(position, range.end);
}

/**
 * Describes an RDL/RDLC layout in a compact form: dataset fields, parameters, fonts, tablixes with their
 * groups and the textboxes with their expressions and lines. Meant for agents, which can then read or
 * change the lines they need instead of the complete layout.
 * @param search Only textboxes whose name or value contains this text are listed
 */
export function summarizeLayout(rdlContent: string, search?: string): LayoutSummary {
    const lineStarts = [0];
    for (let i = 0; i < rdlContent.length; i++) {
        if (rdlContent[i] === '\n') {
            lineStarts.push(i + 1);
        }
    }
    const lineOf = (index: number): number => {
        let low = 0;
        let high = lineStarts.length - 1;
        while (low < high) {
            const middle = Math.ceil((low + high) / 2);
            if (lineStarts[middle] <= index) {
                low = middle;
            } else {
                high = middle - 1;
            }
        }
        return low + 1;
    };

    const tablixRanges = findTablixRanges(rdlContent);
    const pageHeader = findRange(rdlContent, 'PageHeader');
    const pageFooter = findRange(rdlContent, 'PageFooter');
    const isInside = (range: { start: number; end: number } | undefined, index: number) => !!range && index > range.start && index < range.end;

    const fonts: { [fontFamily: string]: number } = {};
    for (const font of matchAll(/<FontFamily>(.*?)<\/FontFamily>/g, rdlContent)) {
        fonts[font[1].trim()] = (fonts[font[1].trim()] || 0) + 1;
    }

    const tablixes = tablixRanges.map((range): LayoutTablix => {
        const content = ownContent(rdlContent, range, tablixRanges);
        const tablix: LayoutTablix = {
            name: range.name,
            line: lineOf(range.start),
            columns: matchAll(/<TablixColumn>/g, content).length,
            rows: matchAll(/<TablixRow>/g, content).length,
            groups: matchAll(/<Group Name="([^"]*)"\s*(?:\/>|>([\s\S]*?)<\/Group>)/g, content).map(group => {
                const expressions = matchAll(/<GroupExpression>([\s\S]*?)<\/GroupExpression>/g, group[2] || '').map(expression => decodeXml(expression[1].trim()));
                return expressions.length > 0 ? { name: group[1], expressions } : { name: group[1] };
            })
        };
        const dataSet = firstValue(/<DataSetName>([^<]*)<\/DataSetName>/, content);
        if (dataSet) {
            tablix.dataSet = dataSet;
        }
        if (range.parent) {
            tablix.parent = range.parent.name;
        }
        return tablix;
    });

    const allTextboxes = matchAll(/<Textbox Name="([^"]*)"[^>]*>([\s\S]*?)<\/Textbox>/g, rdlContent).map((match): LayoutTextbox => {
        const value = matchAll(/<Value(?:\s[^>/]*)?>([\s\S]*?)<\/Value>/g, match[2])
            .map(run => decodeXml(run[1].trim()))
            .filter(text => text !== '')
            .join(' ');
        const textbox: LayoutTextbox = {
            name: match[1],
            line: lineOf(match.index),
            value: value.length > MAX_VALUE_LENGTH ? value.substring(0, MAX_VALUE_LENGTH) + '...' : value
        };
        const tablix = innermostRange(tablixRanges, match.index);
        if (tablix) {
            textbox.tablix = tablix.name;
        }
        if (isInside(pageHeader, match.index)) {
            textbox.section = 'header';
        } else if (isInside(pageFooter, match.index)) {
            textbox.section = 'footer';
        }
        const hidden = firstValue(/<Hidden>([\s\S]*?)<\/Hidden>/, match[2]);
        if (hidden && hidden.toLowerCase() !== 'false') {
            textbox.hidden = decodeXml(hidden);
        }
        return textbox;
    });

    const searchText = (search || '').trim().toLowerCase();
    const matchingTextboxes = searchText
        ? allTextboxes.filter(textbox => textbox.name.toLowerCase().includes(searchText) || textbox.value.toLowerCase().includes(searchText))
        : allTextboxes;

    const code = firstValue(/<Code>([\s\S]*?)<\/Code>/, rdlContent) || '';
    const summary: LayoutSummary = {
        lines: lineStarts.length,
        page: {
            width: firstValue(/<PageWidth>([^<]*)<\/PageWidth>/, rdlContent),
            height: firstValue(/<PageHeight>([^<]*)<\/PageHeight>/, rdlContent),
            header: !!pageHeader,
            footer: !!pageFooter
        },
        dataSets: matchAll(/<DataSet Name="([^"]*)">([\s\S]*?)<\/DataSet>/g, rdlContent).map(dataSet => ({
            name: dataSet[1],
            fields: matchAll(/<Field Name="([^"]*)"/g, dataSet[2]).map(field => field[1])
        })),
        parameters: matchAll(/<ReportParameter Name="([^"]*)"/g, rdlContent).map(parameter => parameter[1]),
        fonts,
        codeFunctions: matchAll(/^[ \t]*(?:(?:Public|Private|Friend|Shared)[ \t]+)*(?:Function|Sub)[ \t]+([A-Za-z_]\w*)/gim, code).map(func => func[1]),
        tablixes,
        textboxCount: allTextboxes.length,
        textboxes: matchingTextboxes.slice(0, MAX_TEXTBOXES)
    };
    if (matchingTextboxes.length > MAX_TEXTBOXES) {
        summary.note = `Only the first ${MAX_TEXTBOXES} of ${matchingTextboxes.length} textboxes are listed. Use the search to narrow them down.`;
    }
    return summary;
}

/**
 * Describes a Word layout: the fields of the report data it shows and its repeaters.
 * @param search Only fields whose path contains this text are listed
 */
export function summarizeWordLayout(layout: WordLayout, search?: string) {
    const fields = new Map<string, { field: string; part: string; uses: number }>();
    const repeaters = new Set<string>();
    for (const field of layout.fields) {
        if (field.repeater) {
            repeaters.add(field.path);
            continue;
        }
        const key = `${field.path}|${field.part}`;
        const known = fields.get(key);
        if (known) {
            known.uses++;
        } else {
            fields.set(key, { field: field.path, part: field.part, uses: 1 });
        }
    }

    const searchText = (search || '').trim().toLowerCase();
    const matchingFields = Array.from(fields.values()).filter(field => !searchText || field.field.toLowerCase().includes(searchText));
    return {
        // A repeater repeats its content for every record of a dataitem
        repeaters: Array.from(repeaters),
        fieldCount: fields.size,
        fields: matchingFields.slice(0, MAX_TEXTBOXES),
        note: matchingFields.length > MAX_TEXTBOXES
            ? `Only the first ${MAX_TEXTBOXES} of ${matchingFields.length} fields are listed. Use the search to narrow them down.`
            : undefined
    };
}

/**
 * Describes an Excel layout: its sheets, the columns of the Data sheet and its tables and pivot tables.
 * @param search Only columns of the Data sheet whose name contains this text are listed
 */
export function summarizeExcelLayout(layout: ExcelLayout, search?: string) {
    const searchText = (search || '').trim().toLowerCase();
    const dataColumns = layout.dataColumns || [];
    return {
        sheets: layout.sheets,
        dataColumnCount: dataColumns.length,
        dataColumns: dataColumns.filter(column => !searchText || column.toLowerCase().includes(searchText)),
        tables: layout.tables.map(table => ({ name: table.name, columns: table.columns.length })),
        pivotTables: layout.pivotTables,
        note: layout.dataColumns ? undefined : 'The workbook has no table named Data, which Business Central fills with the dataset.'
    };
}
