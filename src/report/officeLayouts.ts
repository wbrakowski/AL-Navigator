import * as AdmZip from 'adm-zip';
import { StringFunctions } from '../additional/stringFunctions';

// Word and Excel layouts are ZIP archives of XML files. The functions in this file read and change
// them in memory and do not use the vscode API.

export interface WordField {
    /** Path of the field in the data of the report, e.g. "/Header/Line/Description_Line" */
    path: string;
    /** The last part of the path: the name of a column or, for a repeater, of a dataitem */
    name: string;
    /** Where the field is placed: document, header1, footer2, ... */
    part: string;
    /** A repeating section: its content is repeated for every record of a dataitem */
    repeater: boolean;
}

export interface WordLayout {
    fields: WordField[];
}

export interface ExcelTable {
    name: string;
    columns: string[];
}

export interface ExcelPivotTable {
    name: string;
    rows: string[];
    columns: string[];
    filters: string[];
    values: string[];
}

export interface ExcelLayout {
    sheets: string[];
    /** The columns of the table "Data", which Business Central fills with the dataset. undefined if the workbook has no such table. */
    dataColumns: string[] | undefined;
    /** The other tables of the workbook */
    tables: ExcelTable[];
    pivotTables: ExcelPivotTable[];
}

const WORD_PARTS = /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/i;
const WORD_DATA_ROOT = 'NavWordReportXmlPart';
// Sections of the report data that do not come from the dataset
const WORD_SECTIONS_WITHOUT_COLUMNS = ['labels', 'bcreportinformation'];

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

function readEntry(zip: AdmZip, entryName: string): string | undefined {
    const entry = zip.getEntries().find(candidate => candidate.entryName.toLowerCase() === entryName.toLowerCase());
    return entry ? entry.getData().toString('utf8') : undefined;
}

// ============================================================================
// Word
// ============================================================================

/**
 * Lists the fields of the report data that a Word layout is bound to, in the document, its headers and footers.
 */
export function readWordLayout(data: Buffer): WordLayout {
    const fields: WordField[] = [];
    for (const entry of new AdmZip(data).getEntries()) {
        if (!WORD_PARTS.test(entry.entryName)) {
            continue;
        }
        const part = entry.entryName.replace(/^word\/|\.xml$/gi, '');
        // Content controls are bound with w:dataBinding, repeating sections with w15:dataBinding
        for (const binding of matchAll(/<(w|w15):dataBinding\b[^>]*\bw:xpath="([^"]*)"/g, entry.getData().toString('utf8'))) {
            const segments = binding[2].split('/').filter(segment => segment !== '').map(segment => segment.replace(/^[^:]*:/, '').replace(/\[\d+\]$/, ''));
            if (segments[0] !== WORD_DATA_ROOT || segments.length < 2) {
                continue;
            }
            fields.push({
                path: '/' + segments.slice(1).join('/'),
                name: segments[segments.length - 1],
                part,
                repeater: binding[1] === 'w15'
            });
        }
    }
    return { fields };
}

/**
 * Returns the names of the columns and dataitems of the dataset that a Word layout uses, without duplicates.
 * Labels and the report information are not part of the dataset and are left out.
 */
export function getWordDatasetFields(layout: WordLayout): { name: string; uses: number }[] {
    const fields = new Map<string, { name: string; uses: number }>();
    for (const field of layout.fields) {
        const section = field.path.split('/')[1].toLowerCase();
        if (WORD_SECTIONS_WITHOUT_COLUMNS.includes(section)) {
            continue;
        }
        const known = fields.get(field.name.toLowerCase());
        if (known) {
            known.uses++;
        } else {
            fields.set(field.name.toLowerCase(), { name: field.name, uses: 1 });
        }
    }
    return Array.from(fields.values());
}

// The XML files of a document are stored as UTF-8, the description of the report data often as UTF-16
function decodeXmlFile(data: Buffer): { text: string; encode: (text: string) => Buffer } {
    const bom = data.subarray(0, 2);
    if (bom.length === 2 && bom[0] === 0xFF && bom[1] === 0xFE) {
        return { text: data.toString('utf16le', 2), encode: text => Buffer.concat([bom, Buffer.from(text, 'utf16le')]) };
    }
    if (bom.length === 2 && bom[0] === 0xFE && bom[1] === 0xFF && data.length % 2 === 0) {
        return {
            text: Buffer.from(data.subarray(2)).swap16().toString('utf16le'),
            encode: text => Buffer.concat([bom, Buffer.from(text, 'utf16le').swap16()])
        };
    }
    return { text: data.toString('utf8'), encode: text => Buffer.from(text, 'utf8') };
}

/**
 * Renames a column in a Word layout: in the bindings, titles and shown texts of its content controls
 * and in the description of the report data that is stored in the document.
 * A layout that still shows the old name for a control that is already bound to the new name is completed.
 * @returns undefined if the layout does not use the column
 */
