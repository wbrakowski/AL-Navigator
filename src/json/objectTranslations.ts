import { capitalize } from './alObjectScanner';

/**
 * Language codes and the prefixes used in AL comment translations like Comment = 'DEU="..."'.
 * A value can list alternatives separated by "|" and is meant to be used inside a regular expression.
 */
const COMMENT_LANGUAGE_PREFIXES: { [language: string]: string } = {
    'de-de': 'DEU', 'de-at': 'DEU', 'de-ch': 'DEU',
    'fr-fr': 'FRA', 'fr-be': 'FRA', 'fr-ca': 'FRA', 'fr-ch': 'FRA',
    'en-us': 'ENU', 'en-gb': 'ENU', 'en-ca': 'ENU', 'en-au': 'ENU',
    'es-es': 'ESP|ESN', 'es-mx': 'ESM',
    'it-it': 'ITA', 'it-ch': 'ITA',
    'nl-nl': 'NLD', 'nl-be': 'NLB',
    'da-dk': 'DAN', 'sv-se': 'SVE', 'nb-no': 'NOR', 'no-no': 'NOR', 'fi-fi': 'FIN', 'cs-cz': 'CSY', 'is-is': 'ISL'
};

/** German base translations for abbreviations that Microsoft does not translate consistently */
const GERMAN_GLOSSARY = new Map<string, string>([
    ['G/L', 'Sachposten'],
    ['G/L Entry', 'Sachposten'],
    ['G/L Entries', 'Sachposten'],
    ['G/L Account', 'Sachkonto'],
    ['G/L Accounts', 'Sachkonten'],
    ['G/L Register', 'Sachpostenjournal'],
    ['IC', 'Konz.'],
    ['IC Partner', 'Konz.-Partner'],
    ['IC Partners', 'Konz.-Partner'],
    ['IC Inbox', 'Konz.-Eingang'],
    ['IC Outbox', 'Konz.-Ausgang'],
    ['Job', 'Projekt'],
    ['Jobs', 'Projekte'],
    ['Job Card', 'Projektkarte'],
    ['Job List', 'Projekte'],
    ['Job Task', 'Projektaufgabe'],
    ['Job Tasks', 'Projektaufgaben'],
    ['Job Planning Line', 'Projektplanungszeile'],
    ['Job Planning Lines', 'Projektplanungszeilen'],
    ['Job Journal', 'Projekt Buch.-Blatt'],
    ['CRM', 'CRM'],
    ['CRM Statistics', 'CRM-Statistik'],
    ['Std.', 'Standard'],
    ['Purch.', 'Einkauf'],
    ['Whse.', 'Lager'],
    ['Invt.', 'Lager'],
    ['FA', 'Anlagen'],
    ['BOM', 'Stückliste'],
    ['SKU', 'Lagereinheit'],
    ['VAT', 'MwSt.'],
    ['Qty', 'Menge'],
    ['Amt', 'Betrag'],
    ['Subcontracting', 'Fremdarbeit'],
    ['Power BI', 'Power BI'],
    ['Azure AD', 'Azure AD'],
    ['Azure', 'Azure'],
    ['Email', 'E-Mail'],
    ['SMTP', 'SMTP'],
    ['OCR', 'OCR'],
    ['XML', 'XML'],
    ['API', 'API']
]);

/** German words appended to the translation of the base name, e.g. "Sales Lines" -> translation of "Sales" + "zeilen" */
const GERMAN_SUFFIX_WORDS: [string, string][] = [
    [' Lines', 'zeilen'],
    [' Setup', 'einrichtung'],
    [' Activities', ' Aktivitäten'],
    [' Wizard', ' Assistent']
];

/** Suffixes of technical page names whose base name usually carries the translation */
const REMOVABLE_SUFFIXES = [' Entity', ' Part', ' FactBox', ' Preview', ' Card'];

export function getCommentLanguagePrefix(language: string): string | undefined {
    return COMMENT_LANGUAGE_PREFIXES[language.toLowerCase()];
}

function decodeXmlEntities(text: string): string {
    return text
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, '&');
}

/**
 * Collects caption translations of pages and reports from XLF content.
 * Keys are "<Type>-<Caption>" and, for object captions, also "<Type>-<Object Name>".
 */
export function parseXlfForObjectTranslations(xlfContent: string, translations: Map<string, string>): void {
    const transUnitRegex = /<trans-unit[^>]*id="((Page|Report)\s+\d+[^"]*)"[^>]*>([\s\S]*?)<\/trans-unit>/gi;
    let match: RegExpExecArray | null;

    while ((match = transUnitRegex.exec(xlfContent)) !== null) {
        const id = match[1];
        const objectType = capitalize(match[2].toLowerCase());
        const unit = match[3];

        if (!unit.includes('Property Caption') && !unit.includes('annotates="general">Caption')) {
            continue;
        }

        const sourceMatch = /<source[^>]*>(.*?)<\/source>/i.exec(unit);
        const targetMatch = /<target[^>]*>(.*?)<\/target>/i.exec(unit);
        if (!sourceMatch || !sourceMatch[1] || !targetMatch || !targetMatch[1]) {
            continue;
        }

        const translation = decodeXmlEntities(targetMatch[1].trim());
        translations.set(`${objectType}-${decodeXmlEntities(sourceMatch[1].trim())}`, translation);

        // The object name is only reliable in units that belong to the object itself, not to a control
        if (/^(Page|Report)\s+\d+\s+-\s+Property\s+\d+$/i.test(id)) {
            const noteMatch = /<note from="Xliff Generator"[^>]*>(?:Page|Report)\s+(.+)\s+-\s+Property Caption<\/note>/i.exec(unit);
            if (noteMatch) {
                translations.set(`${objectType}-${decodeXmlEntities(noteMatch[1].trim())}`, translation);
            }
        }
    }
}

