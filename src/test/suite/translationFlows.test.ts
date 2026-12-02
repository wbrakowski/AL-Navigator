import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import * as Translator from '../../translation/translator';
import { FieldHoverProvider } from '../../additional/fieldHover';
import { insertTranslationFromComment } from '../../xlf/xlf_updater';
import { baseAppTranslationFiles, setTranslationFilesFolder } from '../../external_resources/BaseAppTranslationFiles';
import {
    clearTestWorkspace,
    createTempDir,
    FakeDialogs,
    openWorkspaceFile,
    removeTempDir,
    setCursor,
    setSetting,
    writeWorkspaceFile
} from './testHelper';

const CODEUNIT_FILE = 'src/Translate.Codeunit.al';

const CODEUNIT = [
    /* 0 */ 'codeunit 50100 Translate',
    /* 1 */ '{',
    /* 2 */ '    procedure Run(SalesHeader: Record "Sales Header")',
    /* 3 */ '    var',
    /* 4 */ '        Customer: Record Customer; // the Customer of the order',
    /* 5 */ "        HideMsg: Label 'Don''t Show Again';",
    /* 6 */ '    begin',
    /* 7 */ '        Customer.Get(SalesHeader."Sell-to Customer No.");',
    /* 8 */ '    end;',
    /* 9 */ '}'
].join('\n');

const TRANSLATIONS = {
    'Customer': ['Debitor', 'Kunde'],
    'Sales Header': ['Verkaufskopf'],
    'Sell-to Customer No.': ['Verk. an Deb.-Nr.'],
    "Don't Show Again": ['Nicht mehr anzeigen']
};

