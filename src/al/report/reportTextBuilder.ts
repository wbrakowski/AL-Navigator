export module reportTextBuilder {

    /**
     * Builds the content of a new report extension file.
     * @param layoutFolder Folder of the layout files as used in AL, e.g. "./src/report/"
     */
    export function getReportExtensionFileContent(reportName: string, objectName: string, objectId: number, rdlcFileName: string, wordFileName: string, layoutFolder: string): string {
        const lines = [
            `reportextension ${objectId} "${objectName}" extends "${reportName}"`,
            '{'
        ];
        if (rdlcFileName !== '') {
            lines.push(`    RDLCLayout = '${layoutFolder}${rdlcFileName}';`);
        }
        if (wordFileName !== '') {
            lines.push(`    WordLayout = '${layoutFolder}${wordFileName}';`);
        }
        if (rdlcFileName !== '' || wordFileName !== '') {
            lines.push('');
        }
        lines.push('    dataset', '    {', '    }', '}', '');

        return lines.join('\n');
    }
}