/**
 * Collects translations from AL comments on object captions,
 * e.g. Caption = 'Dispatcher Prices', Comment = 'DEU="Disponentenpreise"';
 */
export function extractCaptionCommentTranslations(alContent: string, languagePrefix: string, translations: Map<string, string>): number {
    const lines = alContent.split('\n');
    const captionRegex = new RegExp(`Caption\\s*=\\s*'[^']*'[^;]*Comment\\s*=\\s*'[^']*\\b(?:${languagePrefix})="([^"]*)"`, 'i');
    let found = 0;

    for (let i = 0; i < lines.length; i++) {
        const objectMatch = /^\s*(page|report)\s+\d+\s+(?:"([^"]+)"|(\w+))/i.exec(lines[i]);
        if (!objectMatch) {
            continue;
        }

        // The object caption is placed before the first section of the object
        for (let j = i + 1; j < Math.min(i + 20, lines.length); j++) {
            if (/^\s*(layout|actions|views|dataset|requestpage|rendering|labels|trigger|var|procedure|local procedure)\b/i.test(lines[j])) {
                break;
            }
            const captionMatch = captionRegex.exec(lines[j]);
            if (captionMatch) {
                translations.set(`${capitalize(objectMatch[1].toLowerCase())}-${objectMatch[2] || objectMatch[3]}`, captionMatch[1]);
                found++;
                break;
            }
        }
    }

    return found;
}

/**
 * Finds the translation of a page or report name.
 * Order: caption, object name, German glossary, then name patterns (e.g. "Customer Lookup" -> "Customers").
 * German specific rules are only applied when the translations are German.
 */
export function findObjectTranslation(
    object: { type: string; name: string; caption?: string },
    translations: Map<string, string>,
    language?: string
): string | undefined {
    const lookup = (name: string) => translations.get(`${object.type}-${name}`);
    const isGerman = !!language && language.toLowerCase().startsWith('de');
    const name = object.name;

    let translation = (object.caption && lookup(object.caption)) || lookup(name);
    if (translation) {
        return translation;
    }

    if (isGerman) {
        translation = GERMAN_GLOSSARY.get(name) || lookupWithGlossaryTerms(name, lookup);
        if (translation) {
            return translation;
        }
    }

    if (name.endsWith(' List')) {
        translation = lookup(removeSuffix(name, ' List') + 's');
    }
    if (!translation && name.includes('persons')) {
        translation = lookup(name.replace('persons', 'people'));
    }
    if (!translation && name.includes('person')) {
        translation = lookup(name.replace('person', 'people')) || lookup(name.replace('Person', 'People'));
    }
    if (!translation && name.endsWith(' Lookup')) {
        translation = lookup(removeSuffix(name, ' Lookup') + 's');
    }
    if (!translation && name.endsWith(' Subform')) {
        translation = lookup('Lines');
    }
    if (!translation && name.indexOf(' Comment ') > 0) {
        translation = lookup(name.substring(name.indexOf(' Comment ') + 1));
    }
    if (translation) {
        return translation;
    }

    for (const suffix of REMOVABLE_SUFFIXES) {
        if (name.endsWith(suffix)) {
            translation = lookup(removeSuffix(name, suffix));
            if (translation) {
                return translation;
            }
        }
    }

    if (isGerman) {
        for (const [suffix, germanWord] of GERMAN_SUFFIX_WORDS) {
            if (name.endsWith(suffix)) {
                const baseTranslation = lookup(removeSuffix(name, suffix));
                if (baseTranslation) {
                    return baseTranslation + germanWord;
                }
            }
        }
    }

    if (name.startsWith('APIV2 - ')) {
        return lookup(name.substring('APIV2 - '.length));
    }

    return undefined;
}

function removeSuffix(text: string, suffix: string): string {
    return text.substring(0, text.length - suffix.length);
}

/** Replaces glossary terms inside the name and looks up the result, e.g. for names that mix abbreviations and translated words */
function lookupWithGlossaryTerms(name: string, lookup: (name: string) => string | undefined): string | undefined {
    let modifiedName = name;
    for (const [englishTerm, germanTerm] of GERMAN_GLOSSARY) {
        modifiedName = modifiedName.split(englishTerm).join(germanTerm);
    }
    return modifiedName !== name ? lookup(modifiedName) : undefined;
}
