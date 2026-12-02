import * as assert from 'assert';
import * as fs from 'fs';
import * as vscode from 'vscode';
import * as AdmZip from 'adm-zip';
import { renameReportColumn } from '../../al/report/reportColumnRenamer';
import { getWordDatasetFields, readExcelLayout, readWordLayout, renameFieldInWordLayout } from '../../report/officeLayouts';
import { ReportAnalyzer } from '../../report/reportAnalyzer';
import { ReportDiagnostics } from '../../report/reportDiagnostics';
import { findDatasetFindings, LayoutUsage } from '../../report/reportFindings';
import { summarizeExcelLayout, summarizeWordLayout } from '../../report/reportLayoutSummary';
import { analyzeReportForAgent, fixReportFontsForAgent, getReportLayoutForAgent, renameReportColumnForAgent } from '../../report/reportTools';
import { clearTestWorkspace, createZipFile, FakeDialogs, openWorkspaceFile, readWorkspaceFile, setCursor, workspacePath, writeWorkspaceFile } from './testHelper';

const REPORT_FILE = 'src/report/CustomerOverview.Report.al';
const WORD_FILE = 'src/report/CustomerOverview.docx';
const EXCEL_FILE = 'src/report/CustomerOverview.xlsx';

function report(layoutProperties: string[]): string {
    return [
        'report 50100 "Customer Overview"',
        '{',
        ...layoutProperties.map(property => `    ${property}`),
        '',
        '    dataset',
        '    {',
        '        dataitem(Customer; Customer)',
        '        {',
        '            column(No; "No.") { }',
        '            column(Name; Name) { }',
        '            column(NameAndCity; Name + City) { }',
        '            column(Unused; Address) { }',
        '            dataitem("Ledger Entry"; "Cust. Ledger Entry")',
        '            {',
        '                column(Amount; Amount) { }',
        '            }',
        '        }',
        '    }',
        '}'
    ].join('\n');
}

const WORD_PROPERTY = "WordLayout = './src/report/CustomerOverview.docx';";
const EXCEL_PROPERTY = "ExcelLayout = './src/report/CustomerOverview.xlsx';";
const RDLC_PROPERTY = "RDLCLayout = './src/report/CustomerOverview.rdlc';";
const WORD_REPORT = report([WORD_PROPERTY]);

const NAMESPACE = "xmlns:ns0='urn:microsoft-dynamics-nav/reports/Customer_Overview/50100/'";

function xpath(fieldPath: string, withIndex: boolean): string {
    const segments = fieldPath.split('/').filter(segment => segment !== '');
    return '/ns0:NavWordReportXmlPart[1]' + segments.map((segment, index) => `/ns0:${segment}${withIndex || index < segments.length - 1 ? '[1]' : ''}`).join('');
}

function control(fieldPath: string): string {
    const name = fieldPath.split('/').pop();
    return `<w:sdt><w:sdtPr><w:alias w:val="#Nav: ${fieldPath}" /><w:tag w:val="#Nav: Customer_Overview/50100" />`
        + `<w:dataBinding w:prefixMappings="${NAMESPACE}" w:xpath="${xpath(fieldPath, true)}" w:storeItemID="{1}" /><w:text /></w:sdtPr>`
        + `<w:sdtContent><w:r><w:t>${name}</w:t></w:r></w:sdtContent></w:sdt>`;
}

function repeater(dataItemPath: string, content: string): string {
    return `<w:sdt><w:sdtPr><w:alias w:val="#Nav: ${dataItemPath}" /><w:tag w:val="#Nav: Customer_Overview/50100" />`
        + `<w15:dataBinding w:prefixMappings="${NAMESPACE}" w:xpath="${xpath(dataItemPath, false)}" w:storeItemID="{1}" /><w15:repeatingSection /></w:sdtPr>`
        + `<w:sdtContent>${content}</w:sdtContent></w:sdt>`;
}

