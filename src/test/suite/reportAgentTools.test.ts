import * as assert from 'assert';
import * as fs from 'fs';
import * as vscode from 'vscode';
import { ALCodeOutlineExtension } from '../../al_code_outline/devToolsExtensionContext';
import { extractLayoutFiles } from '../../al/report/reportLayoutFiles';
import { ReportAnalyzer } from '../../report/reportAnalyzer';
import { renameDatasetColumn } from '../../report/reportDataset';
import { ReportDiagnostics } from '../../report/reportDiagnostics';
import { findDatasetFindings, findExpressionFindings, findFontFindings, summarizeFindings } from '../../report/reportFindings';
import { summarizeLayout } from '../../report/reportLayoutSummary';
import {
    analyzeReportForAgent,
    copyReportForAgent,
    fixReportFontsForAgent,
    getReportLayoutForAgent,
    registerReportTools,
    renameReportColumnForAgent,
    REPORT_TOOLS
} from '../../report/reportTools';
import { clearTestWorkspace, createAppFile, FakeDialogs, openWorkspaceFile, readWorkspaceFile, workspacePath, writeWorkspaceFile } from './testHelper';

const REPORT_FILE = 'src/report/CustomerOverview.Report.al';
const LAYOUT_FILE = 'src/report/CustomerOverview.rdlc';

const REPORT = [
    'report 50100 "Customer Overview"',
    '{',
    "    RDLCLayout = './src/report/CustomerOverview.rdlc';",
    '',
    '    dataset',
    '    {',
    '        dataitem(Customer; Customer)',
    '        {',
    '            column(No; "No.") { }',
    '            column(Name; Name) { }',
    '            column(Balance; "Balance (LCY)") { }',
    '            column(Unused; Address) { }',
    '        }',
    '    }',
    '}'
].join('\n');

// One wrong font, one style without a font, one irregular expression, one field that is missing in AL
// and is used in two places. The column "Unused" is not used, "Balance" only through its Format field.
const LAYOUT = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<Report>',
    '  <DataSets>',
    '    <DataSet Name="DataSet_Result">',
    '      <Fields>',
    '        <Field Name="No"><DataField>No</DataField></Field>',
    '        <Field Name="Name"><DataField>Name</DataField></Field>',
    '        <Field Name="Balance"><DataField>Balance</DataField></Field>',
    '        <Field Name="BalanceFormat"><DataField>BalanceFormat</DataField></Field>',
    '      </Fields>',
    '    </DataSet>',
    '  </DataSets>',
    '  <ReportParameters>',
    '    <ReportParameter Name="TitleLbl" />',
    '  </ReportParameters>',
    '  <Code>Public Function BlankZero(ByVal Value As Decimal)',
    '    Return Value',
    'End Function',
    '',
    'Shared Sub SetData(ByVal NewData As String)',
    'End Sub</Code>',
    '  <Body>',
    '    <Tablix Name="CustomerTable">',
    '      <TablixColumns>',
    '        <TablixColumn><Width>5cm</Width></TablixColumn>',
    '        <TablixColumn><Width>5cm</Width></TablixColumn>',
    '      </TablixColumns>',
    '      <TablixRows>',
    '        <TablixRow>',
    '          <Textbox Name="CustomerNo">',
    '            <TextRun>',
    '              <Value>=Fields!No.Value</Value>',
    '              <Style>',
    '                <FontFamily>Arial</FontFamily>',
    '              </Style>',
    '            </TextRun>',
    '          </Textbox>',
    '          <Tablix Name="BalanceTable">',
    '            <TablixColumns>',
    '              <TablixColumn><Width>5cm</Width></TablixColumn>',
    '            </TablixColumns>',
    '            <TablixRows>',
    '              <TablixRow>',
    '                <Textbox Name="Balance">',
    '                  <TextRun>',
    '                    <Value>=Fields!Name.Value &amp; ": " &amp; Fields!Missing.Value</Value>',
    '                    <Style>',
    '                      <Format>=Fields!BalanceFormat.Value</Format>',
    '                    </Style>',
    '                  </TextRun>',
    '                  <Visibility>',
    '                    <Hidden>=IsNothing(Fields!Missing.Value)</Hidden>',
    '                  </Visibility>',
    '                </Textbox>',
    '              </TablixRow>',
    '            </TablixRows>',
    '            <Group Name="Details" />',
    '          </Tablix>',
    '        </TablixRow>',
    '      </TablixRows>',
    '      <Group Name="Customer">',
    '        <GroupExpression>=Fields!No.Value</GroupExpression>',
    '      </Group>',
    '      <DataSetName>DataSet_Result</DataSetName>',
    '    </Tablix>',
    '  </Body>',
    '  <PageHeader>',
    '    <Textbox Name="Title">',
    '      <TextRun>',
    '        <Value>=Parameters!TitleLbl.Value</Value>',
    '        <Style>',
    '          <FontFamily>Segoe UI</FontFamily>',
    '        </Style>',
    '      </TextRun>',
    '      <TextRun>',
    '        <Value>=Code.GetData</Value>',
    '        <Style>',
    '          <FontFamily>Segoe UI</FontFamily>',
    '        </Style>',
    '      </TextRun>',
    '    </Textbox>',
    '  </PageHeader>',
    '  <PageWidth>21cm</PageWidth>',
    '  <PageHeight>29.7cm</PageHeight>',
    '</Report>'
].join('\r\n');

/** Zero-based number of the first line that contains the text */
function lineOf(content: string, text: string): number {
    const lineNo = content.split('\n').findIndex(line => line.includes(text));
    assert.notStrictEqual(lineNo, -1, `"${text}" not found`);
    return lineNo;
}

const ARIAL_LINE = lineOf(LAYOUT, '<FontFamily>Arial</FontFamily>');
const STYLE_WITHOUT_FONT_LINE = lineOf(LAYOUT, '<Format>=Fields!BalanceFormat.Value</Format>') - 1;
const EXPRESSION_LINE = lineOf(LAYOUT, '=Code.GetData');
const MISSING_FIELD_LINE = lineOf(LAYOUT, 'Fields!Missing.Value');
const UNUSED_COLUMN_LINE = lineOf(REPORT, 'column(Unused');

function reportProblems(relativePath: string): vscode.Diagnostic[] {
    return vscode.languages.getDiagnostics(vscode.Uri.file(workspacePath(relativePath)))
        .filter(diagnostic => diagnostic.source === ReportDiagnostics.SOURCE)
        .sort((a, b) => a.range.start.line - b.range.start.line);
}

