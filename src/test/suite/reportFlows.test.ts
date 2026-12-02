import * as assert from 'assert';
import * as fs from 'fs';
import * as vscode from 'vscode';
import { ReportCreator } from '../../al/report/reportCreator';
import { renameReportColumn } from '../../al/report/reportColumnRenamer';
import { extractLayoutFiles } from '../../al/report/reportLayoutFiles';
import { ReportAnalyzer } from '../../report/reportAnalyzer';
import { ALCodeOutlineExtension } from '../../al_code_outline/devToolsExtensionContext';
import * as LaunchJsonUpdater from '../../json/launchjson_updater';
import {
    clearTestWorkspace,
    createAppFile,
    createFakeExtensionContext,
    FakeDialogs,
    openWorkspaceFile,
    readWorkspaceFile,
    setCursor,
    workspacePath,
    writeWorkspaceFile
} from './testHelper';

// ============================================================================
// Create report: copy a report or create a report extension
// ============================================================================

const BASE_APP_FILE = 'Microsoft_Base Application_27.0.0.0.app';

const ORDER_CONFIRMATION = [
    'report 1305 "Standard Sales - Order Conf."',
    '{',
    "    Caption = 'Sales - Confirmation';",
    '    DefaultRenderingLayout = "StandardSalesOrderConf.rdlc";',
    '',
    '    dataset',
    '    {',
    '        dataitem(Header; "Sales Header")',
    '        {',
    '            column(DocumentNo; "No.") { }',
    '        }',
    '    }',
    '',
    '    rendering',
    '    {',
    '        layout("StandardSalesOrderConf.rdlc")',
    '        {',
    '            Type = RDLC;',
    "            LayoutFile = './Sales/Document/StandardSalesOrderConf.rdlc';",
    '        }',
    '        layout("StandardSalesOrderConf.docx")',
    '        {',
    '            Type = Word;',
    "            LayoutFile = './Sales/Document/StandardSalesOrderConf.docx';",
    '        }',
    '        layout("StandardSalesOrderConfEmail.docx")',
    '        {',
    '            Type = Word;',
    "            LayoutFile = './Sales/Document/StandardSalesOrderConfEmail.docx';",
    '        }',
    '    }',
    '}'
].join('\r\n');

const BASE_APP_XLF = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<xliff version="1.2">',
    '  <file datatype="xml" source-language="en-US" target-language="de-DE" original="Base Application">',
    '    <body>',
    '      <group id="body">',
    '        <trans-unit id="Report 1305 - Property 2879900210" size-unit="char" translate="yes" xml:space="preserve">',
    '          <source>Sales - Confirmation</source>',
    '          <target>Verkauf - Auftragsbestätigung</target>',
    '          <note from="Xliff Generator" annotates="general" priority="3">Report Standard Sales - Order Conf. - Property Caption</note>',
    '        </trans-unit>',
    '      </group>',
    '    </body>',
    '  </file>',
    '</xliff>'
].join('\n');

const BASE_APP_ENTRIES = {
    'src/Sales/Document/StandardSalesOrderConf.Report.al': ORDER_CONFIRMATION,
    'src/Sales/Document/StandardSalesOrderConf.rdlc': '<Report>order confirmation</Report>',
    'src/Sales/Document/StandardSalesOrderConf.docx': 'word layout',
    'src/Sales/Document/StandardSalesOrderConfEmail.docx': 'email layout',
    'src/Sales/Document/CopySalesDocument.Report.al': 'report 292 "Copy Sales Document"\n{\n    ProcessingOnly = true;\n}',
    'Translations/Base Application.de-DE.xlf': BASE_APP_XLF
};

const COPY_REPORT = 'Copy report including layout';
const CREATE_EXTENSION = 'Create report extension including layout';
const ORDER_CONFIRMATION_LABEL = 'Report | ID: 1305 | Standard Sales - Order Conf. / Verkauf - Auftragsbestätigung';

function workspaceFiles(folder: string): string[] {
    return fs.existsSync(workspacePath(folder)) ? fs.readdirSync(workspacePath(folder)).sort() : [];
}

