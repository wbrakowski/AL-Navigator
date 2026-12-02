/**
 * Checks if AL content declares a report or a report extension
 */
export function isReportObject(alContent: string): boolean {
    return /^\s*(report|reportextension)\s+\d+/mi.test(alContent);
}

/**
 * Checks if a report has no layout: ProcessingOnly = true or no layout property and no rendering section
 */
export function isProcessingOnlyReport(alContent: string): boolean {
    if (/\bProcessingOnly\s*=\s*true/i.test(alContent)) {
        return true;
    }
    return !/\brendering\s*\{/i.test(alContent) && !/\b(RDLCLayout|WordLayout|ExcelLayout)\s*=/i.test(alContent);
}

/**
 * Returns the name of the extended report, e.g. "Base" for: reportextension 50100 "My Ext" extends "Base"
 * @returns undefined if the content is not a report extension
 */
export function getBaseReportName(alContent: string): string | undefined {
    const match = /^\s*reportextension\s+\d+\s+(?:"[^"]*"|\w+)\s+extends\s+(?:"([^"]*)"|(\w+))/mi.exec(alContent);
    return match ? match[1] || match[2] : undefined;
}