export function renameFieldInWordLayout(data: Buffer, oldName: string, newName: string): Buffer | undefined {
    const zip = new AdmZip(data);
    const name = StringFunctions.escapeRegExp(oldName);
    // The last part of a binding path, e.g. .../ns0:Header[1]/ns0:DocumentNo[1]
    const binding = new RegExp(`(\\bw:xpath="[^"]*/(?:[A-Za-z0-9_]+:)?)${name}((?:\\[\\d+\\])?")`, 'g');
    // The title of a content control, e.g. "#Nav: /Header/DocumentNo"
    const title = new RegExp(`(<w:alias w:val="#Nav: [^"]*/)${name}(")`, 'g');
    // A content control that is bound to the new name, up to the end of its content
    const renamedControl = new RegExp(`<w:dataBinding\\b[^>]*\\bw:xpath="[^"]*/(?:[A-Za-z0-9_]+:)?${StringFunctions.escapeRegExp(newName)}(?:\\[\\d+\\])?"[\\s\\S]*?</w:sdtContent>`, 'g');
    // In the layout, a control shows the name of its column until the report runs
    const shownText = new RegExp(`(<w:t(?:\\s[^>]*)?>)${name}(</w:t>)`, 'g');
    const element = new RegExp(`<${name}>([^<]*)</${name}>`, 'g');
    const emptyElement = new RegExp(`<${name}(\\s*/>)`, 'g');
    let changed = false;

    for (const entry of zip.getEntries()) {
        const isDocumentPart = /^word\/.*\.xml$/i.test(entry.entryName);
        if (!isDocumentPart && !/^customxml\/item\d*\.xml$/i.test(entry.entryName)) {
            continue;
        }
        const file = decodeXmlFile(entry.getData());
        let renamed: string;
        if (isDocumentPart) {
            renamed = file.text
                .replace(binding, `$1${newName}$2`)
                .replace(title, `$1${newName}$2`)
                .replace(renamedControl, control => control.replace(shownText, `$1${newName}$2`));
        } else if (file.text.includes(`<${WORD_DATA_ROOT}`)) {
            // The sample value of a column is its name
            renamed = file.text
                .replace(element, (_, value) => `<${newName}>${value === oldName ? newName : value}</${newName}>`)
                .replace(emptyElement, `<${newName}$1`);
        } else {
            continue;
        }
        if (renamed !== file.text) {
            zip.updateFile(entry, file.encode(renamed));
            changed = true;
        }
    }
    return changed ? zip.toBuffer() : undefined;
}

// ============================================================================
// Excel
// ============================================================================

function readAttribute(element: string, attribute: string): string | undefined {
    const match = new RegExp(`\\s${attribute}="([^"]*)"`).exec(element);
    return match ? decodeXml(match[1]) : undefined;
}

/**
 * Describes an Excel layout: its sheets, the columns of its table "Data" and its other tables and pivot tables.
 */
export function readExcelLayout(data: Buffer): ExcelLayout {
    const zip = new AdmZip(data);
    const workbook = readEntry(zip, 'xl/workbook.xml') || '';
    const sheets = matchAll(/<sheet\b[^>]*>/g, workbook).map(sheet => readAttribute(sheet[0], 'name')).filter(name => !!name);

    const tables: ExcelTable[] = [];
    let dataColumns: string[] | undefined;
    const pivotTables: ExcelPivotTable[] = [];

    for (const entry of zip.getEntries()) {
        if (/^xl\/tables\/table\d+\.xml$/i.test(entry.entryName)) {
            const xml = entry.getData().toString('utf8');
            const name = readAttribute((/<table\b[^>]*>/.exec(xml) || [''])[0], 'name') || '';
            const columns = matchAll(/<tableColumn\b[^>]*>/g, xml).map(column => readAttribute(column[0], 'name')).filter(column => !!column);
            if (name.toLowerCase() === 'data') {
                dataColumns = columns;
            } else {
                tables.push({ name, columns });
            }
        } else if (/^xl\/pivotTables\/pivotTable\d+\.xml$/i.test(entry.entryName)) {
            pivotTables.push(readPivotTable(zip, entry.entryName, entry.getData().toString('utf8')));
        }
    }

    tables.sort((a, b) => a.name.localeCompare(b.name));
    pivotTables.sort((a, b) => a.name.localeCompare(b.name));
    return { sheets, dataColumns, tables, pivotTables };
}

function readPivotTable(zip: AdmZip, entryName: string, xml: string): ExcelPivotTable {
    // The names of the fields are stored in the cache of the pivot table
    const relations = readEntry(zip, entryName.replace(/([^/]+)$/, '_rels/$1.rels')) || '';
    const cacheTarget = (/Target="([^"]*pivotCacheDefinition\d+\.xml)"/.exec(relations) || [])[1];
    const cache = cacheTarget ? readEntry(zip, 'xl/pivotCache/' + cacheTarget.split('/').pop()) || '' : '';
    const fieldNames = matchAll(/<cacheField\b[^>]*>/g, cache).map(field => readAttribute(field[0], 'name') || '');

    const pivotTable: ExcelPivotTable = {
        name: readAttribute((/<pivotTableDefinition\b[^>]*>/.exec(xml) || [''])[0], 'name') || '',
        rows: [],
        columns: [],
        filters: [],
        values: []
    };
    matchAll(/<pivotField\b[^>]*>/g, xml).forEach((field, index) => {
        const fieldName = fieldNames[index] || `field ${index + 1}`;
        const axis = readAttribute(field[0], 'axis');
        if (axis === 'axisRow') {
            pivotTable.rows.push(fieldName);
        } else if (axis === 'axisCol') {
            pivotTable.columns.push(fieldName);
        } else if (axis === 'axisPage') {
            pivotTable.filters.push(fieldName);
        }
        if (readAttribute(field[0], 'dataField') === '1') {
            pivotTable.values.push(fieldName);
        }
    });
    return pivotTable;
}