suite('Create report: dialog flow', () => {
    let dialogs: FakeDialogs;
    const originalIdSuggestion = ALCodeOutlineExtension.getFirstSuggestedReportId;

    setup(async () => {
        await clearTestWorkspace();
        writeWorkspaceFile('app.json', '{ "name": "My App" }');
        writeWorkspaceFile('src/report/Existing.Report.al', 'report 50000 Existing\n{\n}');
        createAppFile(workspacePath(`.alpackages/${BASE_APP_FILE}`), BASE_APP_ENTRIES);

        // The ID normally comes from the AZ AL Dev Tools extension, which is not available in tests
        ALCodeOutlineExtension.getFirstSuggestedReportId = async () => 50100;

        dialogs = new FakeDialogs();
        LaunchJsonUpdater.initializeRecentlyUsedManager(createFakeExtensionContext());
        await LaunchJsonUpdater.clearObjectCache();
        dialogs.messages.length = 0;
    });

    teardown(() => {
        dialogs.restore();
        ALCodeOutlineExtension.getFirstSuggestedReportId = originalIdSuggestion;
    });

    suiteTeardown(clearTestWorkspace);

    test('copies a report with all its layouts into the folder of the reports', async () => {
        dialogs.pick(COPY_REPORT, 'Standard Sales - Order Conf.').type('My Order Conf');
        await ReportCreator.startCreateReportDialog();

        assert.deepStrictEqual(dialogs.quickPicks[0].labels, [COPY_REPORT, CREATE_EXTENSION]);
        assert.deepStrictEqual(dialogs.quickPicks[1].labels, ['Report | ID: 292 | Copy Sales Document', ORDER_CONFIRMATION_LABEL]);
        assert.strictEqual(dialogs.inputBoxes[0].value, 'Standard Sales - Order Conf.', 'the name of the original report is suggested');

        assert.deepStrictEqual(workspaceFiles('src/report'), [
            'Existing.Report.al', 'MyOrderConf.Report.al', 'MyOrderConf.docx', 'MyOrderConf.rdlc', 'MyOrderConfEmail.docx'
        ]);
        assert.strictEqual(readWorkspaceFile('src/report/MyOrderConf.rdlc'), '<Report>order confirmation</Report>');
        assert.strictEqual(readWorkspaceFile('src/report/MyOrderConfEmail.docx'), 'email layout');

        const report = readWorkspaceFile('src/report/MyOrderConf.Report.al');
        assert.deepStrictEqual(report.split('\r\n').slice(0, 3), [
            'report 50100 "My Order Conf"',
            '{',
            '    // Copied from report 1305: "Standard Sales - Order Conf."'
        ]);
        assert.deepStrictEqual(extractLayoutFiles(report).map(layout => layout.path), [
            './src/report/MyOrderConf.rdlc',
            './src/report/MyOrderConf.docx',
            './src/report/MyOrderConfEmail.docx'
        ]);

        assert.deepStrictEqual(dialogs.messages.map(message => message.text), [
            `Created MyOrderConf.Report.al, MyOrderConf.rdlc, MyOrderConf.docx, MyOrderConfEmail.docx from ${BASE_APP_FILE}.`
        ]);
        assert.ok(vscode.window.activeTextEditor.document.fileName.endsWith('MyOrderConf.Report.al'), 'the new report is opened');
        dialogs.assertAllAnswersUsed();
    });

    test('creates a report extension with one RDLC and one Word layout in the folder for report extensions', async () => {
        fs.mkdirSync(workspacePath('src/reportextension'), { recursive: true });
        dialogs.pick(CREATE_EXTENSION, 'Standard Sales - Order Conf.').type('My Order Conf');
        await ReportCreator.startCreateReportDialog();

        assert.deepStrictEqual(workspaceFiles('src/reportextension'), ['MyOrderConf.ReportExt.al', 'MyOrderConf.docx', 'MyOrderConf.rdlc']);
        assert.strictEqual(readWorkspaceFile('src/reportextension/MyOrderConf.ReportExt.al'), [
            'reportextension 50100 "My Order Conf" extends "Standard Sales - Order Conf."',
            '{',
            "    RDLCLayout = './src/reportextension/MyOrderConf.rdlc';",
            "    WordLayout = './src/reportextension/MyOrderConf.docx';",
            '',
            '    dataset',
            '    {',
            '    }',
            '}',
            ''
        ].join('\n'));
        assert.deepStrictEqual(dialogs.texts('info'), [
            `Created MyOrderConf.ReportExt.al, MyOrderConf.rdlc, MyOrderConf.docx from ${BASE_APP_FILE}.`
        ]);
        assert.deepStrictEqual(workspaceFiles('src/report'), ['Existing.Report.al']);
    });

    test('creates a report extension without layouts for a processing-only report', async () => {
        dialogs.pick(CREATE_EXTENSION, 'Copy Sales Document').type('My Copy');
        await ReportCreator.startCreateReportDialog();

        assert.strictEqual(
            readWorkspaceFile('src/report/MyCopy.ReportExt.al'),
            'reportextension 50100 "My Copy" extends "Copy Sales Document"\n{\n    dataset\n    {\n    }\n}\n'
        );
        assert.deepStrictEqual(dialogs.texts('info'), [`Created MyCopy.ReportExt.al from ${BASE_APP_FILE}.`]);
    });

    test('puts the layouts into the folder that already contains layouts', async () => {
        writeWorkspaceFile('src/layouts/Existing.rdlc', '<Report />');
        dialogs.pick(COPY_REPORT, 'Standard Sales - Order Conf.').type('My Order Conf');
        await ReportCreator.startCreateReportDialog();

        assert.deepStrictEqual(workspaceFiles('src/layouts'), ['Existing.rdlc', 'MyOrderConf.docx', 'MyOrderConf.rdlc', 'MyOrderConfEmail.docx']);
        assert.deepStrictEqual(workspaceFiles('src/report'), ['Existing.Report.al', 'MyOrderConf.Report.al']);
        assert.strictEqual(extractLayoutFiles(readWorkspaceFile('src/report/MyOrderConf.Report.al'))[0].path, './src/layouts/MyOrderConf.rdlc');
    });

    test('asks for the target folders when several folders contain reports or layouts', async () => {
        writeWorkspaceFile('src/sales/Invoice.Report.al', 'report 50001 Invoice\n{\n}');
        writeWorkspaceFile('src/sales/layouts/Invoice.rdlc', '<Report />');
        writeWorkspaceFile('src/layouts/Existing.rdlc', '<Report />');
        dialogs.pick(COPY_REPORT, 'Standard Sales - Order Conf.', 'sales', 'layouts').type('My Order Conf');
        await ReportCreator.startCreateReportDialog();

        assert.strictEqual(dialogs.quickPicks[2].placeHolder, 'Multiple folders with AL files found. Select the target folder:');
        assert.deepStrictEqual(dialogs.quickPicks[2].labels, ['report', 'sales']);
        assert.strictEqual(dialogs.quickPicks[3].placeHolder, 'Multiple folders with layout files found. Select the target folder:');
        assert.deepStrictEqual(workspaceFiles('src/sales'), ['Invoice.Report.al', 'MyOrderConf.Report.al', 'layouts']);
        assert.ok(workspaceFiles('src/layouts').includes('MyOrderConf.rdlc'));
    });

    test('does not overwrite an existing report or its layouts', async () => {
        dialogs.pick(COPY_REPORT, 'Standard Sales - Order Conf.').type('My Order Conf');
        await ReportCreator.startCreateReportDialog();
        writeWorkspaceFile('src/report/MyOrderConf.Report.al', 'my changes');
        writeWorkspaceFile('src/report/MyOrderConf.rdlc', 'my layout changes');

        dialogs.pick(COPY_REPORT, 'Standard Sales - Order Conf.').type('My Order Conf');
        await ReportCreator.startCreateReportDialog();

        assert.strictEqual(readWorkspaceFile('src/report/MyOrderConf.Report.al'), 'my changes');
        assert.strictEqual(readWorkspaceFile('src/report/MyOrderConf.rdlc'), 'my layout changes');
        assert.strictEqual(dialogs.texts('info')[1], 'Nothing was created: MyOrderConf.Report.al and its layouts already exist.');
    });

    test('keeps the ID of the original report when no ID can be suggested', async () => {
        ALCodeOutlineExtension.getFirstSuggestedReportId = originalIdSuggestion;
        dialogs.pick(COPY_REPORT, 'Standard Sales - Order Conf.').type('My Order Conf');
        await ReportCreator.startCreateReportDialog();

        assert.ok(readWorkspaceFile('src/report/MyOrderConf.Report.al').startsWith('report 1305 "My Order Conf"\r\n'));
        assert.deepStrictEqual(dialogs.texts('error'), []);
    });

    test('creates nothing when a dialog is cancelled or the name is empty', async () => {
        dialogs.pick(undefined);
        await ReportCreator.startCreateReportDialog();

        dialogs.pick(COPY_REPORT, undefined);
        await ReportCreator.startCreateReportDialog();

        dialogs.pick(COPY_REPORT, 'Standard Sales - Order Conf.').type(undefined);
        await ReportCreator.startCreateReportDialog();

        dialogs.pick(COPY_REPORT, 'Standard Sales - Order Conf.').type('   ');
        await ReportCreator.startCreateReportDialog();
        assert.strictEqual(dialogs.inputBoxes[1].validationMessage, 'Object name cannot be empty.');

        assert.deepStrictEqual(workspaceFiles('src/report'), ['Existing.Report.al']);
        assert.deepStrictEqual(dialogs.messages, []);
        dialogs.assertAllAnswersUsed();
    });

    test('reports a missing package cache folder', async () => {
        await clearTestWorkspace();
        dialogs.pick(COPY_REPORT);
        await ReportCreator.startCreateReportDialog();

        assert.deepStrictEqual(dialogs.texts('error'), [
            "No .alpackages folder found in workspace. Please check the 'al.packageCachePath' setting if you use a custom path."
        ]);
    });

    test('explains why no reports are offered when the apps contain no source code', async () => {
        await clearTestWorkspace();
        createAppFile(workspacePath('.alpackages/Contoso_Symbols Only_1.0.0.0.app'), { 'SymbolReference.json': '{}' });
        dialogs.pick(COPY_REPORT);
        await ReportCreator.startCreateReportDialog();

        assert.deepStrictEqual(dialogs.texts('info'), [
            'No reports found in any app package. Only apps that include their source code can be read.'
        ]);
    });
});

