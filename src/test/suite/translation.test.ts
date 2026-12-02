import * as assert from 'assert';
import {
    extractCaptionCommentTranslations,
    findObjectTranslation,
    getCommentLanguagePrefix,
    parseXlfForObjectTranslations
} from '../../json/objectTranslations';
import { matchTranslationsFromTranslationMap } from '../../translation/translationService';
import { getHoverPhrase, getQuotedPhraseAt } from '../../additional/fieldHover';
import { getXlfLanguagePrefix, insertTranslationsFromComments } from '../../xlf/xlf_updater';
import { BlobContainerSettings } from '../../external_resources/BaseAppTranslationFiles';
import { SharedAccessSignature } from '../../external_resources/SharedAccessSignature';

function transUnit(id: string, source: string, target: string, generatorNote: string): string {
    return [
        `        <trans-unit id="${id}" size-unit="char" translate="yes" xml:space="preserve">`,
        `          <source>${source}</source>`,
        `          <target>${target}</target>`,
        `          <note from="Developer" annotates="general" priority="2"></note>`,
        `          <note from="Xliff Generator" annotates="general" priority="3">${generatorNote}</note>`,
        `        </trans-unit>`
    ].join('\n');
}

suite('Object name translations from XLF', () => {
    function parse(...units: string[]): Map<string, string> {
        const translations = new Map<string, string>();
        parseXlfForObjectTranslations(units.join('\n'), translations);
        return translations;
    }

    test('object captions are stored by caption and by object name', () => {
        const translations = parse(transUnit('Page 2515400266 - Property 2879900210', 'Customers', 'Debitoren', 'Page Customer List - Property Caption'));
        assert.strictEqual(translations.get('Page-Customers'), 'Debitoren');
        assert.strictEqual(translations.get('Page-Customer List'), 'Debitoren');
    });

    test('object names with a hyphen are recognized', () => {
        const translations = parse(transUnit('Report 123 - Property 2879900210', 'Sales - Order Confirmation', 'Verkauf - Auftragsbestätigung', 'Report Standard Sales - Order Conf. - Property Caption'));
        assert.strictEqual(translations.get('Report-Standard Sales - Order Conf.'), 'Verkauf - Auftragsbestätigung');
    });

    test('control captions are stored by caption only', () => {
        const translations = parse(transUnit('Page 2515400266 - Control 1 - Property 2879900210', 'Lines', 'Zeilen', 'Page Sales Order - Control SalesLines - Property Caption'));
        assert.strictEqual(translations.get('Page-Lines'), 'Zeilen');
        assert.strictEqual(translations.size, 1);
    });

    test('XML entities are decoded', () => {
        const translations = parse(transUnit('Page 1 - Property 2879900210', 'Sales &amp; Receivables Setup', 'Debitoren &amp; Verkauf Einr.', 'Page Sales &amp; Receivables Setup - Property Caption'));
        assert.strictEqual(translations.get('Page-Sales & Receivables Setup'), 'Debitoren & Verkauf Einr.');
    });

    test('other objects, other properties and empty targets are ignored', () => {
        const translations = parse(
            transUnit('Table 18 - Property 2879900210', 'Customer', 'Debitor', 'Table Customer - Property Caption'),
            transUnit('Page 21 - Control 5 - Property 1295455071', 'Specifies the name.', 'Gibt den Namen an.', 'Page Customer Card - Control Name - Property ToolTip'),
            transUnit('Page 21 - Property 2879900210', 'Customer Card', '', 'Page Customer Card - Property Caption')
        );
        assert.strictEqual(translations.size, 0);
    });
});