/** A Word layout like Business Central creates it, reduced to the parts that refer to the report data */
function wordLayout(fieldPaths: string[], headerFieldPaths: string[] = []): { [entryName: string]: string } {
    return {
        '[Content_Types].xml': '<Types />',
        'word/document.xml': `<w:document><w:body>${repeater('/Customer', fieldPaths.map(control).join(''))}</w:body></w:document>`,
        'word/header1.xml': `<w:hdr>${headerFieldPaths.map(control).join('')}</w:hdr>`,
        'word/styles.xml': '<w:styles />',
        'customXML/item1.xml': '<NavWordReportXmlPart xmlns="urn:microsoft-dynamics-nav/reports/Customer_Overview/50100/">'
            + '<Labels><NameCaption>NameCaption</NameCaption></Labels>'
            + '<Customer><No>No</No><Name>Name</Name><NameAndCity>NameAndCity</NameAndCity><Unused>Unused</Unused>'
            + '<Ledger_Entry><Amount>Amount</Amount></Ledger_Entry></Customer></NavWordReportXmlPart>',
        'customXml/item2.xml': '<b:Sources xmlns:b="bibliography"><Name>Name</Name></b:Sources>'
    };
}

const WORD_LAYOUT = wordLayout(
    ['/Customer/No', '/Customer/Name', '/Customer/NameAndCity', '/Labels/NameCaption', '/Customer/Ledger_Entry/Amount'],
    ['/Customer/Name']
);

/** An Excel layout like Business Central creates it, reduced to the parts that refer to the report data */
function excelLayout(dataColumns: string[], dataTableName: string = 'Data'): { [entryName: string]: string } {
    const columns = (names: string[]) => `<tableColumns count="${names.length}">${names.map((name, index) => `<tableColumn id="${index + 1}" uniqueName="${index + 1}" name="${name}"/>`).join('')}</tableColumns>`;
    return {
        '[Content_Types].xml': '<Types />',
        'xl/workbook.xml': '<workbook><sheets><sheet name="Overview" sheetId="1" r:id="rId1"/><sheet name="Data" sheetId="2" r:id="rId2"/></sheets></workbook>',
        'xl/tables/table1.xml': `<table xmlns="main" id="1" name="${dataTableName}" displayName="${dataTableName}" ref="A1:C2">${columns(dataColumns)}</table>`,
        'xl/tables/table2.xml': `<table xmlns="main" id="2" name="CaptionData" displayName="CaptionData" ref="A1:B2">${columns(['Caption', 'Value'])}</table>`,
        'xl/pivotTables/pivotTable1.xml': '<pivotTableDefinition xmlns="main" name="SalesByCustomer" cacheId="1"><pivotFields count="3">'
            + '<pivotField axis="axisRow" showAll="0"><items count="1"><item t="default"/></items></pivotField>'
            + '<pivotField axis="axisPage" showAll="0"/><pivotField dataField="1" showAll="0"/></pivotFields></pivotTableDefinition>',
        'xl/pivotTables/_rels/pivotTable1.xml.rels': '<Relationships><Relationship Id="rId1" Type="pivotCacheDefinition" Target="../pivotCache/pivotCacheDefinition1.xml"/></Relationships>',
        'xl/pivotCache/pivotCacheDefinition1.xml': '<pivotCacheDefinition><cacheFields count="3"><cacheField name="Name" numFmtId="0"/><cacheField name="No" numFmtId="0"/><cacheField name="Amount" numFmtId="0"/></cacheFields></pivotCacheDefinition>'
    };
}

function zipOf(entries: { [entryName: string]: string }): Buffer {
    const zip = new AdmZip();
    Object.keys(entries).forEach(entryName => zip.addFile(entryName, Buffer.from(entries[entryName], 'utf8')));
    return zip.toBuffer();
}

function entryOf(data: Buffer, entryName: string): string {
    return new AdmZip(data).getEntry(entryName).getData().toString('utf8');
}

function reportProblems(relativePath: string): vscode.Diagnostic[] {
    return vscode.languages.getDiagnostics(vscode.Uri.file(workspacePath(relativePath))).filter(diagnostic => diagnostic.source === ReportDiagnostics.SOURCE);
}