// ============================================================================
// Analyze report and rename a dataset column
// ============================================================================

const REPORT_FILE = 'src/report/CustomerOverview.Report.al';
const LAYOUT_FILE = 'src/report/CustomerOverview.rdlc';

const REPORT = [
    /*  0 */ 'report 50100 "Customer Overview"',
    /*  1 */ '{',
    /*  2 */ "    RDLCLayout = './src/report/CustomerOverview.rdlc';",
    /*  3 */ '',
    /*  4 */ '    dataset',
    /*  5 */ '    {',
    /*  6 */ '        dataitem(Customer; Customer)',
    /*  7 */ '        {',
    /*  8 */ '            column(No; "No.") { }',
    /*  9 */ '            column(Name; Name) { }',
    /* 10 */ '            column(Unused; Address) { }',
    /* 11 */ '        }',
    /* 12 */ '    }',
    /* 13 */ '}'
].join('\n');

function textRun(value: string, fontFamily: string): string[] {
    return [
        '      <TextRun>',
        `        <Value>${value}</Value>`,
        '        <Style>',
        `          <FontFamily>${fontFamily}</FontFamily>`,
        '        </Style>',
        '      </TextRun>'
    ];
}

function layout(...textRuns: string[][]): string {
    return [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<Report>',
        '  <DataSets>',
        '    <DataSet Name="DataSet_Result">',
        '      <Fields>',
        '        <Field Name="No">',
        '          <DataField>No</DataField>',
        '        </Field>',
        '        <Field Name="Name">',
        '          <DataField>Name</DataField>',
        '        </Field>',
        '      </Fields>',
        '    </DataSet>',
        '  </DataSets>',
        '  <Body>',
        '    <Textbox Name="Textbox1">',
        ...textRuns.reduce((all, lines) => all.concat(lines), []),
        '    </Textbox>',
        '  </Body>',
        '</Report>'
    ].join('\r\n');
}