suite('Microsoft translations: commands and hover', () => {
    let dialogs: FakeDialogs;
    let translationFolder: string;
    let editor: vscode.TextEditor;
    let originalClipboard: string;
    const originalTranslationFolder = baseAppTranslationFiles.exportPath;

    suiteSetup(async () => {
        // A local translation file replaces the download of the Microsoft translations
        translationFolder = createTempDir();
        fs.writeFileSync(path.join(translationFolder, 'de-de.json'), JSON.stringify(TRANSLATIONS));
        setTranslationFilesFolder(translationFolder);
        originalClipboard = await vscode.env.clipboard.readText();

        await clearTestWorkspace();
        writeWorkspaceFile(CODEUNIT_FILE, CODEUNIT);
    });

    setup(async () => {
        dialogs = new FakeDialogs();
        editor = await openWorkspaceFile(CODEUNIT_FILE);
        setCursor(editor, 7, 10);
    });

    teardown(async () => {
        dialogs.restore();
        await setSetting('maxNoOfShownTranslations', undefined);
        await setSetting('enableHoverProviders', undefined);
    });

    suiteTeardown(async () => {
        await vscode.env.clipboard.writeText(originalClipboard);
        baseAppTranslationFiles.exportPath = originalTranslationFolder;
        removeTempDir(translationFolder);
        await clearTestWorkspace();
    });

    test('suggests the word at the cursor and shows its translation', async () => {
        dialogs.type(FakeDialogs.ACCEPT_SUGGESTION);
        await Translator.showMicrosoftTranslation(false);

        assert.deepStrictEqual(dialogs.inputBoxes, [{ prompt: 'Translate String:', value: 'Customer' }]);
        assert.deepStrictEqual(dialogs.messages, [{ severity: 'info', text: 'Translation of "Customer": Debitor', buttons: [] }]);
    });

    test('shows as many translations as alNavigator.maxNoOfShownTranslations allows', async () => {
        await setSetting('maxNoOfShownTranslations', 5);
        dialogs.type(FakeDialogs.ACCEPT_SUGGESTION);
        await Translator.showMicrosoftTranslation(false);

        assert.deepStrictEqual(dialogs.texts('info'), ['Translation of "Customer": Debitor | Kunde']);
    });

    test('translates a typed text instead of the suggestion', async () => {
        dialogs.type('Sales Header');
        await Translator.showMicrosoftTranslation(false);

        assert.deepStrictEqual(dialogs.texts('info'), ['Translation of "Sales Header": Verkaufskopf']);
    });

    test('suggests the selected text and resolves doubled apostrophes of AL texts', async () => {
        const start = CODEUNIT.split('\n')[5].indexOf('Don');
        editor.selection = new vscode.Selection(5, start, 5, start + "Don''t Show Again".length);
        dialogs.type(FakeDialogs.ACCEPT_SUGGESTION);
        await Translator.showMicrosoftTranslation(false);

        assert.strictEqual(dialogs.inputBoxes[0].value, "Don't Show Again");
        assert.deepStrictEqual(dialogs.texts('info'), ['Translation of "Don\'t Show Again": Nicht mehr anzeigen']);
    });

    test('translates from the target language to English', async () => {
        dialogs.type('Verkaufskopf');
        await Translator.showMicrosoftTranslation(true);

        assert.deepStrictEqual(dialogs.texts('info'), ['Translation of "Verkaufskopf": Sales Header']);
    });

    test('copies the first translation to the clipboard', async () => {
        await setSetting('maxNoOfShownTranslations', 5);
        dialogs.type(FakeDialogs.ACCEPT_SUGGESTION);
        await Translator.translateAndCopyToClipboard(false);

        assert.strictEqual(dialogs.inputBoxes[0].prompt, 'Translate and copy translation for string:');
        assert.deepStrictEqual(dialogs.texts('info'), ['Translation of "Customer": Debitor | Kunde (copied to clipboard)']);
        assert.strictEqual(await vscode.env.clipboard.readText(), 'Debitor');
    });

    test('reports a text without translation and leaves the clipboard alone', async () => {
        await vscode.env.clipboard.writeText('unchanged');
        dialogs.type('Unknown Text');
        await Translator.translateAndCopyToClipboard(false);

        assert.deepStrictEqual(dialogs.texts('info'), ['No translation found for "Unknown Text"']);
        assert.strictEqual(await vscode.env.clipboard.readText(), 'unchanged');
    });

    test('does nothing when the input is cancelled', async () => {
        dialogs.type(undefined);
        await Translator.showMicrosoftTranslation(false);

        assert.deepStrictEqual(dialogs.messages, []);
    });

    suite('hover', () => {
        async function hoverText(line: number, textInLine: string): Promise<string | undefined> {
            const position = new vscode.Position(line, CODEUNIT.split('\n')[line].indexOf(textInLine) + 1);
            const hover = await new FieldHoverProvider().provideHover(editor.document, position, new vscode.CancellationTokenSource().token);
            if (!hover) {
                return undefined;
            }
            const content = hover.contents[0];
            return typeof content === 'string' ? content : content.value;
        }

        test('shows nothing unless alNavigator.enableHoverProviders is set', async () => {
            assert.strictEqual(await hoverText(7, 'Customer'), undefined);
        });

        test('translates names, quoted names and texts', async () => {
            await setSetting('enableHoverProviders', true);
            assert.strictEqual(await hoverText(7, 'Customer'), 'Debitor (translated by AL Navigator)');
            assert.strictEqual(await hoverText(7, 'Sell-to'), 'Verk. an Deb.-Nr. (translated by AL Navigator)');
            assert.strictEqual(await hoverText(2, 'Header"'), 'Verkaufskopf (translated by AL Navigator)');
            assert.strictEqual(await hoverText(5, 'Show'), 'Nicht mehr anzeigen (translated by AL Navigator)');
        });

        test('shows nothing for comments and for words without translation', async () => {
            await setSetting('enableHoverProviders', true);
            assert.strictEqual(await hoverText(4, 'Customer of'), undefined);
            assert.strictEqual(await hoverText(6, 'begin'), undefined);
        });
    });
});

const XLF_FILE = 'Translations/My App.de-DE.xlf';