suite('Word and Excel layouts', () => {
    test('lists the fields a Word layout is bound to, in the document and its headers', () => {
        const fields = readWordLayout(zipOf(WORD_LAYOUT)).fields;
        assert.deepStrictEqual(fields.map(field => `${field.part}: ${field.path}${field.repeater ? ' (repeater)' : ''}`), [
            'document: /Customer (repeater)',
            'document: /Customer/No',
            'document: /Customer/Name',
            'document: /Customer/NameAndCity',
            'document: /Labels/NameCaption',
            'document: /Customer/Ledger_Entry/Amount',
            'header1: /Customer/Name'
        ]);
        assert.strictEqual(fields[5].name, 'Amount');
    });

    test('the dataset fields of a Word layout leave out labels and count the uses', () => {
        assert.deepStrictEqual(getWordDatasetFields(readWordLayout(zipOf(WORD_LAYOUT))), [
            { name: 'Customer', uses: 1 },
            { name: 'No', uses: 1 },
            { name: 'Name', uses: 2 },
            { name: 'NameAndCity', uses: 1 },
            { name: 'Amount', uses: 1 }
        ]);
    });

    test('renames a column in the bindings, the titles and the data description of a Word layout', () => {
        const renamed = renameFieldInWordLayout(zipOf(WORD_LAYOUT), 'Name', 'CustomerName');

        assert.deepStrictEqual(getWordDatasetFields(readWordLayout(renamed)).map(field => field.name), ['Customer', 'No', 'CustomerName', 'NameAndCity', 'Amount']);
        const document = entryOf(renamed, 'word/document.xml');
        assert.ok(document.includes('<w:alias w:val="#Nav: /Customer/CustomerName" />'));
        assert.ok(document.includes('/ns0:Customer[1]/ns0:CustomerName[1]"'));
        assert.ok(document.includes('/ns0:Customer[1]/ns0:NameAndCity[1]"'), 'a column that starts with the same name stays');
        assert.ok(document.includes('/ns0:Labels[1]/ns0:NameCaption[1]"'), 'a label that starts with the same name stays');
        assert.ok(entryOf(renamed, 'word/header1.xml').includes('/ns0:Customer[1]/ns0:CustomerName[1]"'));

        const dataDescription = entryOf(renamed, 'customXML/item1.xml');
        assert.ok(dataDescription.includes('<CustomerName>CustomerName</CustomerName><NameAndCity>NameAndCity</NameAndCity>'));
        assert.ok(dataDescription.includes('<NameCaption>NameCaption</NameCaption>'));
        assert.strictEqual(entryOf(renamed, 'customXml/item2.xml'), WORD_LAYOUT['customXml/item2.xml'], 'other data stored in the document stays');
        assert.deepStrictEqual(new AdmZip(renamed).getEntries().map(entry => entry.entryName).sort(), Object.keys(WORD_LAYOUT).sort(), 'no file of the document is lost');
    });

    test('renames the text that a content control shows in Word, but no other text', () => {
        const layout = { ...WORD_LAYOUT };
        layout['word/document.xml'] = layout['word/document.xml'].replace('</w:body>', '<w:p><w:r><w:t>Name</w:t></w:r></w:p></w:body>');
        const document = entryOf(renameFieldInWordLayout(zipOf(layout), 'Name', 'CustomerName'), 'word/document.xml');

        assert.ok(document.includes('/ns0:Customer[1]/ns0:CustomerName[1]" w:storeItemID="{1}" /><w:text /></w:sdtPr><w:sdtContent><w:r><w:t>CustomerName</w:t>'));
        assert.ok(document.includes('<w:t>NameAndCity</w:t>'));
        assert.ok(document.includes('<w:p><w:r><w:t>Name</w:t></w:r></w:p></w:body>'), 'text outside of the content control stays');
    });

    test('renames a column in a data description that is stored as UTF-16', () => {
        const zip = new AdmZip(zipOf(WORD_LAYOUT));
        const bom = Buffer.from([0xFF, 0xFE]);
        const description = WORD_LAYOUT['customXML/item1.xml'].replace('<Name>Name</Name>', '<Name>Name</Name><Empty /><Umlaut>Größe</Umlaut>');
        zip.updateFile('customXML/item1.xml', Buffer.concat([bom, Buffer.from(description, 'utf16le')]));

        const renamed = new AdmZip(renameFieldInWordLayout(zip.toBuffer(), 'Name', 'CustomerName')).getEntry('customXML/item1.xml').getData();
        assert.ok(renamed.subarray(0, 2).equals(bom), 'the encoding is kept');
        const text = renamed.toString('utf16le', 2);
        assert.ok(text.includes('<CustomerName>CustomerName</CustomerName><Empty /><Umlaut>Größe</Umlaut><NameAndCity>NameAndCity</NameAndCity>'));
        assert.ok(!text.includes('<Name>'));
    });

    test('completes a layout whose controls are bound to the new name but still show the old one', () => {
        const halfRenamed = { ...WORD_LAYOUT };
        for (const part of ['word/document.xml', 'word/header1.xml']) {
            halfRenamed[part] = halfRenamed[part].replace(/ns0:Name\[1\]"/g, 'ns0:CustomerName[1]"').replace(/Customer\/Name"/g, 'Customer/CustomerName"');
        }
        const completed = renameFieldInWordLayout(zipOf(halfRenamed), 'Name', 'CustomerName');

        assert.ok(entryOf(completed, 'word/document.xml').includes('<w:sdtContent><w:r><w:t>CustomerName</w:t>'));
        assert.ok(entryOf(completed, 'word/header1.xml').includes('<w:sdtContent><w:r><w:t>CustomerName</w:t>'));
        assert.ok(entryOf(completed, 'customXML/item1.xml').includes('<CustomerName>CustomerName</CustomerName>'));
    });

    test('renaming a column that a Word layout does not know changes nothing', () => {
        assert.strictEqual(renameFieldInWordLayout(zipOf(WORD_LAYOUT), 'DoesNotExist', 'NewName'), undefined);
    });

    test('reads sheets, the columns of the Data table, other tables and pivot tables of an Excel layout', () => {
        const layout = readExcelLayout(zipOf(excelLayout(['No', 'Name', 'Amount'])));
        assert.deepStrictEqual(layout, {
            sheets: ['Overview', 'Data'],
            dataColumns: ['No', 'Name', 'Amount'],
            tables: [{ name: 'CaptionData', columns: ['Caption', 'Value'] }],
            pivotTables: [{ name: 'SalesByCustomer', rows: ['Name'], columns: [], filters: ['No'], values: ['Amount'] }]
        });
        assert.strictEqual(readExcelLayout(zipOf(excelLayout(['No'], 'Sales'))).dataColumns, undefined, 'a workbook without a Data table');
    });

    test('describes a Word and an Excel layout for an agent', () => {
        assert.deepStrictEqual(summarizeWordLayout(readWordLayout(zipOf(WORD_LAYOUT)), 'name'), {
            repeaters: ['/Customer'],
            fieldCount: 6,
            fields: [
                { field: '/Customer/Name', part: 'document', uses: 1 },
                { field: '/Customer/NameAndCity', part: 'document', uses: 1 },
                { field: '/Labels/NameCaption', part: 'document', uses: 1 },
                { field: '/Customer/Name', part: 'header1', uses: 1 }
            ],
            note: undefined
        });

        const excel = summarizeExcelLayout(readExcelLayout(zipOf(excelLayout(['No', 'Name', 'Amount']))), 'am');
        assert.strictEqual(excel.dataColumnCount, 3);
        assert.deepStrictEqual(excel.dataColumns, ['Name', 'Amount']);
        assert.deepStrictEqual(excel.tables, [{ name: 'CaptionData', columns: 2 }]);
        assert.ok(/no table named Data/.test(summarizeExcelLayout(readExcelLayout(zipOf(excelLayout(['No'], 'Sales')))).note));
    });
});

suite('Dataset comparison with several layouts', () => {
    const RDLC = '<Report><Value>=Fields!No.Value</Value></Report>';
    const word = (names: string[]): LayoutUsage => ({ path: './src/report/CustomerOverview.docx', kind: 'Word', fields: names.map(name => ({ name, uses: 2 })) });

    test('a column is unused only if no layout uses it', () => {
        const dataset = findDatasetFindings(RDLC, report([RDLC_PROPERTY, WORD_PROPERTY]), undefined, [word(['Customer', 'Name', 'Ledger_Entry', 'Amount'])]);

        assert.deepStrictEqual(dataset.unusedColumns, ['NameAndCity', 'Unused']);
        assert.deepStrictEqual(dataset.missingFields, [], 'dataitems are known names, also with a space in their name');
        assert.strictEqual(dataset.findings[0].message, 'Column "NameAndCity" is not used in any of the 2 layouts');
        assert.strictEqual(dataset.usedFieldCount, 5);
    });

    test('a field that a further layout uses but AL does not define is reported at the layout property in AL', () => {
        const alContent = report([WORD_PROPERTY]);
        const dataset = findDatasetFindings(undefined, alContent, undefined, [word(['No', 'Name', 'NameAndCity', 'Unused', 'Amount', 'OldColumn'])]);

        assert.deepStrictEqual(dataset.unusedColumns, []);
        assert.deepStrictEqual(dataset.missingFields, ['OldColumn']);
        const [finding] = dataset.findings;
        assert.deepStrictEqual(
            { code: finding.code, severity: finding.severity, file: finding.file, layout: finding.layout, count: finding.count },
            { code: 'missing-column', severity: 'error', file: 'al', layout: './src/report/CustomerOverview.docx', count: 2 }
        );
        assert.strictEqual(finding.message, 'The Word layout CustomerOverview.docx uses OldColumn (2 places), but it is not a column of the AL dataset');
        assert.strictEqual(alContent.split('\n')[finding.line].substr(finding.column, finding.length), './src/report/CustomerOverview.docx');
    });

    test('with an Excel layout or an unreadable layout no column is reported as unused', () => {
        const excel: LayoutUsage = { path: './src/report/CustomerOverview.xlsx', kind: 'Excel', fields: [{ name: 'No', uses: 1 }, { name: 'OldColumn', uses: 1 }], showsAllColumns: true };
        const withExcel = findDatasetFindings(RDLC, report([RDLC_PROPERTY, EXCEL_PROPERTY]), undefined, [excel]);
        assert.deepStrictEqual(withExcel.unusedColumns, []);
        assert.strictEqual(withExcel.unusedNote, 'Unused columns are not reported, because the Excel layout ./src/report/CustomerOverview.xlsx shows every column of the dataset in its Data sheet.');
        assert.deepStrictEqual(withExcel.findings.map(finding => finding.message), [
            'The Excel layout CustomerOverview.xlsx has the column OldColumn in its Data sheet, but it is not a column of the AL dataset'
        ]);

        const unread: LayoutUsage = { path: './src/report/Lost.docx', kind: 'Word' };
        const withUnread = findDatasetFindings(RDLC, report([RDLC_PROPERTY]), undefined, [unread]);
        assert.deepStrictEqual(withUnread.unusedColumns, []);
        assert.strictEqual(withUnread.unusedNote, 'Unused columns are not reported, because the layout ./src/report/Lost.docx could not be read.');
    });
});

suite('Reports with Word and Excel layouts: tools and commands', () => {
    let dialogs: FakeDialogs;

    setup(async () => {
        await clearTestWorkspace();
        ReportDiagnostics.get().clear();
        writeWorkspaceFile('app.json', '{ "name": "My App" }');
        writeWorkspaceFile(REPORT_FILE, WORD_REPORT);
        createZipFile(workspacePath(WORD_FILE), WORD_LAYOUT);
        dialogs = new FakeDialogs();
    });

    teardown(() => {
        dialogs.restore();
        ReportDiagnostics.get().clear();
    });

    suiteTeardown(clearTestWorkspace);

    test('analyze: checks a report that only has a Word layout, from the AL file and from the layout', async () => {
        const expected = {
            report: REPORT_FILE,
            layout: undefined as string,
            alsoCompared: ['./src/report/CustomerOverview.docx'],
            missingColumns: [] as object[],
            unusedColumns: [{ name: 'Unused', line: 12 }],
            notes: undefined as string[]
        };
        assert.deepStrictEqual(await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) }), expected);
        assert.deepStrictEqual(await analyzeReportForAgent({ filePath: workspacePath(WORD_FILE) }), expected);

        const [unused] = reportProblems(REPORT_FILE);
        assert.strictEqual(unused.message, 'Column "Unused" is not used in the layout');
    });

    test('analyze: reports a field that the Word layout uses but AL does not define, and follows the layout file', async () => {
        writeWorkspaceFile(REPORT_FILE, WORD_REPORT.replace('column(Name; Name)', 'column(CustomerName; Name)'));
        const result = await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) });

        assert.deepStrictEqual(result.missingColumns, [{ name: 'Name', layout: './src/report/CustomerOverview.docx', uses: 2 }]);
        const problems = reportProblems(REPORT_FILE).filter(problem => problem.severity === vscode.DiagnosticSeverity.Error);
        assert.deepStrictEqual(problems.map(problem => [problem.range.start.line, problem.message]), [
            [2, 'The Word layout CustomerOverview.docx uses Name (2 places), but it is not a column of the AL dataset']
        ]);

        // The layout is corrected outside of VS Code, e.g. in Word
        fs.writeFileSync(workspacePath(WORD_FILE), renameFieldInWordLayout(fs.readFileSync(workspacePath(WORD_FILE)), 'Name', 'CustomerName'));
        await ReportDiagnostics.get().refreshFile(workspacePath(WORD_FILE));
        assert.deepStrictEqual(reportProblems(REPORT_FILE).filter(problem => problem.severity === vscode.DiagnosticSeverity.Error), []);
    });

    test('analyze: compares RDLC, Word and Excel layouts of one report', async () => {
        writeWorkspaceFile(REPORT_FILE, report([RDLC_PROPERTY, WORD_PROPERTY, EXCEL_PROPERTY]));
        writeWorkspaceFile('src/report/CustomerOverview.rdlc', '<Report>\n<Value>=Fields!No.Value</Value>\n</Report>');
        createZipFile(workspacePath(EXCEL_FILE), excelLayout(['No', 'Name', 'OldColumn']));

        const result = await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) });
        assert.strictEqual(result.layout, 'src/report/CustomerOverview.rdlc');
        assert.deepStrictEqual(result.alsoCompared, ['./src/report/CustomerOverview.docx', './src/report/CustomerOverview.xlsx']);
        assert.deepStrictEqual(result.missingColumns, [{ name: 'OldColumn', layout: './src/report/CustomerOverview.xlsx', uses: 1 }]);
        assert.deepStrictEqual(result.unusedColumns, []);
        assert.deepStrictEqual(result.notes, [
            'Unused columns are not reported, because the Excel layout ./src/report/CustomerOverview.xlsx shows every column of the dataset in its Data sheet.'
        ]);
    });

    test('analyze: a Word layout without a report cannot be checked', async () => {
        createZipFile(workspacePath('src/report/Orphan.docx'), WORD_LAYOUT);
        await assert.rejects(
            analyzeReportForAgent({ filePath: workspacePath('src/report/Orphan.docx') }),
            /^Error: No AL report refers to .*Orphan\.docx\. A Word or Excel layout can only be checked against its report: pass the AL file of the report\.$/
        );
    });

    test('layout: describes a Word and an Excel layout', async () => {
        const wordResult: any = await getReportLayoutForAgent({ filePath: workspacePath(REPORT_FILE), search: 'Amount' });
        assert.strictEqual(wordResult.type, 'word');
        assert.strictEqual(wordResult.layout, WORD_FILE);
        assert.deepStrictEqual(wordResult.repeaters, ['/Customer']);
        assert.deepStrictEqual(wordResult.fields, [{ field: '/Customer/Ledger_Entry/Amount', part: 'document', uses: 1 }]);

        writeWorkspaceFile(REPORT_FILE, report([WORD_PROPERTY, EXCEL_PROPERTY]));
        createZipFile(workspacePath(EXCEL_FILE), excelLayout(['No', 'Name', 'Amount']));
        const excelResult: any = await getReportLayoutForAgent({ filePath: workspacePath(REPORT_FILE), layoutPath: 'CustomerOverview.xlsx' });
        assert.strictEqual(excelResult.type, 'excel');
        assert.deepStrictEqual(excelResult.otherLayouts, ['./src/report/CustomerOverview.docx']);
        assert.deepStrictEqual(excelResult.dataColumns, ['No', 'Name', 'Amount']);
        assert.deepStrictEqual(excelResult.pivotTables.map((pivotTable: any) => pivotTable.name), ['SalesByCustomer']);
    });

    test('rename: updates the Word layout and names the Excel layout it did not change', async () => {
        writeWorkspaceFile(REPORT_FILE, report([WORD_PROPERTY, EXCEL_PROPERTY]));
        createZipFile(workspacePath(EXCEL_FILE), excelLayout(['No', 'Name', 'Amount']));
        const excelBefore = fs.readFileSync(workspacePath(EXCEL_FILE));

        const result = await renameReportColumnForAgent({ filePath: workspacePath(REPORT_FILE), oldName: 'Name', newName: 'CustomerName' });
        assert.deepStrictEqual(result.updatedLayouts, [WORD_FILE]);
        assert.strictEqual(result.note, 'Excel layouts are not updated: ./src/report/CustomerOverview.xlsx. Their queries and pivot tables still use the old name and have to be changed in Excel.');

        assert.ok(readWorkspaceFile(REPORT_FILE).includes('column(CustomerName; Name) { }'));
        const fields = getWordDatasetFields(readWordLayout(fs.readFileSync(workspacePath(WORD_FILE))));
        assert.deepStrictEqual(fields.find(field => field.name === 'CustomerName'), { name: 'CustomerName', uses: 2 });
        assert.ok(fs.readFileSync(workspacePath(EXCEL_FILE)).equals(excelBefore));

        const analysis = await analyzeReportForAgent({ filePath: workspacePath(REPORT_FILE) });
        assert.deepStrictEqual(analysis.missingColumns, [{ name: 'Name', layout: './src/report/CustomerOverview.xlsx', uses: 1 }], 'the analysis shows what is left to do in Excel');
    });

    test('fonts: only RDLC layouts can be changed', async () => {
        await assert.rejects(
            fixReportFontsForAgent({ filePath: workspacePath(REPORT_FILE) }),
            /^Error: CustomerOverview\.docx is not an RDLC layout\. The font can only be set in RDLC layouts\.$/
        );
    });

    test('the analysis command compares the dataset of a report that only has a Word layout', async () => {
        await openWorkspaceFile(REPORT_FILE);
        dialogs.pick(['Unused']).press('Fix Issues');
        await ReportAnalyzer.analyzeReport();

        assert.strictEqual(dialogs.quickPicks.length, 1, 'no question for the kind of analysis: only the dataset can be compared');
        assert.strictEqual(dialogs.messages[0].text, "Found 1 issue(s). View details in 'Report Analysis' output panel.");
        assert.deepStrictEqual(dialogs.quickPicks[0].labels, ['$(trash) Remove Unused Dataset Variables']);
        assert.ok(!readWorkspaceFile(REPORT_FILE).includes('column(Unused'));
        assert.ok(readWorkspaceFile(REPORT_FILE).includes('column(NameAndCity'), 'a column that only the Word layout uses stays');
        assert.deepStrictEqual(reportProblems(REPORT_FILE), []);
        dialogs.assertAllAnswersUsed();
    });

    test('the rename command updates the Word layout as well', async () => {
        const editor = await openWorkspaceFile(REPORT_FILE);
        setCursor(editor, 9);
        dialogs.type('CustomerName');
        await renameReportColumn();

        assert.deepStrictEqual(dialogs.texts('info'), ["Renamed 'Name' to 'CustomerName' in the AL file and in 1 layout file(s)."]);
        assert.ok(entryOf(fs.readFileSync(workspacePath(WORD_FILE)), 'word/document.xml').includes('/ns0:Customer[1]/ns0:CustomerName[1]"'));
    });
});
