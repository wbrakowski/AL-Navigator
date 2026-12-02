import * as fs from 'fs';
import { StringFunctions } from '../../additional/stringFunctions';
import { renameFieldInWordLayout } from '../../report/officeLayouts';

export module variableSync {
    /**
     * Renames a dataset field in RDL content: the field definition, its data field and all Fields! references.
     * The "<name>Format" field that Business Central adds for decimal columns is renamed along with it.
     * Other fields that merely start with the same name are left untouched.
     */
    export function renameFieldInRdl(rdlContent: string, oldName: string, newName: string): string {
        const name = StringFunctions.escapeRegExp(oldName);
        return rdlContent
            .replace(new RegExp(`(<Field\\s+Name=")${name}(Format)?(")`, 'g'), `$1${newName}$2$3`)
            .replace(new RegExp(`(<DataField>)${name}(Format)?(</DataField>)`, 'g'), `$1${newName}$2$3`)
            .replace(new RegExp(`(Fields!)${name}(Format)?(?![A-Za-z0-9_])`, 'g'), `$1${newName}$2`);
    }

    /**
     * Renames a dataset field in the given RDLC layout files.
     * @returns The layout files that were changed
     */
    export function renameFieldInRdlFiles(rdlcFilePaths: string[], oldName: string, newName: string): string[] {
        const updatedFiles: string[] = [];
        for (const rdlcFilePath of rdlcFilePaths) {
            if (!fs.existsSync(rdlcFilePath)) {
                continue;
            }
            const rdlContent = fs.readFileSync(rdlcFilePath, 'utf8');
            const updatedContent = renameFieldInRdl(rdlContent, oldName, newName);
            if (updatedContent !== rdlContent) {
                fs.writeFileSync(rdlcFilePath, updatedContent, 'utf8');
                updatedFiles.push(rdlcFilePath);
            }
        }
        return updatedFiles;
    }

    /**
     * Renames a column in the given Word layout files.
     * @returns The layout files that were changed
     */
    export function renameFieldInWordFiles(wordFilePaths: string[], oldName: string, newName: string): string[] {
        const updatedFiles: string[] = [];
        for (const wordFilePath of wordFilePaths) {
            if (!fs.existsSync(wordFilePath)) {
                continue;
            }
            const updatedLayout = renameFieldInWordLayout(fs.readFileSync(wordFilePath), oldName, newName);
            if (updatedLayout) {
                fs.writeFileSync(wordFilePath, updatedLayout);
                updatedFiles.push(wordFilePath);
            }
        }
        return updatedFiles;
    }
}