// One wrong font, one irregular expression, one field that is missing in AL. The column "Unused" is not used.
const LAYOUT = layout(
    textRun('=Fields!No.Value', 'Arial'),
    textRun('=Fields!Name.Value &amp; Fields!Missing.Value', 'Segoe UI'),
    textRun('=Code.GetData', 'Segoe UI')
);

const CLEAN_LAYOUT = layout(
    textRun('=Fields!No.Value', 'Segoe UI'),
    textRun('=Fields!Name.Value &amp; Fields!Unused.Value', 'Segoe UI')
);

const ANALYSIS_ALL = '$(eye) Analyze All';
const ANALYSIS_FONTS = '$(symbol-color) Analyze Report Fonts';
const ANALYSIS_EXPRESSIONS = '$(symbol-keyword) Analyze Expression Irregularities';
const ANALYSIS_DATASET = '$(database) Analyze Dataset Variables';

suite('Analyze report: dialog flow', () => {
    let dialogs: FakeDialogs;

    setup(async () => {
        await clearTestWorkspace();
        writeWorkspaceFile('app.json', '{ "name": "My App" }');
        writeWorkspaceFile(REPORT_FILE, REPORT);
        writeWorkspaceFile(LAYOUT_FILE, LAYOUT);
        dialogs = new FakeDialogs();
    });

    teardown(() => dialogs.restore());
    suiteTeardown(clearTestWorkspace);

    test('analyzes the layout of the report in the editor and fixes all issues', async () => {
        await openWorkspaceFile(REPORT_FILE);
        dialogs.pick('Analyze All', ['Font', 'Expression', 'Unused', 'Missing']).press('Fix Issues');
        await ReportAnalyzer.analyzeReport();

        assert.deepStrictEqual(dialogs.quickPicks[0].labels, [ANALYSIS_ALL, ANALYSIS_FONTS, ANALYSIS_EXPRESSIONS, ANALYSIS_DATASET]);
        assert.deepStrictEqual(dialogs.messages[0], {
            severity: 'info',
            text: "Found 4 issue(s). View details in 'Report Analysis' output panel.",
            buttons: ['Fix Issues', 'Close']
        });
        assert.deepStrictEqual(dialogs.quickPicks[1].labels, [
            '$(symbol-color) Fix Font Issues',
            '$(symbol-keyword) Fix Expression Issues',
            '$(trash) Remove Unused Dataset Variables',
            '$(add) Add Missing Fields to AL Dataset'
        ]);

        const fixedLayout = readWorkspaceFile(LAYOUT_FILE);
        assert.ok(!fixedLayout.includes('Arial'));
        assert.ok(fixedLayout.includes('<Value>=Code.GetData(1,1)</Value>'));
        assert.strictEqual(fixedLayout.split('\r\n').length, LAYOUT.split('\r\n').length, 'the line endings of the layout are kept');

        assert.deepStrictEqual(readWorkspaceFile(REPORT_FILE).split('\n').slice(8, 14), [
            '            column(No; "No.") { }',
            '            column(Name; Name) { }',
            '            column(Missing; Missing)',
            '            {',
            '            }',
            '        }'
        ]);
        assert.strictEqual(
            dialogs.messages[1].text,
            'Report fixes applied: replaced 1 font(s), added a font to 0 style(s); fixed 1 expression(s); '
            + 'removed 1 unused column(s) (the layout dataset is updated with the next build); added 1 column(s), please set their source expressions.'
        );
        dialogs.assertAllAnswersUsed();
    });

    test('applies only the selected fixes', async () => {
        await openWorkspaceFile(REPORT_FILE);
        dialogs.pick('Analyze All', ['Expression']).press('Fix Issues');
        await ReportAnalyzer.analyzeReport();

        const fixedLayout = readWorkspaceFile(LAYOUT_FILE);
        assert.ok(fixedLayout.includes('<FontFamily>Arial</FontFamily>'));
        assert.ok(fixedLayout.includes('<Value>=Code.GetData(1,1)</Value>'));
        assert.strictEqual(readWorkspaceFile(REPORT_FILE), REPORT);
        assert.strictEqual(dialogs.messages[1].text, 'Report fixes applied: fixed 1 expression(s).');
    });

    test('changes nothing when the result is closed or no fix is selected', async () => {
        await openWorkspaceFile(REPORT_FILE);
        dialogs.pick('Analyze All').press('Close');
        await ReportAnalyzer.analyzeReport();

        dialogs.pick('Analyze All', []).press('Fix Issues');
        await ReportAnalyzer.analyzeReport();

        assert.strictEqual(readWorkspaceFile(LAYOUT_FILE), LAYOUT);
        assert.strictEqual(readWorkspaceFile(REPORT_FILE), REPORT);
        assert.strictEqual(dialogs.messages.length, 2, 'only the two result messages are shown');
        dialogs.assertAllAnswersUsed();
    });

    test('keeps the focus in the editor, so that the next command still finds the report', async () => {
        const editor = await openWorkspaceFile(REPORT_FILE);
        dialogs.pick('Analyze All').press('Close');
        await ReportAnalyzer.analyzeReport();

        // The output panel is shown without waiting for it, so a focus change would arrive later
        await new Promise(resolve => setTimeout(resolve, 500));
        assert.strictEqual(vscode.window.activeTextEditor.document.uri.toString(), editor.document.uri.toString());

        dialogs.pick('Analyze Report Fonts').press('Close');
        await ReportAnalyzer.analyzeReport();
        assert.deepStrictEqual(dialogs.texts('warning'), []);
        assert.strictEqual(dialogs.messages[1].text, "Found 1 issue(s). View details in 'Report Analysis' output panel.");
    });

    test('starts from the layout file and finds its report', async () => {
        await openWorkspaceFile(LAYOUT_FILE);
        dialogs.pick('Analyze Dataset Variables').press('Close');
        await ReportAnalyzer.analyzeReport();

        assert.deepStrictEqual(dialogs.quickPicks[0].labels, [ANALYSIS_ALL, ANALYSIS_FONTS, ANALYSIS_EXPRESSIONS, ANALYSIS_DATASET]);
        assert.strictEqual(dialogs.messages[0].text, "Found 2 issue(s). View details in 'Report Analysis' output panel.");
    });

    test('offers no dataset analysis for a layout without a report', async () => {
        writeWorkspaceFile('src/report/Orphan.rdlc', LAYOUT);
        await openWorkspaceFile('src/report/Orphan.rdlc');
        dialogs.pick('Analyze All').press('Close');
        await ReportAnalyzer.analyzeReport();

        assert.deepStrictEqual(dialogs.quickPicks[0].labels, [ANALYSIS_ALL, ANALYSIS_FONTS, ANALYSIS_EXPRESSIONS]);
        assert.strictEqual(dialogs.messages[0].text, "Found 2 issue(s). View details in 'Report Analysis' output panel.");
    });

    test('reports a layout without issues', async () => {
        writeWorkspaceFile(LAYOUT_FILE, CLEAN_LAYOUT);
        await openWorkspaceFile(REPORT_FILE);
        dialogs.pick('Analyze All');
        await ReportAnalyzer.analyzeReport();

        assert.deepStrictEqual(dialogs.messages, [{ severity: 'info', text: 'Report analysis complete: no issues found.', buttons: [] }]);
    });

    test('lets the user choose between several layouts', async () => {
        const report = REPORT.replace(
            "    RDLCLayout = './src/report/CustomerOverview.rdlc';",
            [
                '    rendering',
                '    {',
                "        layout(First) { Type = RDLC; LayoutFile = './src/report/CustomerOverview.rdlc'; }",
                "        layout(Second) { Type = RDLC; LayoutFile = './src/report/Second.rdlc'; }",
                '    }'
            ].join('\n')
        );
        writeWorkspaceFile(REPORT_FILE, report);
        writeWorkspaceFile('src/report/Second.rdlc', CLEAN_LAYOUT);
        await openWorkspaceFile(REPORT_FILE);
        dialogs.pick('Second.rdlc', 'Analyze All');
        await ReportAnalyzer.analyzeReport();

        assert.strictEqual(dialogs.quickPicks[0].placeHolder, 'Multiple layouts found. Select which one to analyze:');
        assert.deepStrictEqual(dialogs.quickPicks[0].labels, ['CustomerOverview.rdlc', 'Second.rdlc']);
        // The selected layout has no issues. The dataset is compared with the other layout as well, which uses a field that AL does not define.
        assert.deepStrictEqual(dialogs.texts('info'), ["Found 1 issue(s). View details in 'Report Analysis' output panel."]);
    });

    test('compares the layout of a report extension with the columns of the extension and its base report', async () => {
        writeWorkspaceFile('src/report/CustomerOverviewExt.ReportExt.al', [
            'reportextension 50101 "Customer Overview Ext" extends "Customer Overview"',
            '{',
            "    RDLCLayout = './src/report/CustomerOverviewExt.rdlc';",
            '',
            '    dataset',
            '    {',
            '        add(Customer)',
            '        {',
            '            column(City; City) { }',
            '            column(PostCode; "Post Code") { }',
            '        }',
            '    }',
            '}'
        ].join('\n'));
        writeWorkspaceFile('src/report/CustomerOverviewExt.rdlc', layout(textRun('=Fields!No.Value &amp; Fields!City.Value &amp; Fields!Other.Value', 'Segoe UI')));
        await openWorkspaceFile('src/report/CustomerOverviewExt.ReportExt.al');
        dialogs.pick('Analyze Dataset Variables', ['Unused']).press('Fix Issues');
        await ReportAnalyzer.analyzeReport();

        assert.strictEqual(dialogs.messages[0].text, "Found 2 issue(s). View details in 'Report Analysis' output panel.");
        assert.deepStrictEqual(dialogs.quickPicks[1].labels, ['$(trash) Remove Unused Dataset Variables', '$(add) Add Missing Fields to AL Dataset']);
        const extension = readWorkspaceFile('src/report/CustomerOverviewExt.ReportExt.al');
        assert.ok(extension.includes('column(City; City)'));
        assert.ok(!extension.includes('PostCode'), 'only the unused column of the extension is removed');
        assert.strictEqual(readWorkspaceFile(REPORT_FILE), REPORT, 'the base report stays unchanged');
    });

    test('explains why a file cannot be analyzed', async () => {
        const cases: Array<{ file: string; content: string; severity: 'info' | 'warning' | 'error'; message: RegExp }> = [
            { file: 'src/Helper.Codeunit.al', content: 'codeunit 50102 Helper\n{\n}', severity: 'warning', message: /^This AL file does not appear to be a report or report extension\.$/ },
            { file: 'src/Batch.Report.al', content: 'report 50103 Batch\n{\n    ProcessingOnly = true;\n}', severity: 'info', message: /^This is a processing-only report\./ },
            { file: 'src/WordOnly.Report.al', content: "report 50104 WordOnly\n{\n    WordLayout = './src/WordOnly.docx';\n}", severity: 'error', message: /^Layout file\(s\) not found\. Searched for: .*WordOnly\.docx$/ },
            { file: 'src/Lost.Report.al', content: "report 50105 Lost\n{\n    RDLCLayout = './src/Lost.rdlc';\n}", severity: 'error', message: /^Layout file\(s\) not found\. Searched for: .*Lost\.rdlc$/ },
            { file: 'notes.txt', content: 'notes', severity: 'warning', message: /^This command only works with \.al, \.rdl, or \.rdlc files\.$/ }
        ];

        for (const testCase of cases) {
            writeWorkspaceFile(testCase.file, testCase.content);
            await openWorkspaceFile(testCase.file);
            dialogs.messages.length = 0;
            await ReportAnalyzer.analyzeReport();

            assert.strictEqual(dialogs.messages.length, 1, testCase.file);
            assert.strictEqual(dialogs.messages[0].severity, testCase.severity, testCase.file);
            assert.ok(testCase.message.test(dialogs.messages[0].text), `${testCase.file}: ${dialogs.messages[0].text}`);
        }
        assert.strictEqual(dialogs.quickPicks.length, 0, 'no analysis is offered');
    });
});