suite('Object name translations from AL caption comments', () => {
    const PAGE = [
        'page 60002 "Dispatcher Prices"',
        '{',
        "    Caption = 'Dispatcher Prices', Comment = 'DEU=\"Disponentenpreise\",FRA=\"Prix\"';",
        '    PageType = List;',
        '    layout',
        '    {',
        "        field(Price; Rec.Price) { Caption = 'Price', Comment = 'DEU=\"Preis\"'; }",
        '    }',
        '}'
    ].join('\n');

    test('reads the translation of the object caption', () => {
        const translations = new Map<string, string>();
        assert.strictEqual(extractCaptionCommentTranslations(PAGE, 'DEU', translations), 1);
        assert.deepStrictEqual(Array.from(translations.entries()), [['Page-Dispatcher Prices', 'Disponentenpreise']]);
    });

    test('reads the requested language only', () => {
        const translations = new Map<string, string>();
        extractCaptionCommentTranslations(PAGE, 'FRA', translations);
        assert.strictEqual(translations.get('Page-Dispatcher Prices'), 'Prix');

        const none = new Map<string, string>();
        assert.strictEqual(extractCaptionCommentTranslations(PAGE, 'ITA', none), 0);
    });

    test('does not use captions of fields', () => {
        const withoutObjectCaption = PAGE.replace(/^    Caption = 'Dispatcher Prices'.*\n/m, '');
        const translations = new Map<string, string>();
        assert.strictEqual(extractCaptionCommentTranslations(withoutObjectCaption, 'DEU', translations), 0);
    });

    test('maps language codes to comment prefixes', () => {
        assert.strictEqual(getCommentLanguagePrefix('de-DE'), 'DEU');
        assert.strictEqual(getCommentLanguagePrefix('fr-ca'), 'FRA');
        assert.strictEqual(getCommentLanguagePrefix('xx-XX'), undefined);
    });
});

suite('Object name translation lookup', () => {
    const translations = new Map<string, string>([
        ['Page-Customers', 'Debitoren'],
        ['Page-Locations', 'Lagerorte'],
        ['Page-Vendors', 'Kreditoren'],
        ['Page-Lines', 'Zeilen'],
        ['Page-Sales Invoice', 'Verkaufsrechnung'],
        ['Page-Sales', 'Verkauf'],
        ['Page-Marketing', 'Marketing'],
        ['Page-Comment Sheet', 'Bemerkungsblatt'],
        ['Page-Salespeople/Purchasers', 'Verkäufer/Einkäufer'],
        ['Report-Customers', 'Debitoren (Bericht)']
    ]);
    const find = (name: string, language?: string, caption?: string, type: string = 'Page') =>
        findObjectTranslation({ type, name, caption }, translations, language);

    test('the caption is looked up before the object name', () => {
        assert.strictEqual(find('Customer List', 'de-de', 'Customers'), 'Debitoren');
        assert.strictEqual(find('Customers', 'de-de', 'Unknown Caption'), 'Debitoren');
    });

    test('pages and reports with the same name have separate translations', () => {
        assert.strictEqual(find('Customers', 'de-de', undefined, 'Report'), 'Debitoren (Bericht)');
    });

    test('names follow the patterns of the Base App', () => {
        assert.strictEqual(find('Location List', 'de-de'), 'Lagerorte', 'List -> plural');
        assert.strictEqual(find('Vendor Lookup', 'de-de'), 'Kreditoren', 'Lookup -> plural');
        assert.strictEqual(find('Sales Order Subform', 'de-de'), 'Zeilen', 'Subform -> Lines');
        assert.strictEqual(find('Purch. Comment Sheet', 'de-de'), 'Bemerkungsblatt', 'prefix before Comment');
        assert.strictEqual(find('Salespersons/Purchasers', 'de-de'), 'Verkäufer/Einkäufer', 'persons -> people');
        assert.strictEqual(find('Sales Invoice Entity', 'de-de'), 'Verkaufsrechnung', 'Entity suffix');
        assert.strictEqual(find('Sales Invoice FactBox', 'de-de'), 'Verkaufsrechnung', 'FactBox suffix');
        assert.strictEqual(find('APIV2 - Sales Invoice', 'de-de'), 'Verkaufsrechnung', 'API prefix');
    });

    test('German word endings are only used for German', () => {
        assert.strictEqual(find('Sales Lines', 'de-de'), 'Verkaufzeilen');
        assert.strictEqual(find('Marketing Setup', 'de-at'), 'Marketingeinrichtung');
        assert.strictEqual(find('Sales Lines', 'fr-fr'), undefined);
        assert.strictEqual(find('Marketing Setup'), undefined);
    });

    test('the German glossary is only used for German', () => {
        assert.strictEqual(find('Job List', 'de-de'), 'Projekte');
        assert.strictEqual(find('G/L Account', 'de-ch'), 'Sachkonto');
        assert.strictEqual(find('Job List', 'da-dk'), undefined);
    });

    test('unknown names have no translation', () => {
        assert.strictEqual(find('Something Else', 'de-de'), undefined);
    });
});

