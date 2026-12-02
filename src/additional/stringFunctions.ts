export module StringFunctions {
    export function getNoOfLeftSpaces(text: string): number {
        return text.search(/\S|$/);
    }

    export function titleCaseWord(word: string) {
        if (!word) {
            return word;
        }
        return word[0].toUpperCase() + word.substr(1).toLowerCase();
    }

    /**
     * Removes a prefix and/or a suffix from a variable name.
     * @param ignorePrefix Prefix in upper case, empty to keep the start of the name
     * @param ignoreSuffix Suffix in upper case, empty to keep the end of the name
     */
    export function removePrefixAndSuffixFromVariableName(varname: string, ignorePrefix: string, ignoreSuffix: string): string {
        if (ignorePrefix !== '' && varname.toUpperCase().startsWith(ignorePrefix)) {
            varname = varname.substring(ignorePrefix.length);
        }
        if (ignoreSuffix !== '' && varname.toUpperCase().endsWith(ignoreSuffix)) {
            varname = varname.substring(0, varname.length - ignoreSuffix.length);
        }
        return varname;
    }

    export function replaceAll(str: string, find: string, replace: string) {
        return str.replace(new RegExp(escapeRegExp(find), 'g'), replace);
    }

    export function escapeRegExp(str: string) {
        return str.replace(/([.*+?^=!:${}()|\[\]\/\\])/g, "\\$1");
    }

    /**
     * Removes everything but letters, digits and underscores, e.g. to build a file name from an object name
     */
    export function removeSpecialCharsAndSpaces(input: string): string {
        return (input.replace(/[^\w]/g, ''));
    }
}
