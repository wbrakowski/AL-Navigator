import * as jsonc from 'jsonc-parser';

export interface LaunchJson {
    configurations?: any[];
    [key: string]: any;
}

/**
 * Parses launch.json content that may contain comments and trailing commas.
 * Throws an error with line, column and context when the content cannot be used.
 */
export function parseLaunchJson(content: string): LaunchJson {
    const parseErrors: jsonc.ParseError[] = [];
    const result = jsonc.parse(content, parseErrors, { allowTrailingComma: true });

    // A usable configuration list is good enough, even with minor syntax issues
    if (result && Array.isArray(result.configurations) && result.configurations.length > 0) {
        return result;
    }

    if (parseErrors.length > 0) {
        const errorMessages = parseErrors.map(err => {
            const linesBefore = content.substring(0, err.offset).split('\n');
            const line = linesBefore.length;
            const column = linesBefore[linesBefore.length - 1].length + 1;
            const before = content.substring(Math.max(0, err.offset - 40), err.offset);
            const at = content.substring(err.offset, err.offset + 1);
            const after = content.substring(err.offset + 1, Math.min(content.length, err.offset + 40));
            const context = `${before}>>>${at}<<<${after}`.replace(/\n/g, '\\n').replace(/\r/g, '');
            return `Line ${line}, Column ${column}: ${jsonc.printParseErrorCode(err.error)}\nContext: "${context}"`;
        }).join('\n\n');

        throw new Error(`Failed to parse launch.json:\n${errorMessages}\n\nPlease check your launch.json file for syntax errors (missing values, trailing commas in wrong places, etc.).`);
    }

    return result || {};
}

/**
 * Sets startupObjectId and startupObjectType in the given configurations.
 * Comments and the formatting of all other content are preserved.
 */
export function setStartupObject(content: string, configIndices: number[], objectId: number, objectType: string): string {
    const formattingOptions: jsonc.FormattingOptions = {
        tabSize: 4,
        insertSpaces: !/^\t/m.test(content),
        eol: content.includes('\r\n') ? '\r\n' : '\n'
    };

    let result = content;
    for (const index of configIndices) {
        // Each edit is computed on the result of the previous one to avoid overlapping edits
        result = jsonc.applyEdits(result, jsonc.modify(result, ['configurations', index, 'startupObjectId'], objectId, { formattingOptions }));
        result = jsonc.applyEdits(result, jsonc.modify(result, ['configurations', index, 'startupObjectType'], objectType, { formattingOptions }));
    }
    return result;
}

/**
 * Returns the first startup object found in the launch configurations.
 */
export function getStartupObject(launchJson: LaunchJson): { id: number; type: string } | undefined {
    for (const config of launchJson.configurations || []) {
        if (config && config.startupObjectId) {
            return { id: config.startupObjectId, type: config.startupObjectType || 'Page' };
        }
    }
    return undefined;
}