suite('Microsoft translation lookup', () => {
    const translationMap = new Map<string, string[]>([
        ['Customer', ['Debitor', 'Kunde']],
        ['Vendor', ['Kreditor']],
        ['Client', ['Kunde']],
        ['Table Customer', ['Kunde']]
    ]);

    test('English to target language returns up to the maximum number of translations', () => {
        assert.deepStrictEqual(matchTranslationsFromTranslationMap(translationMap, 'Customer', 1, false), ['Debitor']);
        assert.deepStrictEqual(matchTranslationsFromTranslationMap(translationMap, 'Customer', 5, false), ['Debitor', 'Kunde']);
    });

    test('target language to English skips technical sources and respects the maximum', () => {
        assert.deepStrictEqual(matchTranslationsFromTranslationMap(translationMap, 'Kunde', 5, true), ['Customer', 'Client']);
        assert.deepStrictEqual(matchTranslationsFromTranslationMap(translationMap, 'Kunde', 1, true), ['Customer']);
    });

    test('unknown or missing texts return no translation', () => {
        assert.deepStrictEqual(matchTranslationsFromTranslationMap(translationMap, 'Unknown', 1, false), []);
        assert.deepStrictEqual(matchTranslationsFromTranslationMap(translationMap, 'Unknown', 1, true), []);
        assert.deepStrictEqual(matchTranslationsFromTranslationMap(translationMap, undefined, 1, false), []);
    });

    test('the access token for the translation files is still valid for at least 90 days', () => {
        const token = new SharedAccessSignature(BlobContainerSettings.sasToken);
        assert.ok(token.daysUntilExpiration() > 90, `The token expires on ${token.expirationDate.toISOString()}`);
    });
});

suite('Hover phrase detection', () => {
    const LINE = '        field("Sell-to Customer No."; Rec."Sell-to Customer No.") { Caption = \'Customer No.\'; }';

    test('returns the whole text between double quotes', () => {
        assert.strictEqual(getQuotedPhraseAt(LINE, LINE.indexOf('Customer')), 'Sell-to Customer No.');
        assert.strictEqual(getQuotedPhraseAt(LINE, LINE.indexOf('"') + 1), 'Sell-to Customer No.');
    });

    test('returns the whole text between single quotes', () => {
        assert.strictEqual(getQuotedPhraseAt(LINE, LINE.indexOf("'Customer") + 3), 'Customer No.');
    });

    test('returns nothing outside of quotes', () => {
        assert.strictEqual(getQuotedPhraseAt('    Customer.Get(No);', 6), undefined);
        assert.strictEqual(getQuotedPhraseAt(LINE, LINE.indexOf('field') + 2), undefined);
    });

    test('returns nothing between two quoted names', () => {
        const line = '        "Bill-to Name" := Customer."Name 2";';
        assert.strictEqual(getQuotedPhraseAt(line, line.indexOf('Customer') + 2), undefined);
        assert.strictEqual(getHoverPhrase(line, line.indexOf('Customer') + 2, 'Customer'), 'Customer');
    });

    test('resolves a doubled apostrophe inside a text', () => {
        const line = "        Caption = 'Don''t Show Again';";
        assert.strictEqual(getQuotedPhraseAt(line, line.indexOf('Show')), "Don't Show Again");
        assert.strictEqual(getQuotedPhraseAt(line, line.indexOf('Don') + 1), "Don't Show Again");
    });

    test('finds the field name in a table field declaration', () => {
        const line = '        field(2; "Sell-to Customer No."; Code[20])';
        assert.strictEqual(getHoverPhrase(line, line.indexOf('Customer'), '"Sell-to Customer No."'), 'Sell-to Customer No.');
    });

    test('uses the word at the position outside of quotes', () => {
        assert.strictEqual(getHoverPhrase('        field(3; Amount; Decimal)', 18, 'Amount'), 'Amount');
        assert.strictEqual(getHoverPhrase('        field(3; Amount; Decimal)', 15, undefined), undefined);
    });

    test('does not translate comments', () => {
        const line = '        "Posting Date" := WorkDate(); // Customer wants the "Posting Date" of today';
        assert.strictEqual(getHoverPhrase(line, line.indexOf('Posting'), '"Posting Date"'), 'Posting Date');
        assert.strictEqual(getHoverPhrase(line, line.indexOf('Customer'), 'Customer'), undefined);
        assert.strictEqual(getHoverPhrase(line, line.lastIndexOf('Posting'), '"Posting Date"'), undefined);
    });

    test('two slashes inside a text do not start a comment', () => {
        const line = "        Url := 'https://example.com'; Caption = 'Customer';";
        assert.strictEqual(getHoverPhrase(line, line.indexOf('Customer'), 'Customer'), 'Customer');
    });
});

