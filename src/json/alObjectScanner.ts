export interface ScannedObject {
    id: number;
    name: string;
    type: string;
    appName: string;
    caption?: string;
}

const CAPTION_SEARCH_LENGTH = 2000;

/**
 * Finds page and report declarations in AL source text, with their object level Caption.
 * Captions marked with Locked = true are technical names and are ignored.
 */
export function scanPagesAndReports(content: string, appName: string, allowedTypes: string[] = ['page', 'report']): ScannedObject[] {
    const objects: ScannedObject[] = [];
    const declarationRegex = /^\s*(page|report)\s+(\d+)\s+(?:"([^"]+)"|(\w+))/gim;
    let match: RegExpExecArray | null;

    while ((match = declarationRegex.exec(content)) !== null) {
        const type = match[1].toLowerCase();
        const id = parseInt(match[2], 10);
        const name = match[3] || match[4];
        if (!allowedTypes.includes(type) || isNaN(id) || !name) {
            continue;
        }

        const searchStart = match.index + match[0].length;
        objects.push({
            id,
            name,
            type: capitalize(type),
            appName,
            caption: findObjectCaption(content.substring(searchStart, searchStart + CAPTION_SEARCH_LENGTH))
        });
    }

    return objects;
}

/**
 * Object properties are placed before the first nested block, so the search ends there.
 * This keeps field or action captions from being mistaken for the object caption.
 */
function findObjectCaption(textAfterDeclaration: string): string | undefined {
    const objectStart = textAfterDeclaration.indexOf('{');
    if (objectStart === -1) {
        return undefined;
    }
    const nestedBlockStart = textAfterDeclaration.indexOf('{', objectStart + 1);
    const propertyArea = textAfterDeclaration.substring(objectStart + 1, nestedBlockStart === -1 ? undefined : nestedBlockStart);

    const captionMatch = /\bCaption\s*=\s*'((?:[^']|'')*)'([^;]*)/i.exec(propertyArea);
    if (!captionMatch || !captionMatch[1] || /\bLocked\s*=\s*true/i.test(captionMatch[2])) {
        return undefined;
    }
    return captionMatch[1].replace(/''/g, "'");
}

export function capitalize(text: string): string {
    return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Compares dotted version numbers like "27.0.38460.40242".
 */
export function compareVersions(version1: string, version2: string): number {
    const parts1 = version1.split('.').map(p => parseInt(p, 10) || 0);
    const parts2 = version2.split('.').map(p => parseInt(p, 10) || 0);

    for (let i = 0; i < Math.max(parts1.length, parts2.length); i++) {
        const difference = (parts1[i] || 0) - (parts2[i] || 0);
        if (difference !== 0) {
            return difference > 0 ? 1 : -1;
        }
    }
    return 0;
}

/**
 * Selects the .app files to read: the latest version of each app, without the workspace app itself.
 * File names are expected as "Publisher_App Name_Version.app".
 */
export function selectLatestAppFiles(appFiles: string[], workspaceAppName?: string): string[] {
    const latestByApp = new Map<string, { file: string; version: string }>();

    for (const file of appFiles) {
        const parts = file.replace(/\.app$/i, '').split('_');
        if (parts.length < 3) {
            continue;
        }
        const version = parts[parts.length - 1];
        const appName = parts.slice(1, -1).join('_');
        if (workspaceAppName && appName === workspaceAppName) {
            continue;
        }

        const latest = latestByApp.get(appName);
        if (!latest || compareVersions(version, latest.version) > 0) {
            latestByApp.set(appName, { file, version });
        }
    }

    return Array.from(latestByApp.values()).map(app => app.file);
}