suite('Rename report column: dialog flow', () => {
    let dialogs: FakeDialogs;
    const NAME_COLUMN_LINE = 9;

    setup(async () => {
        await clearTestWorkspace();
        writeWorkspaceFile('app.json', '{ "name": "My App" }');
        writeWorkspaceFile(REPORT_FILE, REPORT);
        writeWorkspaceFile(LAYOUT_FILE, LAYOUT);
        dialogs = new FakeDialogs();
    });

    teardown(() => dialogs.restore());
    suiteTeardown(clearTestWorkspace);

    test('renames the column of the cursor line in the report and in its layout', async () => {
        const editor = await openWorkspaceFile(REPORT_FILE);
        setCursor(editor, NAME_COLUMN_LINE, 30);
        dialogs.type('CustomerName');
        await renameReportColumn();

        assert.deepStrictEqual(dialogs.inputBoxes, [{ prompt: "Rename 'Name' to:", value: 'Name' }]);
        assert.strictEqual(editor.document.lineAt(NAME_COLUMN_LINE).text, '            column(CustomerName; Name) { }');

        const renamedLayout = readWorkspaceFile(LAYOUT_FILE);
        assert.ok(renamedLayout.includes('<Field Name="CustomerName">'));
        assert.ok(renamedLayout.includes('<DataField>CustomerName</DataField>'));
        assert.ok(renamedLayout.includes('=Fields!CustomerName.Value &amp; Fields!Missing.Value'));
        assert.ok(renamedLayout.includes('<Field Name="No">'), 'other fields stay unchanged');
        assert.deepStrictEqual(dialogs.texts('info'), ["Renamed 'Name' to 'CustomerName' in the AL file and in 1 layout file(s)."]);
    });

    test('renames a column that no layout uses in the report only', async () => {
        const editor = await openWorkspaceFile(REPORT_FILE);
        setCursor(editor, NAME_COLUMN_LINE + 1);
        dialogs.type('Address');
        await renameReportColumn();

        assert.strictEqual(editor.document.lineAt(NAME_COLUMN_LINE + 1).text, '            column(Address; Address) { }');
        assert.strictEqual(readWorkspaceFile(LAYOUT_FILE), LAYOUT);
        assert.deepStrictEqual(dialogs.texts('info'), ["Renamed 'Unused' to 'Address' in the AL file. No layout file uses this column."]);
    });

    test('changes nothing for an invalid, unchanged or cancelled name', async () => {
        const editor = await openWorkspaceFile(REPORT_FILE);
        setCursor(editor, NAME_COLUMN_LINE);

        dialogs.type('1 Name');
        await renameReportColumn();
        assert.strictEqual(dialogs.inputBoxes[0].validationMessage, 'Invalid name format.');

        dialogs.type('Name');
        await renameReportColumn();
        dialogs.type(undefined);
        await renameReportColumn();

        assert.strictEqual(editor.document.getText(), REPORT);
        assert.strictEqual(readWorkspaceFile(LAYOUT_FILE), LAYOUT);
        assert.deepStrictEqual(dialogs.messages, []);
    });

    test('explains where the command can be used', async () => {
        const editor = await openWorkspaceFile(REPORT_FILE);
        setCursor(editor, 6);
        await renameReportColumn();

        writeWorkspaceFile('src/Helper.Codeunit.al', 'codeunit 50102 Helper\n{\n}');
        await openWorkspaceFile('src/Helper.Codeunit.al');
        await renameReportColumn();

        assert.deepStrictEqual(dialogs.texts('error'), [
            'Rename is only supported for columns within dataitems in the dataset. Please place the cursor in the line of the column.',
            'Rename is only supported for AL Report files.'
        ]);
        assert.strictEqual(dialogs.inputBoxes.length, 0);
    });
});