function transUnit(id: string, source: string, target: string, developerNote: string): string {
    return [
        `        <trans-unit id="${id}" size-unit="char" translate="yes" xml:space="preserve">`,
        `          <source>${source}</source>`,
        target,
        `          <note from="Developer" annotates="general" priority="2">${developerNote}</note>`,
        `          <note from="Xliff Generator" annotates="general" priority="3">Table Customer - Field ${source} - Property Caption</note>`,
        `        </trans-unit>`
    ].join('\r\n');
}

function xlf(...units: string[]): string {
    return [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<xliff version="1.2" xmlns="urn:oasis:names:tc:xliff:document:1.2">',
        '  <file datatype="xml" source-language="en-US" target-language="de-DE" original="My App">',
        '    <body>',
        '      <group id="body">',
        ...units,
        '      </group>',
        '    </body>',
        '  </file>',
        '</xliff>'
    ].join('\r\n');
}

const XLF = xlf(
    transUnit('Table 1 - Field 1 - Property 1', 'Customer', '          <target state="needs-translation"/>', 'DEU="Debitor"'),
    transUnit('Table 1 - Field 2 - Property 1', 'Vendor', '          <target>[NAB: NOT TRANSLATED]</target>', 'DEU="Kreditor",FRA="Fournisseur"'),
    transUnit('Table 1 - Field 3 - Property 1', 'Item', '          <target>Ware</target>', 'DEU="Artikel"'),
    transUnit('Table 1 - Field 4 - Property 1', 'Amount', '          <target/>', '')
);

suite('Insert translation from comment into xlf file: command', () => {
    let dialogs: FakeDialogs;

    setup(async () => {
        await clearTestWorkspace();
        dialogs = new FakeDialogs();
    });

    teardown(() => dialogs.restore());
    suiteTeardown(clearTestWorkspace);

    test('fills the empty targets of the open XLF file from the developer notes', async () => {
        writeWorkspaceFile(XLF_FILE, XLF);
        const editor = await openWorkspaceFile(XLF_FILE);
        await insertTranslationFromComment();

        const expected = XLF
            .replace('<target state="needs-translation"/>', '<target>Debitor</target>')
            .replace('<target>[NAB: NOT TRANSLATED]</target>', '<target>Kreditor</target>');
        assert.strictEqual(editor.document.getText(), expected);
        assert.deepStrictEqual(dialogs.texts('info'), ['Translations successfully updated. 2 element(s) were changed.']);

        await insertTranslationFromComment();
        assert.strictEqual(dialogs.texts('info')[1], 'No translations were updated.');
        assert.strictEqual(editor.document.getText(), expected);
    });

    test('uses the language of the file name', async () => {
        writeWorkspaceFile('Translations/My App.fr-FR.xlf', XLF);
        const editor = await openWorkspaceFile('Translations/My App.fr-FR.xlf');
        await insertTranslationFromComment();

        assert.ok(editor.document.getText().includes('<target>Fournisseur</target>'));
        assert.deepStrictEqual(dialogs.texts('info'), ['Translations successfully updated. 1 element(s) were changed.']);
    });

    test('explains which files cannot be processed', async () => {
        const cases: Array<[string, string]> = [
            ['Translations/My App.g.xlf', 'Source XLF files (g.xlf) cannot be processed.'],
            ['Translations/My App.xx-XX.xlf', 'Unsupported language file. The file name has to contain a supported language code, e.g. MyApp.de-DE.xlf.'],
            ['src/Customer.Table.al', 'Please open a valid XLF file.']
        ];
        for (const [file] of cases) {
            writeWorkspaceFile(file, XLF);
            const editor = await openWorkspaceFile(file);
            await insertTranslationFromComment();
            assert.strictEqual(editor.document.getText(), XLF, file);
        }
        assert.deepStrictEqual(dialogs.texts('error'), cases.map(([, message]) => message));
    });
});
