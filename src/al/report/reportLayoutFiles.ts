export type LayoutType = 'rdlc' | 'word' | 'other';

export interface LayoutFile {
    /** Path as written in the AL file, e.g. "./src/report/SalesInvoice.rdlc" */
    path: string;
    /** File name without folders */
    fileName: string;
    type: LayoutType;
}

export interface LayoutCopyPair {
    source: string;
    target: string;
    type: LayoutType;
}

function getFileName(filePath: string): string {
    return filePath.split(/[\\/]/).pop() || '';
}

function getExtension(fileName: string): string {
    const dotIndex = fileName.lastIndexOf('.');
    return dotIndex > 0 ? fileName.substring(dotIndex) : '';
}

function getLayoutType(fileName: string): LayoutType {
    switch (getExtension(fileName).toLowerCase()) {
        case '.rdl':
        case '.rdlc':
            return 'rdlc';
        case '.doc':
        case '.docx':
            return 'word';
        default:
            return 'other';
    }
}

// RDLC layouts are referenced as .rdl or .rdlc, both mean the same file
function isSameLayoutFile(fileName1: string, fileName2: string): boolean {
    const normalize = (name: string) => name.toLowerCase().replace(/\.rdlc?$/, '.rdlc');
    return normalize(fileName1) === normalize(fileName2);
}

function getRenderingSection(reportContent: string): string {
    const start = /\brendering\s*\{/i.exec(reportContent);
    if (!start) {
        return '';
    }

    const bodyStart = start.index + start[0].length;
    let depth = 1;
    for (let i = bodyStart; i < reportContent.length; i++) {
        if (reportContent[i] === '{') {
            depth++;
        } else if (reportContent[i] === '}' && --depth === 0) {
            return reportContent.substring(bodyStart, i);
        }
    }
    return reportContent.substring(bodyStart);
}

/**
 * Finds all layout files a report refers to:
 * the RDLCLayout, WordLayout and ExcelLayout properties and the LayoutFile of each rendering layout.
 */
export function extractLayoutFiles(reportContent: string): LayoutFile[] {
    const paths: string[] = [];
    let match: RegExpExecArray | null;

    const propertyRegex = /\b(?:RDLCLayout|WordLayout|ExcelLayout)\s*=\s*'([^']+)'/gi;
    while ((match = propertyRegex.exec(reportContent)) !== null) {
        paths.push(match[1].trim());
    }

    // The layout name can contain brackets when it is quoted, e.g. layout("Purchase Order (RDLC)")
    const layoutFileRegex = /\blayout\s*\(\s*(?:"[^"]*"|[^)]*)\s*\)\s*\{[^}]*?\bLayoutFile\s*=\s*'([^']+)'/gi;
    const renderingSection = getRenderingSection(reportContent);
    while ((match = layoutFileRegex.exec(renderingSection)) !== null) {
        paths.push(match[1].trim());
    }

    return paths
        .filter((layoutPath, index) => paths.indexOf(layoutPath) === index)
        .map(layoutPath => {
            const fileName = getFileName(layoutPath);
            return { path: layoutPath, fileName, type: getLayoutType(fileName) };
        });
}

/**
 * Plans the file names of the copied layouts. The first RDLC and Word layout get the name of the new report,
 * further layouts keep a telling suffix of the original (Themable, Email, Blue) or are numbered.
 */
export function buildLayoutCopyPairs(layoutFiles: LayoutFile[], targetFileName: string): LayoutCopyPair[] {
    const pairs: LayoutCopyPair[] = [];
    const counters: { [type: string]: number } = { rdlc: 0, word: 0, other: 0 };

    for (const layoutFile of layoutFiles) {
        if (pairs.some(pair => isSameLayoutFile(pair.source, layoutFile.fileName))) {
            continue;
        }

        const count = counters[layoutFile.type]++;
        const extension = layoutFile.type === 'rdlc' ? '.rdlc' : getExtension(layoutFile.fileName);
        let suffix = count === 0 ? '' : `_${count}`;
        if (count > 0 && layoutFile.type === 'word') {
            const knownSuffix = ['Themable', 'Email', 'Blue'].find(s => layoutFile.fileName.toLowerCase().includes(s.toLowerCase()));
            suffix = knownSuffix || suffix;
        }

        pairs.push({ source: layoutFile.fileName, target: `${targetFileName}${suffix}${extension}`, type: layoutFile.type });
    }

    return pairs;
}

/**
 * Points the layout properties of a copied report to the copied layout files.
 * @param layoutFolder Folder of the copied layouts as used in AL, e.g. "./src/report/"
 */
export function updateLayoutReferences(reportContent: string, layoutFolder: string, pairs: LayoutCopyPair[]): string {
    return reportContent.replace(/\b(RDLCLayout|WordLayout|ExcelLayout|LayoutFile)(\s*=\s*)'([^']+)'/gi, (original, property, assignment, layoutPath) => {
        const pair = pairs.find(p => isSameLayoutFile(p.source, getFileName(layoutPath)));
        return pair ? `${property}${assignment}'${layoutFolder}${pair.target}'` : original;
    });
}

/**
 * Gives a copied report its new ID and name and adds a comment that names the original report.
 * @param newId 0 keeps the original ID
 */
export function prepareCopiedReport(reportContent: string, newId: number, newName: string, originalName: string): string {
    const declaration = /^(\s*report\s+)(\d+)(\s+)("[^"]+"|\w+)/im.exec(reportContent);
    if (!declaration) {
        return reportContent;
    }

    const originalId = declaration[2];
    const id = newId !== 0 ? String(newId) : originalId;
    const name = newName !== originalName ? `"${newName}"` : declaration[4];
    const declarationEnd = declaration.index + declaration[0].length;
    let result = reportContent.substring(0, declaration.index)
        + `${declaration[1]}${id}${declaration[3]}${name}`
        + reportContent.substring(declarationEnd);

    const eol = reportContent.includes('\r\n') ? '\r\n' : '\n';
    const bodyStart = result.indexOf('{', declaration.index);
    const lineEnd = bodyStart === -1 ? -1 : result.indexOf('\n', bodyStart);
    if (lineEnd !== -1) {
        result = result.substring(0, lineEnd + 1)
            + `    // Copied from report ${originalId}: "${originalName}"${eol}`
            + result.substring(lineEnd + 1);
    }
    return result;
}
