import * as fs from 'fs';
import * as path from 'path';
import * as FolderHelper from '../../files/folderHelper';
import { extractLayoutFiles } from './reportLayoutFiles';

export module RdlcFileLocator {
    /**
     * Returns the RDLC layout paths exactly as they are written in the AL file,
     * from the RDLCLayout property and from the rendering layouts. Word and Excel layouts are left out.
     */
    export function extractLayoutPaths(content: string): string[] {
        return extractLayoutFiles(content)
            .filter(layout => layout.type === 'rdlc')
            .map(layout => layout.path);
    }

    /**
     * Returns the absolute paths of the RDLC layouts of an AL report file.
     */
    export function parseALFileForRDLCLayouts(content: string, alFilePath: string): string[] {
        const projectPath = findAppRoot(alFilePath) || FolderHelper.getActiveWorkspacePath();
        return extractLayoutPaths(content).map(layoutPath => resolveLayoutPath(layoutPath, alFilePath, projectPath));
    }

    /**
     * Returns the folder of the AL project a file belongs to: the closest parent folder with an app.json.
     * Layout paths in AL are relative to this folder.
     */
    export function findAppRoot(filePath: string): string | undefined {
        let folder = path.dirname(filePath);
        while (true) {
            if (fs.existsSync(path.join(folder, 'app.json'))) {
                return folder;
            }
            const parent = path.dirname(folder);
            if (parent === folder) {
                return undefined;
            }
            folder = parent;
        }
    }

    /**
     * Finds the layout file on disk. Layout paths are usually relative to the root of the AL project,
     * but paths relative to the AL file and absolute paths are accepted as well.
     * If the file does not exist, the expected location is returned so that messages can name it.
     */
    export function resolveLayoutPath(layoutPath: string, alFilePath: string, workspacePath: string): string {
        const cleanPath = layoutPath.replace(/\\/g, '/');
        const alFileDir = path.dirname(alFilePath);
        const withOtherExtension = /\.rdlc$/i.test(cleanPath) ? cleanPath.replace(/\.rdlc$/i, '.rdl') : cleanPath.replace(/\.rdl$/i, '.rdlc');

        const candidates: string[] = [];
        if (workspacePath) {
            candidates.push(path.join(workspacePath, cleanPath));
        }
        candidates.push(path.join(alFileDir, cleanPath));
        if (path.isAbsolute(cleanPath)) {
            candidates.push(cleanPath);
        }
        if (workspacePath) {
            candidates.push(path.join(workspacePath, withOtherExtension));
        }

        const existingPath = candidates.find(candidate => fs.existsSync(candidate));
        return path.normalize(existingPath || candidates[0]);
    }
}
