import { StringFunctions } from '../additional/stringFunctions';

// Business Central adds a "<name>Format" field to the layout dataset for every decimal column
const FORMAT_SUFFIX = 'format';

const COLUMN_REGEX_SOURCE = '^([ \\t]*)column\\s*\\(\\s*([^;]+?)\\s*;[\\s\\S]*?\\)\\s*\\{[\\s\\S]*?\\}';

function getEol(content: string): string {
    return content.includes('\r\n') ? '\r\n' : '\n';
}

/**
 * Returns the names of all dataset fields that an RDL layout refers to (Fields!Name), without duplicates.
 */
export function extractUsedFieldNames(rdlContent: string): string[] {
    const names = new Map<string, string>();
    const fieldRegex = /Fields!([A-Za-z0-9_]+)/g;
    let match: RegExpExecArray | null;

    while ((match = fieldRegex.exec(rdlContent)) !== null) {
        if (!names.has(match[1].toLowerCase())) {
            names.set(match[1].toLowerCase(), match[1]);
        }
    }
    return Array.from(names.values());
}

/**
 * Returns the names of all dataset columns of an AL report or report extension.
 * Like in the removal of columns, a column has to start in its own line.
 */
export function extractDatasetColumnNames(alContent: string): string[] {
    const names: string[] = [];
    const columnRegex = /^[ \t]*column\s*\(\s*([^;]+?)\s*;/gim;
    let match: RegExpExecArray | null;

    while ((match = columnRegex.exec(alContent)) !== null) {
        names.push(match[1]);
    }
    return names;
}

/**
 * Returns the names of all dataitems of an AL report or report extension.
 */
export function extractDataItemNames(alContent: string): string[] {
    const names: string[] = [];
    const dataItemRegex = /^[ \t]*dataitem\s*\(\s*([^;]+?)\s*;/gim;
    let match: RegExpExecArray | null;

    while ((match = dataItemRegex.exec(alContent)) !== null) {
        names.push(match[1]);
    }
    return names;
}

/**
 * Compares the dataset columns of the AL report with the fields used in the layout.
 * unused: columns the layout never refers to. missing: fields the layout refers to but AL does not define.
 */
export function findDatasetDifferences(columnNames: string[], usedFieldNames: string[]): { unused: string[]; missing: string[] } {
    const used = new Set(usedFieldNames.map(name => name.toLowerCase()));
    const defined = new Set(columnNames.map(name => name.toLowerCase()));

    const unused = columnNames.filter(name => !used.has(name.toLowerCase()) && !used.has(name.toLowerCase() + FORMAT_SUFFIX));
    const missing = usedFieldNames.filter(name => {
        const lowerName = name.toLowerCase();
        const isFormatField = lowerName.endsWith(FORMAT_SUFFIX) && defined.has(lowerName.slice(0, -FORMAT_SUFFIX.length));
        return !defined.has(lowerName) && !isFormatField;
    });

    return { unused, missing };
}

/**
 * Removes the given columns, including their lines, from the dataset of an AL report.
 */
export function removeDatasetColumns(alContent: string, columnNames: string[]): { content: string; removed: string[] } {
    const namesToRemove = new Set(columnNames.map(name => name.toLowerCase()));
    const removed: string[] = [];

    const content = alContent.replace(new RegExp(COLUMN_REGEX_SOURCE + '[ \\t]*\\r?\\n?', 'gim'), (column, _indent, name) => {
        if (!namesToRemove.has(String(name).toLowerCase())) {
            return column;
        }
        removed.push(name);
        return '';
    });

    return { content, removed };
}

/**
 * Adds columns after the last column of the dataset, or at the start of the last dataitem if there is no column yet.
 * The new columns use their own name as source and have to be completed by the developer.
 * @returns undefined if the report has no dataitem to add columns to
 */
export function addDatasetColumns(alContent: string, fieldNames: string[]): string | undefined {
    const eol = getEol(alContent);
    let insertPosition: number;
    let indentation: string;

    const lastColumn = findLastMatch(new RegExp(COLUMN_REGEX_SOURCE, 'gim'), alContent);
    if (lastColumn) {
        insertPosition = lastColumn.index + lastColumn[0].length;
        indentation = lastColumn[1];
    } else {
        const lastDataitem = findLastMatch(/^([ \t]*)(?:dataitem|add|addfirst|addlast|addafter|addbefore)\s*\([^)]*\)\s*\{/gim, alContent);
        if (!lastDataitem) {
            return undefined;
        }
        insertPosition = lastDataitem.index + lastDataitem[0].length;
        indentation = lastDataitem[1] + '    ';
    }

    const columns = fieldNames
        .map(name => `${eol}${indentation}column(${name}; ${name})${eol}${indentation}{${eol}${indentation}}`)
        .join('');
    return alContent.substring(0, insertPosition) + columns + alContent.substring(insertPosition);
}

/**
 * Renames a column in the dataset of an AL report. Its source expression stays unchanged.
 * @returns undefined if the dataset has no such column. oldName is the name as it is written in AL.
 */
export function renameDatasetColumn(alContent: string, oldName: string, newName: string): { content: string; oldName: string } | undefined {
    const declaration = new RegExp(`^([ \\t]*column\\s*\\(\\s*)(${StringFunctions.escapeRegExp(oldName)})\\s*;`, 'im').exec(alContent);
    if (!declaration) {
        return undefined;
    }
    const nameStart = declaration.index + declaration[1].length;
    return {
        content: alContent.substring(0, nameStart) + newName + alContent.substring(nameStart + declaration[2].length),
        oldName: declaration[2]
    };
}

function findLastMatch(regex: RegExp, text: string): RegExpExecArray | undefined {
    let lastMatch: RegExpExecArray | undefined;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
        lastMatch = match;
    }
    return lastMatch;
}