async function waitFor(condition: () => boolean, description: string): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt++) {
        if (condition()) {
            return;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.fail(`Timeout while waiting for: ${description}`);
}

suite('Report findings', () => {
    test('locates wrong fonts and styles without a font in the layout', () => {
        const findings = findFontFindings(LAYOUT);
        assert.deepStrictEqual(findings.map(finding => [finding.code, finding.line, finding.message]), [
            ['font', ARIAL_LINE, 'Font "Arial" should be Segoe UI'],
            ['style-without-font', STYLE_WITHOUT_FONT_LINE, 'Style without font family (falls back to Arial)']
        ]);

        const lines = LAYOUT.split('\n');
        const [font, style] = findings;
        assert.strictEqual(lines[font.line].substr(font.column, font.length), '<FontFamily>Arial</FontFamily>');
        assert.strictEqual(lines[style.line].substr(style.column, style.length), '<Style>');
        assert.ok(findings.every(finding => finding.file === 'layout' && finding.severity === 'warning'));
    });

    test('locates irregular expressions in the layout', () => {
        const findings = findExpressionFindings(LAYOUT);
        assert.strictEqual(findings.length, 1);
        assert.strictEqual(findings[0].message, 'Code.GetData without parameters - Code.GetData');
        assert.strictEqual(findings[0].severity, 'error');
        assert.strictEqual(LAYOUT.split('\n')[findings[0].line].substr(findings[0].column, findings[0].length), 'Code.GetData');
    });

    test('locates unused columns in AL and missing fields in the layout', () => {
        const dataset = findDatasetFindings(LAYOUT, REPORT);
        assert.deepStrictEqual(dataset.unusedColumns, ['Unused']);
        assert.deepStrictEqual(dataset.missingFields, ['Missing']);
        assert.strictEqual(dataset.columnCount, 4);
        assert.strictEqual(dataset.usedFieldCount, 4);

        const [unused, missing] = dataset.findings;
        assert.deepStrictEqual(
            { code: unused.code, file: unused.file, severity: unused.severity, line: unused.line, message: unused.message },
            { code: 'unused-column', file: 'al', severity: 'info', line: UNUSED_COLUMN_LINE, message: 'Column "Unused" is not used in the layout' }
        );
        assert.strictEqual(REPORT.split('\n')[unused.line].substr(unused.column, unused.length), 'Unused');

        assert.deepStrictEqual(
            { code: missing.code, file: missing.file, severity: missing.severity, line: missing.line, count: missing.count },
            { code: 'missing-column', file: 'layout', severity: 'error', line: MISSING_FIELD_LINE, count: 2 }
        );
        assert.strictEqual(missing.message, 'Fields!Missing is used in the layout (2 places) but is not a column of the AL dataset');
        assert.strictEqual(LAYOUT.split('\n')[missing.line].substr(missing.column, missing.length), 'Fields!Missing');
    });

    test('a field that is missing in a report extension can come from the base report', () => {
        const extension = 'reportextension 50101 Ext extends "Customer Overview"\n{\n    dataset\n    {\n        add(Customer)\n        {\n            column(Missing; City) { }\n            column(Extra; County) { }\n        }\n    }\n}';
        const dataset = findDatasetFindings(LAYOUT, extension, REPORT);
        assert.deepStrictEqual(dataset.missingFields, []);
        assert.deepStrictEqual(dataset.unusedColumns, ['Extra'], 'unused columns of the base report are not reported');
        assert.strictEqual(dataset.columnCount, 6);
    });

    test('groups the fonts and lists everything else with one-based lines for an agent', () => {
        const twoArial = LAYOUT.replace('<FontFamily>Segoe UI</FontFamily>', '<FontFamily>Arial</FontFamily>');
        const findings = [...findFontFindings(twoArial), ...findExpressionFindings(twoArial), ...findDatasetFindings(twoArial, REPORT).findings];

        assert.deepStrictEqual(summarizeFindings(findings), {
            missingColumns: [{ name: 'Missing', firstLine: MISSING_FIELD_LINE + 1, uses: 2 }],
            unusedColumns: [{ name: 'Unused', line: UNUSED_COLUMN_LINE + 1 }],
            expressions: [{ line: EXPRESSION_LINE + 1, problem: 'Code.GetData without parameters - Code.GetData' }],
            fonts: [{ font: 'Arial', count: 2, firstLine: ARIAL_LINE + 1 }],
            stylesWithoutFont: [STYLE_WITHOUT_FONT_LINE + 1]
        });
    });

    test('renames a dataset column in AL without touching its source or similar names', () => {
        const report = REPORT.replace('column(Name; Name) { }', 'column(Name; Name) { }\n            column(NameAndCity; Name + City) { }');
        const renamed = renameDatasetColumn(report, 'name', 'CustomerName');
        assert.strictEqual(renamed.oldName, 'Name', 'the name as written in AL');
        assert.ok(renamed.content.includes('column(CustomerName; Name) { }'));
        assert.ok(renamed.content.includes('column(NameAndCity; Name + City) { }'));
        assert.strictEqual(renamed.content.length, report.length + 'Customer'.length);
        assert.strictEqual(renameDatasetColumn(report, 'DoesNotExist', 'NewName'), undefined);
    });
});

suite('Report layout summary', () => {
    const summary = summarizeLayout(LAYOUT);

    test('lists dataset fields, parameters, fonts, code functions and the page', () => {
        assert.deepStrictEqual(summary.dataSets, [{ name: 'DataSet_Result', fields: ['No', 'Name', 'Balance', 'BalanceFormat'] }]);
        assert.deepStrictEqual(summary.parameters, ['TitleLbl']);
        assert.deepStrictEqual(summary.fonts, { 'Arial': 1, 'Segoe UI': 2 });
        assert.deepStrictEqual(summary.codeFunctions, ['BlankZero', 'SetData']);
        assert.deepStrictEqual(summary.page, { width: '21cm', height: '29.7cm', header: true, footer: false });
        assert.strictEqual(summary.lines, LAYOUT.split('\n').length);
    });

    test('describes nested tablixes with their own columns, rows and groups', () => {
        assert.deepStrictEqual(summary.tablixes, [
            {
                name: 'CustomerTable',
                line: lineOf(LAYOUT, '<Tablix Name="CustomerTable">') + 1,
                columns: 2,
                rows: 1,
                groups: [{ name: 'Customer', expressions: ['=Fields!No.Value'] }],
                dataSet: 'DataSet_Result'
            },
            {
                name: 'BalanceTable',
                line: lineOf(LAYOUT, '<Tablix Name="BalanceTable">') + 1,
                columns: 1,
                rows: 1,
                groups: [{ name: 'Details' }],
                parent: 'CustomerTable'
            }
        ]);
    });

    test('lists the textboxes with value, line, innermost tablix, section and visibility', () => {
        assert.strictEqual(summary.textboxCount, 3);
        assert.deepStrictEqual(summary.textboxes, [
            { name: 'CustomerNo', line: lineOf(LAYOUT, '<Textbox Name="CustomerNo">') + 1, value: '=Fields!No.Value', tablix: 'CustomerTable' },
            {
                name: 'Balance',
                line: lineOf(LAYOUT, '<Textbox Name="Balance">') + 1,
                value: '=Fields!Name.Value & ": " & Fields!Missing.Value',
                tablix: 'BalanceTable',
                hidden: '=IsNothing(Fields!Missing.Value)'
            },
            { name: 'Title', line: lineOf(LAYOUT, '<Textbox Name="Title">') + 1, value: '=Parameters!TitleLbl.Value =Code.GetData', section: 'header' }
        ]);
        assert.strictEqual(summary.note, undefined);
    });

    test('the search lists only the textboxes whose name or value contains the text', () => {
        assert.deepStrictEqual(summarizeLayout(LAYOUT, 'fields!missing').textboxes.map(textbox => textbox.name), ['Balance']);
        assert.deepStrictEqual(summarizeLayout(LAYOUT, 'title').textboxes.map(textbox => textbox.name), ['Title']);

        const noMatch = summarizeLayout(LAYOUT, 'DoesNotExist');
        assert.deepStrictEqual(noMatch.textboxes, []);
        assert.strictEqual(noMatch.textboxCount, 3, 'the total number is still reported');
        assert.strictEqual(noMatch.dataSets[0].fields.length, 4);
    });

    test('limits the number of listed textboxes and the length of their values', () => {
        const textbox = (index: number) => `<Textbox Name="T${index}"><Value>${index === 0 ? 'x'.repeat(400) : 'Text'}</Value></Textbox>`;
        const large = summarizeLayout(`<Report>\n${Array.from({ length: 320 }, (_, index) => textbox(index)).join('\n')}\n</Report>`);

        assert.strictEqual(large.textboxCount, 320);
        assert.strictEqual(large.textboxes.length, 300);
        assert.strictEqual(large.note, 'Only the first 300 of 320 textboxes are listed. Use the search to narrow them down.');
        assert.strictEqual(large.textboxes[0].value, 'x'.repeat(300) + '...');
        assert.strictEqual(large.textboxes[299].line, 301);
    });
});

suite('Report problems and agent tools', () => {
    let dialogs: FakeDialogs;

    setup(async () => {
        await clearTestWorkspace();
        ReportDiagnostics.get().clear();
        writeWorkspaceFile('app.json', '{ "name": "My App" }');
        writeWorkspaceFile(REPORT_FILE, REPORT);
        writeWorkspaceFile(LAYOUT_FILE, LAYOUT);
        dialogs = new FakeDialogs();
    });

    teardown(() => {
        dialogs.restore();
        ReportDiagnostics.get().clear();
    });

    suiteTeardown(clearTestWorkspace);

    // ------------------------------------------------------------------------
    // Problems panel
    // ------------------------------------------------------------------------

    test('the analysis command shows its findings in the Problems panel', async () => {
        await openWorkspaceFile(REPORT_FILE);
        dialogs.pick('Analyze All').press('Close');
        await ReportAnalyzer.analyzeReport();

        assert.strictEqual(dialogs.messages[0].text, "Found 5 issue(s). View details in 'Report Analysis' output panel.");
        assert.deepStrictEqual(
            reportProblems(LAYOUT_FILE).map(problem => [problem.range.start.line, problem.code, problem.severity, problem.message]),
            [
                [ARIAL_LINE, 'font', vscode.DiagnosticSeverity.Warning, 'Font "Arial" should be Segoe UI'],
                [MISSING_FIELD_LINE, 'missing-column', vscode.DiagnosticSeverity.Error, 'Fields!Missing is used in the layout (2 places) but is not a column of the AL dataset'],
                [STYLE_WITHOUT_FONT_LINE, 'style-without-font', vscode.DiagnosticSeverity.Warning, 'Style without font family (falls back to Arial)'],
                [EXPRESSION_LINE, 'expression', vscode.DiagnosticSeverity.Error, 'Code.GetData without parameters - Code.GetData']
            ]
        );

        const [unused] = reportProblems(REPORT_FILE);
        assert.strictEqual(reportProblems(REPORT_FILE).length, 1);
        assert.strictEqual(unused.message, 'Column "Unused" is not used in the layout');
        assert.strictEqual(unused.severity, vscode.DiagnosticSeverity.Information);
        assert.deepStrictEqual([unused.range.start.line, unused.range.end.character - unused.range.start.character], [UNUSED_COLUMN_LINE, 'Unused'.length]);
    });

    test('only the selected analysis is shown, and it replaces the problems of the analysis before', async () => {
        await openWorkspaceFile(REPORT_FILE);
        dialogs.pick('Analyze All').press('Close');
        await ReportAnalyzer.analyzeReport();
        dialogs.pick('Analyze Report Fonts').press('Close');
        await ReportAnalyzer.analyzeReport();

        assert.deepStrictEqual(reportProblems(LAYOUT_FILE).map(problem => problem.code), ['font', 'style-without-font']);
        assert.deepStrictEqual(reportProblems(REPORT_FILE), []);
    });

    test('fixed issues disappear from the Problems panel', async () => {
        await openWorkspaceFile(REPORT_FILE);
        dialogs.pick('Analyze All', ['Font', 'Expression', 'Unused']).press('Fix Issues');
        await ReportAnalyzer.analyzeReport();

        assert.deepStrictEqual(reportProblems(LAYOUT_FILE).map(problem => problem.code), ['missing-column']);
        assert.deepStrictEqual(reportProblems(REPORT_FILE), []);
    });

    test('replacing and deleting a layout on disk updates the problems', async function () {
        this.timeout(15000);
        await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) });
        assert.strictEqual(reportProblems(LAYOUT_FILE).length, 4);
        const replacement = writeWorkspaceFile(`${LAYOUT_FILE}.tmp`, LAYOUT.replace('<FontFamily>Arial</FontFamily>', '<FontFamily>Segoe UI</FontFamily>'));
        fs.renameSync(replacement, workspacePath(LAYOUT_FILE));
        await waitFor(() => reportProblems(LAYOUT_FILE).length === 3, 'the replacement layout to be analyzed');
        fs.unlinkSync(workspacePath(LAYOUT_FILE));
        await waitFor(() => reportProblems(LAYOUT_FILE).length === 0 && reportProblems(REPORT_FILE).length === 0, 'the deleted layout to clear the report problems');
    });

    test('a change of the files on disk updates the problems', async function () {
        this.timeout(15000);
        await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) });
        assert.strictEqual(reportProblems(LAYOUT_FILE).length, 4);

        // Like an agent or git: the files change on disk, no editor is involved
        writeWorkspaceFile(LAYOUT_FILE, LAYOUT.replace('<FontFamily>Arial</FontFamily>', '<FontFamily>Segoe UI</FontFamily>'));
        await waitFor(() => reportProblems(LAYOUT_FILE).length === 3, 'the font problem to disappear');

        writeWorkspaceFile(REPORT_FILE, REPORT.replace('column(Unused; Address) { }', 'column(Missing; Address) { }'));
        await waitFor(() => reportProblems(LAYOUT_FILE).length === 2 && reportProblems(REPORT_FILE).length === 0, 'the dataset problems to disappear');
        assert.deepStrictEqual(reportProblems(LAYOUT_FILE).map(problem => problem.code), ['style-without-font', 'expression']);
    });

    suite('Report refresh notifications', () => {
        let diagnostics: ReportDiagnostics;
        let cleanup: Array<() => void>;

        setup(() => {
            diagnostics = ReportDiagnostics.get();
            cleanup = [];
        });

        teardown(() => cleanup.reverse().forEach(restore => restore()));

        function waitForProblems(condition: () => boolean): Promise<void> {
            if (condition()) {
                return Promise.resolve();
            }
            return new Promise(resolve => {
                const listener = vscode.languages.onDidChangeDiagnostics(() => {
                    if (condition()) {
                        listener.dispose();
                        resolve();
                    }
                });
                cleanup.push(() => listener.dispose());
            });
        }

        function controlWorkspaceWatcher(): vscode.EventEmitter<vscode.Uri> {
            const previous = diagnostics;
            const createWatcher = vscode.workspace.createFileSystemWatcher;
            const changes = new vscode.EventEmitter<vscode.Uri>();
            cleanup.push(() => {
                changes.dispose();
                if (diagnostics !== previous) {
                    diagnostics.dispose();
                }
                ReportDiagnostics['instance'] = previous;
            });
            // Deliver the workspace event even when the recursive watcher misses the new tree.
            try {
                vscode.workspace.createFileSystemWatcher = () => ({
                    ignoreCreateEvents: true, ignoreChangeEvents: false, ignoreDeleteEvents: true,
                    onDidChange: changes.event,
                    onDidCreate: () => new vscode.Disposable(() => {}),
                    onDidDelete: () => new vscode.Disposable(() => {}),
                    dispose: () => changes.dispose()
                });
                ReportDiagnostics['instance'] = undefined;
                diagnostics = ReportDiagnostics.get();
            } finally {
                vscode.workspace.createFileSystemWatcher = createWatcher;
            }
            return changes;
        }

        test('watching follows a replaced ancestor directory', async () => {
            const changes = controlWorkspaceWatcher();
            const layoutPath = workspacePath(LAYOUT_FILE);
            diagnostics.publish({ layoutPath, otherLayoutFiles: [], types: ['fonts'], findings: findFontFindings(LAYOUT) });
            assert.strictEqual(reportProblems(LAYOUT_FILE)[0].message, 'Font "Arial" should be Segoe UI');
            fs.renameSync(workspacePath('src'), workspacePath('backup'));
            writeWorkspaceFile(LAYOUT_FILE, LAYOUT.replace('Arial', 'Tahoma'));
            changes.fire(vscode.Uri.file(layoutPath));
            await waitForProblems(() => reportProblems(LAYOUT_FILE)[0]?.message.includes('Tahoma'));

            writeWorkspaceFile(LAYOUT_FILE, LAYOUT.replace('Arial', 'Verdana'));
            // Linux must observe the next edit through the rebound native handle.
            if (process.platform !== 'linux') {
                changes.fire(vscode.Uri.file(layoutPath));
            }
            await waitForProblems(() => reportProblems(LAYOUT_FILE)[0]?.message.includes('Verdana'));
        });

        // Deliver exactly one notification per write, independently of platform and timing.
        function controlNotifications(): (filePath: string) => void {
            const schedule = diagnostics['schedule'];
            cleanup.push(() => { diagnostics['schedule'] = schedule; });
            diagnostics['schedule'] = () => {};
            return schedule.bind(diagnostics);
        }

        function pauseBaseLookup(controlEvents = true) {
            const extension = writeWorkspaceFile('src/report/Overview.ReportExt.al', [
                'reportextension 50101 OverviewExt extends "Customer Overview"',
                '{',
                "    RDLCLayout = './src/report/CustomerOverview.rdlc';",
                '    dataset { add(Customer) {',
                '        column(Missing; City) { }',
                '    } }',
                '}'
            ].join('\n'));
            let started: () => void;
            let resume: () => void;
            const reading = new Promise<void>(resolve => { started = resolve; });
            const paused = new Promise<void>(resolve => { resume = resolve; });
            const findFiles = vscode.workspace.findFiles;
            cleanup.push(() => {
                resume();
                vscode.workspace.findFiles = findFiles;
            });
            vscode.workspace.findFiles = async () => {
                started();
                await paused;
                return [vscode.Uri.file(workspacePath(REPORT_FILE))];
            };
            return { extension, reading, resume, notify: controlEvents ? controlNotifications() : undefined };
        }

        test('explicit refresh waits for a newer disk change', async () => {
            const { extension, reading, resume, notify } = pauseBaseLookup();
            const layoutPath = workspacePath(LAYOUT_FILE);
            diagnostics.publish({ layoutPath, alPath: extension, otherLayoutFiles: [], types: ['fonts', 'dataset'], findings: findFontFindings(LAYOUT) });
            const refresh = diagnostics.refreshFile(layoutPath);
            await reading;

            // A different report must finish even while this extension's lookup is paused.
            const other = 'src/report/Independent.rdlc';
            const otherPath = writeWorkspaceFile(other, LAYOUT);
            diagnostics.publish({ layoutPath: otherPath, otherLayoutFiles: [], types: ['fonts'], findings: findFontFindings(LAYOUT) });
            writeWorkspaceFile(other, LAYOUT.replace('Arial', 'Verdana'));
            await diagnostics.refreshFile(otherPath);
            assert.strictEqual(reportProblems(other)[0].message, 'Font "Verdana" should be Segoe UI');

            writeWorkspaceFile(LAYOUT_FILE, LAYOUT.replace('Arial', 'Tahoma'));
            notify(layoutPath);
            resume();
            await refresh;
            assert.strictEqual(reportProblems(LAYOUT_FILE)[0].message, 'Font "Tahoma" should be Segoe UI');

            // Completing the extension refresh must leave the other layout's replacement window open.
            const lookup = pauseBaseLookup();
            const active = diagnostics.refreshFile(layoutPath);
            await lookup.reading;
            fs.unlinkSync(otherPath);
            notify(otherPath);
            lookup.resume();
            await active;
            assert.strictEqual(reportProblems(other)[0].message, 'Font "Verdana" should be Segoe UI');
            writeWorkspaceFile(other, LAYOUT.replace('Arial', 'Calibri'));
            notify(otherPath);
            await waitForProblems(() => reportProblems(other)[0]?.message.includes('Calibri'));
        });

        test('explicit refresh follows a replaced ancestor', async () => {
            const changes = controlWorkspaceWatcher();
            const { extension, reading, resume } = pauseBaseLookup(false);
            const layoutPath = workspacePath(LAYOUT_FILE);
            diagnostics.publish({ layoutPath, alPath: extension, otherLayoutFiles: [], types: ['fonts', 'dataset'], findings: findFontFindings(LAYOUT) });
            const refresh = diagnostics.refreshFile(layoutPath);
            await reading;

            fs.renameSync(workspacePath('src'), workspacePath('backup'));
            writeWorkspaceFile(REPORT_FILE, REPORT);
            writeWorkspaceFile('src/report/Overview.ReportExt.al', readWorkspaceFile('backup/report/Overview.ReportExt.al'));
            writeWorkspaceFile(LAYOUT_FILE, LAYOUT.replace('Arial', 'Verdana'));
            // On Linux the identity check at commit is the first indication of the move.
            if (process.platform !== 'linux') {
                changes.fire(vscode.Uri.file(layoutPath));
            }
            resume();
            await refresh;
            assert.strictEqual(reportProblems(LAYOUT_FILE)[0].message, 'Font "Verdana" should be Segoe UI');
        });

        test('a late agent result preserves newer editor findings', async () => {
            const { extension, reading, resume, notify } = pauseBaseLookup();
            const layoutPath = workspacePath(LAYOUT_FILE);
            await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) });
            const earlier = analyzeReportForAgent({ filePath: extension });
            await reading;
            writeWorkspaceFile(LAYOUT_FILE, LAYOUT.replace('Arial', 'Verdana'));
            notify(layoutPath);
            await waitForProblems(() => reportProblems(LAYOUT_FILE)[0]?.message.includes('Verdana'));

            await openWorkspaceFile(REPORT_FILE);
            dialogs.pick('Analyze Report Fonts').press('Close');
            await ReportAnalyzer.analyzeReport();
            assert.deepStrictEqual(reportProblems(LAYOUT_FILE).map(problem => problem.code), ['font', 'style-without-font']);
            resume();
            assert.strictEqual((await earlier).fonts[0].font, 'Arial');
            assert.strictEqual(reportProblems(LAYOUT_FILE)[0].message, 'Font "Verdana" should be Segoe UI');
            assert.deepStrictEqual(reportProblems(LAYOUT_FILE).map(problem => problem.code), ['font', 'style-without-font']);
        });

        test('a late editor result cannot restore a deleted layout', async () => {
            const { reading, resume } = pauseBaseLookup();
            const filePath = workspacePath(REPORT_FILE);
            const layoutPath = workspacePath(LAYOUT_FILE);
            await analyzeReportForAgent({ filePath });
            await openWorkspaceFile('src/report/Overview.ReportExt.al');
            dialogs.pick('Analyze All').press('Close');
            const earlier = ReportAnalyzer.analyzeReport();
            await reading;
            fs.unlinkSync(layoutPath);
            await diagnostics.refreshFile(layoutPath);
            assert.deepStrictEqual(reportProblems(LAYOUT_FILE), []);

            writeWorkspaceFile(LAYOUT_FILE, LAYOUT.replace('Arial', 'Tahoma'));
            await analyzeReportForAgent({ filePath });
            await waitForProblems(() => reportProblems(LAYOUT_FILE)[0]?.message.includes('Tahoma'));
            resume();
            await earlier;
            assert.strictEqual(reportProblems(LAYOUT_FILE)[0].message, 'Font "Tahoma" should be Segoe UI');
            assert.ok(reportProblems(LAYOUT_FILE).some(problem => problem.code === 'missing-column'));
        });

        test('deleted paths retain no pending change', async () => {
            controlNotifications();
            const layoutPath = workspacePath(LAYOUT_FILE);
            await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) });
            fs.unlinkSync(layoutPath);
            await diagnostics.refreshFile(layoutPath);
            assert.deepStrictEqual(reportProblems(LAYOUT_FILE), []);

            const replacement = LAYOUT.replace('Arial', 'Verdana');
            writeWorkspaceFile(LAYOUT_FILE, replacement);
            diagnostics.publish({ layoutPath, otherLayoutFiles: [], types: ['fonts'], findings: findFontFindings(replacement) });
            assert.strictEqual(reportProblems(LAYOUT_FILE)[0].message, 'Font "Verdana" should be Segoe UI');
        });

        test('publishing preserves a pending layout change', async () => {
            const { extension, reading, resume, notify } = pauseBaseLookup();
            const layoutPath = workspacePath(LAYOUT_FILE);
            diagnostics.publish({ layoutPath, otherLayoutFiles: [], types: ['expressions'], findings: findExpressionFindings(LAYOUT) });
            const analysis = analyzeReportForAgent({ filePath: extension });
            await reading;
            writeWorkspaceFile(LAYOUT_FILE, LAYOUT.replace('Arial', 'Tahoma'));
            notify(layoutPath);
            resume();
            assert.strictEqual((await analysis).fonts[0].font, 'Arial', 'the published analysis read the earlier layout');
            await waitForProblems(() => reportProblems(LAYOUT_FILE)[0]?.message.includes('Tahoma'));
            assert.ok(reportProblems(LAYOUT_FILE).some(problem => problem.code === 'expression'));

            // This time the disk refresh finishes before the earlier snapshot is published.
            const completedLookup = vscode.workspace.findFiles;
            const lookup = pauseBaseLookup();
            const delayed = analyzeReportForAgent({ filePath: extension });
            await lookup.reading;
            vscode.workspace.findFiles = completedLookup;
            writeWorkspaceFile(LAYOUT_FILE, LAYOUT.replace('Arial', 'Verdana'));
            notify(layoutPath);
            await waitForProblems(() => reportProblems(LAYOUT_FILE)[0]?.message.includes('Verdana'));
            lookup.resume();
            assert.strictEqual((await delayed).fonts[0].font, 'Tahoma');
            await waitForProblems(() => reportProblems(LAYOUT_FILE)[0]?.message.includes('Verdana'));

            const lastLookup = pauseBaseLookup();
            const beforeDeletion = analyzeReportForAgent({ filePath: extension });
            await lastLookup.reading;
            fs.unlinkSync(layoutPath);
            notify(layoutPath);
            await waitForProblems(() => reportProblems(LAYOUT_FILE).length === 0);
            lastLookup.resume();
            assert.strictEqual((await beforeDeletion).fonts[0].font, 'Verdana');
            assert.deepStrictEqual(reportProblems(LAYOUT_FILE), []);
        });

        test('a completed edit also updates newly selected checks', async () => {
            const { extension, reading, resume, notify } = pauseBaseLookup();
            const layoutPath = workspacePath(LAYOUT_FILE);
            diagnostics.publish({ layoutPath, otherLayoutFiles: [], types: ['expressions'], findings: findExpressionFindings(LAYOUT) });
            const analysis = analyzeReportForAgent({ filePath: extension });
            await reading;
            writeWorkspaceFile(LAYOUT_FILE, LAYOUT.replace('=Code.GetData', '=Fields!No.Value').replace('Arial', 'Verdana'));
            notify(layoutPath);
            await waitForProblems(() => reportProblems(LAYOUT_FILE).length === 0);
            resume();
            assert.strictEqual((await analysis).fonts[0].font, 'Arial');
            await waitForProblems(() => reportProblems(LAYOUT_FILE)[0]?.message.includes('Verdana'));
            assert.ok(!reportProblems(LAYOUT_FILE).some(problem => problem.code === 'expression'));
        });

        test('publication checks a layout recreated after deletion', async () => {
            const { extension, reading, resume, notify } = pauseBaseLookup();
            const layoutPath = workspacePath(LAYOUT_FILE);
            diagnostics.publish({ layoutPath, otherLayoutFiles: [], types: ['fonts'], findings: findFontFindings(LAYOUT) });
            const analysis = analyzeReportForAgent({ filePath: extension });
            await reading;
            fs.unlinkSync(layoutPath);
            notify(layoutPath);
            await waitForProblems(() => reportProblems(LAYOUT_FILE).length === 0);

            writeWorkspaceFile(LAYOUT_FILE, LAYOUT.replace('Arial', 'Verdana'));
            notify(layoutPath);
            resume();
            assert.strictEqual((await analysis).fonts[0].font, 'Arial');
            assert.ok(!reportProblems(LAYOUT_FILE).some(problem => problem.code === 'font' && problem.message.includes('Arial')));
            await waitForProblems(() => reportProblems(LAYOUT_FILE)[0]?.message.includes('Verdana'));
            assert.ok(reportProblems(LAYOUT_FILE).some(problem => problem.code === 'expression'));
        });

        test('clearing releases a paused refresh and discards its result', async () => {
            const { extension, reading, resume } = pauseBaseLookup();
            const layoutPath = workspacePath(LAYOUT_FILE);
            diagnostics.publish({ layoutPath, alPath: extension, otherLayoutFiles: [], types: ['fonts', 'dataset'], findings: findFontFindings(LAYOUT) });
            const refresh = diagnostics.refreshFile(layoutPath);
            await reading;
            diagnostics.clear();
            await refresh;
            assert.deepStrictEqual(reportProblems(LAYOUT_FILE), []);

            resume();
            // Let the suspended lookup and its promise continuations finish.
            await new Promise<void>(resolve => setImmediate(resolve));
            assert.deepStrictEqual(reportProblems(LAYOUT_FILE), []);
        });

        test('changing analysis types after a refresh publishes once', async () => {
            const notify = controlNotifications();
            const layoutPath = workspacePath(LAYOUT_FILE);
            const alPath = workspacePath(REPORT_FILE);
            await analyzeReportForAgent({ filePath: alPath });
            const edited = LAYOUT.replace('=Code.GetData', '=Fields!No.Value');
            writeWorkspaceFile(LAYOUT_FILE, edited);
            await diagnostics.refreshFile(layoutPath);
            assert.ok(!reportProblems(LAYOUT_FILE).some(problem => problem.code === 'expression'));

            const other = 'src/report/Independent.rdlc';
            const otherPath = writeWorkspaceFile(other, LAYOUT);
            diagnostics.publish({ layoutPath: otherPath, otherLayoutFiles: [], types: ['fonts'], findings: findFontFindings(LAYOUT) });
            let rebuilds = 0;
            const collection = diagnostics['collection'];
            const clear = collection.clear;
            cleanup.push(() => { collection.clear = clear; });
            collection.clear = () => {
                rebuilds++;
                clear.call(collection);
            };

            diagnostics.publish({ layoutPath, alPath, otherLayoutFiles: [], types: ['fonts'], findings: findFontFindings(edited) });
            assert.deepStrictEqual(reportProblems(LAYOUT_FILE).map(problem => problem.code), ['font', 'style-without-font']);
            assert.strictEqual(rebuilds, 1);
            // A later debounced event lets any extra refresh from the selection change run first.
            writeWorkspaceFile(other, LAYOUT.replace('Arial', 'Verdana'));
            notify(otherPath);
            await waitForProblems(() => reportProblems(other)[0]?.message.includes('Verdana'));
            assert.strictEqual(rebuilds, 2, 'only the independent edit should rebuild again');
        });

        test('shared layouts rebuild the collection once per AL change', async () => {
            const notify = controlNotifications();
            const second = 'src/report/Second.rdlc';
            writeWorkspaceFile(second, LAYOUT);
            const report = REPORT.replace("    RDLCLayout = './src/report/CustomerOverview.rdlc';", [
                '    rendering',
                '    {',
                "        layout(First) { Type = RDLC; LayoutFile = './src/report/CustomerOverview.rdlc'; }",
                "        layout(Second) { Type = RDLC; LayoutFile = './src/report/Second.rdlc'; }",
                '    }'
            ].join('\n'));
            const filePath = writeWorkspaceFile(REPORT_FILE, report);
            await analyzeReportForAgent({ filePath });
            await analyzeReportForAgent({ filePath, layoutPath: second });
            const missing = () => [LAYOUT_FILE, second].map(file => reportProblems(file).some(problem => problem.code === 'missing-column'));
            assert.deepStrictEqual(missing(), [true, true]);

            let rebuilds = 0;
            const collection = diagnostics['collection'];
            const clear = collection.clear;
            cleanup.push(() => { collection.clear = clear; });
            collection.clear = () => {
                rebuilds++;
                clear.call(collection);
            };
            writeWorkspaceFile(REPORT_FILE, report.replace('column(Unused;', 'column(Missing;'));
            await diagnostics.refreshFile(filePath);
            assert.deepStrictEqual(missing(), [false, false]);
            assert.strictEqual(rebuilds, 1, 'explicit refresh');

            rebuilds = 0;
            writeWorkspaceFile(REPORT_FILE, report);
            notify(filePath);
            await waitForProblems(() => missing().every(Boolean));
            assert.strictEqual(rebuilds, 1, 'disk notification');
        });
    });

    test('the problems of a deleted report disappear, other reports keep theirs', async () => {
        writeWorkspaceFile('src/report/Other.rdlc', LAYOUT);
        await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) });
        await analyzeReportForAgent({ filePath: workspacePath('src/report/Other.rdlc') });
        assert.strictEqual(reportProblems('src/report/Other.rdlc').length, 3, 'a layout without report has no dataset problems');

        fs.rmSync(workspacePath(LAYOUT_FILE));
        await ReportDiagnostics.get().refreshFile(workspacePath(LAYOUT_FILE));

        assert.deepStrictEqual(reportProblems(LAYOUT_FILE), []);
        assert.deepStrictEqual(reportProblems(REPORT_FILE), []);
        assert.strictEqual(reportProblems('src/report/Other.rdlc').length, 3);
    });

    test('clearing removes all report problems', async () => {
        await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) });
        ReportDiagnostics.get().clear();

        assert.deepStrictEqual(reportProblems(LAYOUT_FILE), []);
        assert.deepStrictEqual(reportProblems(REPORT_FILE), []);
    });

    // ------------------------------------------------------------------------
    // Tool: analyze report
    // ------------------------------------------------------------------------

    test('analyze: returns the findings of a report in a compact form', async () => {
        assert.deepStrictEqual(await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) }), {
            report: REPORT_FILE,
            layout: LAYOUT_FILE,
            alsoCompared: undefined,
            missingColumns: [{ name: 'Missing', firstLine: MISSING_FIELD_LINE + 1, uses: 2 }],
            unusedColumns: [{ name: 'Unused', line: UNUSED_COLUMN_LINE + 1 }],
            expressions: [{ line: EXPRESSION_LINE + 1, problem: 'Code.GetData without parameters - Code.GetData' }],
            fonts: [{ font: 'Arial', count: 1, firstLine: ARIAL_LINE + 1 }],
            stylesWithoutFont: [STYLE_WITHOUT_FONT_LINE + 1],
            notes: undefined
        });
    });

    test('analyze: starts from the layout as well and accepts paths relative to the workspace', async () => {
        const fromLayout = await analyzeReportForAgent({ filePath: LAYOUT_FILE });
        assert.strictEqual(fromLayout.report, REPORT_FILE);
        assert.deepStrictEqual(fromLayout.unusedColumns, [{ name: 'Unused', line: UNUSED_COLUMN_LINE + 1 }]);
    });

    test('analyze: a layout without report is checked without the dataset', async () => {
        writeWorkspaceFile('src/report/Orphan.rdlc', LAYOUT);
        const result = await analyzeReportForAgent({ filePath: workspacePath('src/report/Orphan.rdlc') });

        assert.strictEqual(result.report, undefined);
        assert.ok(!('missingColumns' in result) && !('unusedColumns' in result), 'no empty lists that look like "nothing found"');
        assert.strictEqual(result.fonts.length, 1);
        assert.deepStrictEqual(result.notes, ['No AL report refers to this layout, so the dataset was not compared.']);
    });

    test('analyze: compares the dataset with the further layouts and selects a layout by its file name', async () => {
        writeWorkspaceFile(REPORT_FILE, REPORT.replace(
            "    RDLCLayout = './src/report/CustomerOverview.rdlc';",
            [
                '    rendering',
                '    {',
                "        layout(First) { Type = RDLC; LayoutFile = './src/report/CustomerOverview.rdlc'; }",
                "        layout(Second) { Type = RDLC; LayoutFile = './src/report/Second.rdlc'; }",
                '    }'
            ].join('\n')
        ));
        writeWorkspaceFile('src/report/Second.rdlc', LAYOUT.replace(/Fields!Missing/g, 'Fields!Unused'));

        const first = await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) });
        assert.strictEqual(first.layout, LAYOUT_FILE);
        assert.deepStrictEqual(first.alsoCompared, ['./src/report/Second.rdlc']);
        assert.deepStrictEqual(first.unusedColumns, [], 'the second layout uses the column "Unused"');
        assert.deepStrictEqual(first.missingColumns, [{ name: 'Missing', firstLine: MISSING_FIELD_LINE + 1, uses: 2 }]);
        assert.strictEqual(first.notes, undefined);
        assert.deepStrictEqual(reportProblems(REPORT_FILE), []);

        const second = await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE), layoutPath: 'Second.rdlc' });
        assert.strictEqual(second.layout, 'src/report/Second.rdlc');
        assert.deepStrictEqual(second.missingColumns, [{ name: 'Missing', layout: './src/report/CustomerOverview.rdlc', uses: 2 }], 'the missing field of the other layout names its layout');
        assert.deepStrictEqual(second.unusedColumns, []);

        await assert.rejects(
            analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE), layoutPath: 'Third.rdlc' }),
            /^Error: The report has no layout "Third\.rdlc"\. Its layouts: .*CustomerOverview\.rdlc, .*Second\.rdlc$/
        );
    });

    test('analyze: does not report unused columns when a layout of the report cannot be read', async () => {
        writeWorkspaceFile(REPORT_FILE, REPORT.replace("    RDLCLayout = './src/report/CustomerOverview.rdlc';", "    RDLCLayout = './src/report/CustomerOverview.rdlc';\n    WordLayout = './src/report/Lost.docx';"));

        const result = await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) });
        assert.deepStrictEqual(result.unusedColumns, []);
        assert.deepStrictEqual(result.notes, ['Unused columns are not reported, because the layout ./src/report/Lost.docx could not be read.']);
        assert.deepStrictEqual(reportProblems(REPORT_FILE), []);
    });

    test('analyze: a report extension finds its base report in the app packages', async () => {
        createAppFile(workspacePath('.alpackages/Contoso_Base_1.0.0.0.app'), {
            'src/PackagedOverview.Report.al': REPORT.replace('"Customer Overview"', '"Packaged Overview"')
        });
        const extension = (baseReport: string) => [
            `reportextension 50101 "Overview Ext" extends "${baseReport}"`,
            '{',
            "    RDLCLayout = './src/report/CustomerOverview.rdlc';",
            '',
            '    dataset',
            '    {',
            '        add(Customer)',
            '        {',
            '            column(Missing; City) { }',
            '            column(Extra; County) { }',
            '        }',
            '    }',
            '}'
        ].join('\n');

        const extensionFile = writeWorkspaceFile('src/report/OverviewExt.ReportExt.al', extension('Packaged Overview'));
        const result = await analyzeReportForAgent({ filePath: extensionFile });
        assert.deepStrictEqual(result.missingColumns, [], 'the columns of the base report count as defined');
        assert.deepStrictEqual(result.unusedColumns.map(column => column.name), ['Extra'], 'only columns of the extension are reported as unused');
        assert.strictEqual(result.notes, undefined);

        writeWorkspaceFile('src/report/OverviewExt.ReportExt.al', extension('Unknown Report'));
        const withoutBase = await analyzeReportForAgent({ filePath: extensionFile });
        assert.ok(!('missingColumns' in withoutBase));
        assert.ok(/^Cannot analyze report extension: Base report "Unknown Report" not found\./.test(withoutBase.notes[0]));
    });

    test('analyze: reads the files from disk, unsaved changes in an editor win', async () => {
        const editor = await openWorkspaceFile(REPORT_FILE);
        await editor.edit(edit => edit.insert(new vscode.Position(UNUSED_COLUMN_LINE, 0), '            column(Missing; City) { }\n'));
        assert.ok(editor.document.isDirty);

        const result = await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) });
        assert.deepStrictEqual(result.missingColumns, []);
        assert.strictEqual(readWorkspaceFile(REPORT_FILE), REPORT, 'the analysis does not save the editor');
    });

    test('analyze: explains to the agent what it has to pass instead', async () => {
        writeWorkspaceFile('src/Helper.Codeunit.al', 'codeunit 50102 Helper\n{\n}');
        writeWorkspaceFile('src/Batch.Report.al', 'report 50103 Batch\n{\n    ProcessingOnly = true;\n}');
        writeWorkspaceFile('src/Lost.Report.al', "report 50105 Lost\n{\n    RDLCLayout = './src/Lost.rdlc';\n}");
        writeWorkspaceFile('notes.txt', 'notes');

        const cases: [string, RegExp][] = [
            ['src/DoesNotExist.Report.al', /^Error: File not found: src\/DoesNotExist\.Report\.al\. Pass the absolute path of an AL report or of a layout file \(\.rdlc, \.rdl, \.docx or \.xlsx\)\.$/],
            ['src/Helper.Codeunit.al', /does not contain a report or a report extension\.$/],
            ['src/Batch.Report.al', /has no layout: neither a layout property \(RDLCLayout, WordLayout, ExcelLayout\) nor a rendering layout with an \.rdlc, \.rdl, \.docx or \.xlsx file\.$/],
            ['src/Lost.Report.al', /^Error: Layout file\(s\) not found: .*Lost\.rdlc$/],
            ['notes.txt', /is neither an AL file nor a layout file \(\.rdlc, \.rdl, \.docx or \.xlsx\)\.$/]
        ];
        for (const [filePath, message] of cases) {
            await assert.rejects(analyzeReportForAgent({ filePath }), message, filePath);
        }
    });

    // ------------------------------------------------------------------------
    // Tool: layout summary
    // ------------------------------------------------------------------------

    test('layout: describes the layout of a report and filters the textboxes', async () => {
        const result: any = await getReportLayoutForAgent({ filePath: workspacePath(REPORT_FILE), search: 'Missing' });

        assert.strictEqual(result.report, REPORT_FILE);
        assert.strictEqual(result.layout, LAYOUT_FILE);
        assert.strictEqual(result.type, 'rdlc');
        assert.strictEqual(result.otherLayouts, undefined);
        assert.strictEqual(result.textboxCount, 3);
        assert.deepStrictEqual(result.textboxes.map(textbox => textbox.name), ['Balance']);
        assert.deepStrictEqual(result.tablixes.map(tablix => tablix.name), ['CustomerTable', 'BalanceTable']);
    });

    // ------------------------------------------------------------------------
    // Tool: rename column
    // ------------------------------------------------------------------------

    test('rename: renames the column in AL and in the layout, including its Format field', async () => {
        const result = await renameReportColumnForAgent({ filePath: workspacePath(REPORT_FILE), oldName: 'balance', newName: 'BalanceLCY' });

        assert.deepStrictEqual(result, {
            report: REPORT_FILE,
            renamed: { from: 'Balance', to: 'BalanceLCY' },
            updatedLayouts: [LAYOUT_FILE],
            note: undefined
        });
        assert.ok(readWorkspaceFile(REPORT_FILE).includes('column(BalanceLCY; "Balance (LCY)") { }'));
        const layout = readWorkspaceFile(LAYOUT_FILE);
        assert.ok(layout.includes('<Field Name="BalanceLCY"><DataField>BalanceLCY</DataField></Field>'));
        assert.ok(layout.includes('<Field Name="BalanceLCYFormat"><DataField>BalanceLCYFormat</DataField></Field>'));
        assert.ok(layout.includes('<Format>=Fields!BalanceLCYFormat.Value</Format>'));
        assert.ok(layout.includes('<Textbox Name="Balance">'), 'other elements with that name stay unchanged');
        assert.strictEqual(layout.split('\r\n').length, LAYOUT.split('\r\n').length, 'the line endings of the layout are kept');
    });

    test('rename: updates the problems of an analyzed report', async () => {
        await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) });
        await renameReportColumnForAgent({ filePath: workspacePath(REPORT_FILE), oldName: 'Unused', newName: 'Missing' });

        assert.deepStrictEqual(reportProblems(REPORT_FILE), []);
        assert.deepStrictEqual(reportProblems(LAYOUT_FILE).map(problem => problem.code), ['font', 'style-without-font', 'expression']);
    });

    test('rename: rejects unknown columns, existing names and invalid names without changing a file', async () => {
        const filePath = workspacePath(REPORT_FILE);
        await assert.rejects(
            renameReportColumnForAgent({ filePath, oldName: 'City', newName: 'Town' }),
            /has no column "City"\. Its columns: No, Name, Balance, Unused$/
        );
        await assert.rejects(renameReportColumnForAgent({ filePath, oldName: 'Name', newName: 'no' }), /^Error: The dataset already has a column "no"\.$/);
        await assert.rejects(renameReportColumnForAgent({ filePath, oldName: 'Name', newName: '1 Name' }), /^Error: "1 Name" is not a valid column name\./);
        await assert.rejects(renameReportColumnForAgent({ filePath: workspacePath(LAYOUT_FILE), oldName: 'Name', newName: 'N' }), /^Error: AL file not found: /);
        await assert.rejects(
            renameReportColumnForAgent({ filePath } as any),
            /^Error: oldName is missing\. Pass the current name of the column\.$/
        );

        assert.strictEqual(readWorkspaceFile(REPORT_FILE), REPORT);
        assert.strictEqual(readWorkspaceFile(LAYOUT_FILE), LAYOUT);
    });

    // ------------------------------------------------------------------------
    // Tool: fix fonts
    // ------------------------------------------------------------------------

    test('fonts: sets Segoe UI in the layout and removes the font problems', async () => {
        await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) });
        const result = await fixReportFontsForAgent({ filePath: workspacePath(REPORT_FILE) });

        assert.deepStrictEqual(result, {
            layout: LAYOUT_FILE,
            font: 'Segoe UI',
            replacedFonts: 1,
            stylesWithAddedFont: 1,
            note: 'Barcode fonts are left unchanged.'
        });
        const layout = readWorkspaceFile(LAYOUT_FILE);
        assert.ok(!layout.includes('Arial'));
        assert.strictEqual(layout.split('\r\n').length, LAYOUT.split('\r\n').length + 1);
        assert.deepStrictEqual(reportProblems(LAYOUT_FILE).map(problem => problem.code), ['missing-column', 'expression']);

        const again = await fixReportFontsForAgent({ filePath: workspacePath(LAYOUT_FILE) });
        assert.deepStrictEqual([again.replacedFonts, again.stylesWithAddedFont], [0, 0]);
        assert.strictEqual(readWorkspaceFile(LAYOUT_FILE), layout);
    });

    // ------------------------------------------------------------------------
    // Registration
    // ------------------------------------------------------------------------

    test('a tool returns its result as JSON text and reports errors as exceptions', async () => {
        const tool = REPORT_TOOLS.get('alnavigator_get_report_layout');
        const token = new vscode.CancellationTokenSource().token;
        const result = await tool.invoke({ input: { filePath: workspacePath(LAYOUT_FILE) }, toolInvocationToken: undefined }, token);

        const parts = (result as vscode.LanguageModelToolResult).content;
        assert.strictEqual(parts.length, 1);
        assert.ok(parts[0] instanceof vscode.LanguageModelTextPart);
        assert.strictEqual(JSON.parse((parts[0] as vscode.LanguageModelTextPart).value).textboxCount, 3);

        await assert.rejects(async () => tool.invoke({ input: {}, toolInvocationToken: undefined }, token), /^Error: filePath is missing\. /);
    });

    test('only the tools that change files ask for a confirmation', async () => {
        const token = new vscode.CancellationTokenSource().token;
        const confirmations: { [name: string]: string | undefined } = {};
        for (const [name, tool] of REPORT_TOOLS) {
            const input = { filePath: workspacePath(REPORT_FILE), oldName: 'Name', newName: 'CustomerName', report: '1305' };
            const prepared = await tool.prepareInvocation({ input }, token) as vscode.PreparedToolInvocation;
            assert.ok(prepared.invocationMessage, name);
            confirmations[name] = prepared.confirmationMessages ? String(prepared.confirmationMessages.message) : undefined;
        }

        assert.deepStrictEqual(confirmations, {
            alnavigator_analyze_report: undefined,
            alnavigator_get_report_layout: undefined,
            alnavigator_rename_report_column: 'Rename the dataset column "Name" to "CustomerName" in CustomerOverview.Report.al and in its RDLC layouts?',
            alnavigator_fix_report_fonts: 'Replace all fonts except barcode fonts with Segoe UI in the layout of CustomerOverview.Report.al?',
            alnavigator_copy_report: 'Copy the report 1305 and its layouts into the workspace as "CustomerName"?'
        });
    });

    test('the tools can be registered with VS Code', () => {
        const registrations = registerReportTools();
        try {
            assert.strictEqual(registrations.length, 5);
        } finally {
            registrations.forEach(registration => registration.dispose());
        }
    });
});

