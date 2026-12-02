import * as fs from 'fs';
import * as AdmZip from 'adm-zip';

const APP_HEADER_SIZE = 40;

export interface AppPackageEntry {
    entryName: string;
    getData(): Buffer;
}

export interface AppPackage {
    getEntries(): AppPackageEntry[];
}

/**
 * Removes the NAVX header that precedes the ZIP data in a .app file.
 */
export function stripAppHeader(data: Buffer): Buffer {
    const isPlainZip = data.length >= 2 && data[0] === 0x50 && data[1] === 0x4b;
    return isPlainZip ? data : data.subarray(APP_HEADER_SIZE);
}

/**
 * Opens a .app file as a ZIP archive in memory, without writing temporary files.
 */
export function openAppPackage(appFilePath: string): AppPackage {
    return new AdmZip(stripAppHeader(fs.readFileSync(appFilePath)));
}
