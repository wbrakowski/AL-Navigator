import * as fs from 'fs';
import * as path from 'path';
import { AppPackage, AppPackageEntry, openAppPackage } from './appPackage';
import { scanPagesAndReports } from '../json/alObjectScanner';
import { log } from '../additional/console';

/**
 * Represents a report found in an app package
 */
export interface ReportInfo {
    id: number;
    name: string;
    caption?: string;
    appName: string;
    appFilePath: string;
    /** Path of the report's .al file inside the app package */
    entryName: string;
}

/**
 * Lists the reports of all .app files in a package cache folder, sorted by ID.
 * Only apps that include their source code can be read.
 */
export function getAllReportsFromAppFiles(alpackagesFolderPath: string): ReportInfo[] {
    const reports: ReportInfo[] = [];

    for (const appFile of fs.readdirSync(alpackagesFolderPath).filter(file => file.endsWith('.app'))) {
        const appFilePath = path.join(alpackagesFolderPath, appFile);
        try {
            for (const entry of openAppPackage(appFilePath).getEntries()) {
                if (!entry.entryName.endsWith('.al')) {
                    continue;
                }
                for (const report of scanPagesAndReports(entry.getData().toString('utf-8'), appFile, ['report'])) {
                    reports.push({
                        id: report.id,
                        name: report.name,
                        caption: report.caption,
                        appName: appFile,
                        appFilePath,
                        entryName: entry.entryName
                    });
                }
            }
        } catch (error) {
            log(`Skipping ${appFile}: ${error.message}`);
        }
    }

    return reports.sort((a, b) => a.id - b.id);
}

/**
 * Finds a file in an app package by its file name, ignoring folders and case.
 * RDLC layouts are stored as .rdl or .rdlc, so both extensions are accepted for them.
 */
export function findPackageEntryByFileName(appPackage: AppPackage, fileName: string): AppPackageEntry | undefined {
    const normalize = (name: string) => name.toLowerCase().replace(/\.rdlc?$/, '.rdlc');
    const searchName = normalize(fileName);
    return appPackage.getEntries().find(entry => normalize(decodeEntryFileName(entry.entryName)) === searchName);
}

// Entry names can be URI encoded, e.g. "Sales%20Invoice.rdlc"
function decodeEntryFileName(entryName: string): string {
    const fileName = entryName.split('/').pop() || '';
    try {
        return decodeURIComponent(fileName);
    } catch (error) {
        return fileName;
    }
}

/**
 * Writes a file unless it already exists.
 * @returns true if the file was written
 */
export function writeFileIfMissing(filePath: string, data: Buffer | string): boolean {
    if (fs.existsSync(filePath)) {
        return false;
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, data);
    return true;
}