suite('Agent tool: copy report', () => {
    const BASE_APP_FILE = 'Microsoft_Base Application_27.0.0.0.app';
    const originalIdSuggestion = ALCodeOutlineExtension.getFirstSuggestedReportId;

    const CUSTOMER_LIST = [
        'report 101 "Customer - List"',
        '{',
        "    Caption = 'Customer List';",
        "    RDLCLayout = './Sales/Reports/CustomerList.rdlc';",
        "    WordLayout = './Sales/Reports/CustomerList.docx';",
        '',
        '    dataset',
        '    {',
        '    }',
        '}'
    ].join('\r\n');

    setup(async () => {
        await clearTestWorkspace();
        writeWorkspaceFile('app.json', '{ "name": "My App" }');
        writeWorkspaceFile('src/report/Existing.Report.al', 'report 50000 Existing\n{\n}');
        createAppFile(workspacePath(`.alpackages/${BASE_APP_FILE}`), {
            'src/Sales/Reports/CustomerList.Report.al': CUSTOMER_LIST,
            'src/Sales/Reports/CustomerList.rdlc': '<Report>customer list</Report>',
            'src/Sales/Reports/CustomerList.docx': 'word layout'
        });
        // The ID normally comes from the AZ AL Dev Tools extension, which is not available in tests
        ALCodeOutlineExtension.getFirstSuggestedReportId = async () => 50100;
    });

    teardown(() => {
        ALCodeOutlineExtension.getFirstSuggestedReportId = originalIdSuggestion;
    });

    suiteTeardown(clearTestWorkspace);

    test('copies a report by its ID with all layouts into the folder of the reports', async () => {
        const result = await copyReportForAgent({ report: '101', newName: 'My Customer List' });

        assert.deepStrictEqual(result, {
            report: 'src/report/MyCustomerList.Report.al',
            createdFiles: ['MyCustomerList.Report.al', 'MyCustomerList.rdlc', 'MyCustomerList.docx'],
            layoutFolder: 'src/report',
            source: `report 101 "Customer - List" from ${BASE_APP_FILE}`,
            objectId: 50100,
            note: undefined
        });
        const report = readWorkspaceFile('src/report/MyCustomerList.Report.al');
        assert.ok(report.startsWith('report 50100 "My Customer List"\r\n{\r\n    // Copied from report 101: "Customer - List"\r\n'));
        assert.deepStrictEqual(extractLayoutFiles(report).map(layout => layout.path), ['./src/report/MyCustomerList.rdlc', './src/report/MyCustomerList.docx']);
        assert.strictEqual(readWorkspaceFile('src/report/MyCustomerList.rdlc'), '<Report>customer list</Report>');
    });

    test('creates a report extension by the name or the caption of the report in the given folders', async () => {
        const byName = await copyReportForAgent({ report: 'Customer - List', newName: 'By Name' });
        assert.strictEqual(byName.report, 'src/report/ByName.Report.al');

        const result = await copyReportForAgent({
            report: 'customer list', newName: 'My Ext', createExtension: true, targetFolder: 'src/extensions', layoutFolder: 'src/layouts'
        });

        assert.deepStrictEqual(result.createdFiles, ['MyExt.ReportExt.al', 'MyExt.rdlc', 'MyExt.docx']);
        assert.strictEqual(result.report, 'src/extensions/MyExt.ReportExt.al');
        assert.strictEqual(result.layoutFolder, 'src/layouts');
        assert.ok(readWorkspaceFile('src/extensions/MyExt.ReportExt.al').startsWith('reportextension 50100 "My Ext" extends "Customer - List"\n'));
        assert.ok(fs.existsSync(workspacePath('src/layouts/MyExt.rdlc')));
    });

    test('keeps the ID of the original report when no ID can be suggested, and says so', async () => {
        ALCodeOutlineExtension.getFirstSuggestedReportId = originalIdSuggestion;
        const result = await copyReportForAgent({ report: '101', newName: 'My Customer List' });

        assert.strictEqual(result.objectId, 101);
        assert.strictEqual(result.note, 'No free object ID could be suggested, so the ID of the original report was kept. Assign a free ID.');

        const extension = await copyReportForAgent({ report: 101 as any, newName: 'My Ext', createExtension: true });
        assert.ok(readWorkspaceFile(extension.report).startsWith('reportextension 0 "My Ext"'));
        assert.strictEqual(extension.objectId, 0, 'the tool reports the ID that is written to the file');
        assert.strictEqual(extension.note, 'No free object ID could be suggested, so the report extension has the ID 0 and does not compile. Assign a free ID.');
    });

    test('does not overwrite files and does not write outside of the workspace', async () => {
        await copyReportForAgent({ report: '101', newName: 'My Customer List' });
        writeWorkspaceFile('src/report/MyCustomerList.Report.al', 'my changes');

        await assert.rejects(
            copyReportForAgent({ report: '101', newName: 'My Customer List' }),
            /^Error: Nothing was created: MyCustomerList\.Report\.al and its layouts already exist\. Pass another newName\.$/
        );
        assert.strictEqual(readWorkspaceFile('src/report/MyCustomerList.Report.al'), 'my changes');

        await assert.rejects(copyReportForAgent({ report: '101', newName: 'Outside', targetFolder: '../outside' }), /is outside of the workspace folder/);
        await assert.rejects(copyReportForAgent({ report: '101', newName: '  ' }), /^Error: newName is missing\. Pass the object name of the new report\.$/);
        await assert.rejects(copyReportForAgent({ newName: 'Copy' } as any), /^Error: report is missing\. /);
    });

    test('explains why a report cannot be copied', async () => {
        await assert.rejects(
            copyReportForAgent({ report: '999', newName: 'Copy' }),
            /^Error: Report "999" was not found in the app packages in .*\. Pass its object ID or its exact object name\. Only apps that include their source code can be read\.$/
        );

        await clearTestWorkspace();
        await assert.rejects(copyReportForAgent({ report: '101', newName: 'Copy' }), /^Error: No package cache folder found\./);
    });
});