suite('Insert translations from comments into XLF', () => {
    function unit(note: string, target?: string): string {
        return [
            '        <trans-unit id="Table 1 - Field 1 - Property 2879900210" size-unit="char" translate="yes" xml:space="preserve">',
            '          <source>Customer</source>',
            ...(target === undefined ? [] : [`          ${target}`]),
            `          <note from="Developer" annotates="general" priority="2">${note}</note>`,
            '          <note from="Xliff Generator" annotates="general" priority="3">Table Test - Field Customer - Property Caption</note>',
            '        </trans-unit>'
        ].join('\r\n');
    }

    test('replaces untranslated targets', () => {
        for (const target of ['<target>[NAB: NOT TRANSLATED]</target>', '<target>[NAB: REVIEW]</target>', '<target></target>', '<target/>', '<target state="needs-translation"/>']) {
            const result = insertTranslationsFromComments(unit('DEU="Debitor"', target), 'DEU');
            assert.strictEqual(result.updateCount, 1, target);
            assert.strictEqual(result.content, unit('DEU="Debitor"', '<target>Debitor</target>'), target);
        }
    });

    test('adds a missing target below the source with the same indentation', () => {
        const result = insertTranslationsFromComments(unit('DEU="Debitor"'), 'DEU');
        assert.strictEqual(result.updateCount, 1);
        assert.strictEqual(result.content, unit('DEU="Debitor"', '<target>Debitor</target>'));
    });

    test('keeps existing translations', () => {
        const xlf = unit('DEU="Debitor"', '<target>Kunde</target>');
        assert.deepStrictEqual(insertTranslationsFromComments(xlf, 'DEU'), { content: xlf, updateCount: 0 });
    });

    test('picks the requested language from several translations', () => {
        const result = insertTranslationsFromComments(unit('DEU="Debitor",FRA="Client"', '<target></target>'), 'FRA');
        assert.ok(result.content.includes('<target>Client</target>'));
    });

    test('reads translations after a description, with or without quotes', () => {
        assert.ok(insertTranslationsFromComments(unit('The customer. DEU="Debitor"'), 'DEU').content.includes('<target>Debitor</target>'));
        assert.ok(insertTranslationsFromComments(unit('The customer. DEU=Debitor'), 'DEU').content.includes('<target>Debitor</target>'));
        assert.ok(insertTranslationsFromComments(unit('DEU=&quot;Debitor&quot;'), 'DEU').content.includes('<target>Debitor</target>'));
    });

    test('ignores units without a translation for the language', () => {
        for (const note of ['', 'Just a description', 'FRA="Client"', 'DEU=""']) {
            assert.strictEqual(insertTranslationsFromComments(unit(note, '<target></target>'), 'DEU').updateCount, 0, note);
        }
    });

    test('counts every updated unit', () => {
        const xlf = [unit('DEU="Debitor"'), unit('DEU="Kreditor"', '<target>[NAB: NOT TRANSLATED]</target>'), unit('', '<target>Artikel</target>')].join('\r\n');
        assert.strictEqual(insertTranslationsFromComments(xlf, 'DEU').updateCount, 2);
    });

    test('detects the language of the XLF file by its name', () => {
        assert.strictEqual(getXlfLanguagePrefix('C:\\app\\Translations\\MyApp.de-DE.xlf'), 'DEU');
        assert.strictEqual(getXlfLanguagePrefix('MyApp.fr-FR.xlf'), 'FRA');
        assert.strictEqual(getXlfLanguagePrefix('MyApp.nb-NO.xlf'), 'NOR');
        assert.strictEqual(getXlfLanguagePrefix('C:\\app\\Translations\\de-DE.xlf'), 'DEU');
        assert.strictEqual(getXlfLanguagePrefix('MyApp.g.xlf'), undefined);
        assert.strictEqual(getXlfLanguagePrefix('MyApp.xx-XX.xlf'), undefined);
    });
});
