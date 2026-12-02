import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as AdmZip from 'adm-zip';
import { openAppPackage, stripAppHeader } from '../../files/appPackage';
import { findPackageEntryByFileName, getAllReportsFromAppFiles, writeFileIfMissing } from '../../files/fileHelper';
import { toWorkspaceRelativeFolder } from '../../files/folderHelper';
import { buildLayoutCopyPairs, extractLayoutFiles, prepareCopiedReport, updateLayoutReferences } from '../../al/report/reportLayoutFiles';
import { reportTextBuilder } from '../../al/report/reportTextBuilder';
import { RdlcFileLocator } from '../../al/report/rdlcFileLocator';
import { createTempDir, removeTempDir } from './testHelper';

const MODERN_REPORT = [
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
    "            Caption = 'Standard Sales Order Confirmation (RDLC)';",
    '        }',
    '        layout("Order Confirmation (Word)")',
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

const LEGACY_REPORT = [
    'report 101 "Customer - List"',
    '{',
    "    RDLCLayout = './Sales/Reports/CustomerList.rdlc';",
    "    WordLayout = './Sales/Reports/CustomerList.docx';",
    '',
    '    dataset',
    '    {',
    '    }',
    '}'
].join('\n');

const PROCESSING_ONLY_REPORT = 'report 292 "Copy Sales Document"\n{\n    ProcessingOnly = true;\n}';

suite('App packages', () => {
    let tempDir: string;

    function createAppFile(fileName: string, entries: { [entryName: string]: string }): string {
        const zip = new AdmZip();
        for (const entryName of Object.keys(entries)) {
            zip.addFile(entryName, Buffer.from(entries[entryName], 'utf8'));
        }
        const header = Buffer.alloc(40);
        header.write('NAVX');
        const filePath = path.join(tempDir, fileName);
        fs.writeFileSync(filePath, Buffer.concat([header, zip.toBuffer()]));
        return filePath;
    }

    suiteSetup(() => {
        tempDir = createTempDir();
        createAppFile('Microsoft_Base Application_27.0.0.0.app', {
            'src/Sales/Document/StandardSalesOrderConf.Report.al': MODERN_REPORT,
            'src/Sales/Document/StandardSalesOrderConf.rdlc': '<Report>rdlc</Report>',
            'src/Sales/Document/StandardSalesOrderConf.docx': 'word',
            'src/Sales/Reports/CustomerList.Report.al': LEGACY_REPORT,
            'src/Sales/Customer/CustomerList.Page.al': 'page 22 "Customer List"\n{\n}',
            'SymbolReference.json': '{}'
        });
        createAppFile('Contoso_Symbols Only_1.0.0.0.app', { 'SymbolReference.json': '{}' });
        fs.writeFileSync(path.join(tempDir, 'Broken_App_1.0.0.0.app'), 'this is not an app file');
    });
    suiteTeardown(() => removeTempDir(tempDir));

    test('opens an app file by skipping its header', () => {
        const entryNames = openAppPackage(path.join(tempDir, 'Microsoft_Base Application_27.0.0.0.app')).getEntries().map(e => e.entryName);
        assert.ok(entryNames.includes('src/Sales/Reports/CustomerList.Report.al'));
        assert.strictEqual(entryNames.length, 6);
    });

    test('plain ZIP data is not shortened', () => {
        const zipData = new AdmZip().toBuffer();
        assert.strictEqual(stripAppHeader(zipData), zipData);
    });

    test('lists the reports of all readable apps sorted by ID', () => {
        const reports = getAllReportsFromAppFiles(tempDir);
        assert.deepStrictEqual(reports.map(r => [r.id, r.name, r.caption]), [
            [101, 'Customer - List', undefined],
            [1305, 'Standard Sales - Order Conf.', 'Sales - Confirmation']
        ]);
        assert.strictEqual(reports[1].appName, 'Microsoft_Base Application_27.0.0.0.app');
        assert.strictEqual(reports[1].entryName, 'src/Sales/Document/StandardSalesOrderConf.Report.al');
    });

    test('finds layout files by name, also when .rdl and .rdlc differ', () => {
        const appPackage = openAppPackage(path.join(tempDir, 'Microsoft_Base Application_27.0.0.0.app'));
        assert.strictEqual(findPackageEntryByFileName(appPackage, 'StandardSalesOrderConf.rdl').entryName, 'src/Sales/Document/StandardSalesOrderConf.rdlc');
        assert.strictEqual(findPackageEntryByFileName(appPackage, 'standardsalesorderconf.DOCX').entryName, 'src/Sales/Document/StandardSalesOrderConf.docx');
        assert.strictEqual(findPackageEntryByFileName(appPackage, 'Missing.rdlc'), undefined);
    });

    test('does not overwrite existing files', () => {
        const filePath = path.join(tempDir, 'new folder', 'Layout.rdlc');
        assert.strictEqual(writeFileIfMissing(filePath, 'first'), true);
        assert.strictEqual(writeFileIfMissing(filePath, 'second'), false);
        assert.strictEqual(fs.readFileSync(filePath, 'utf8'), 'first');
    });
});

suite('Report layout files', () => {
    test('finds the layouts of the rendering section', () => {
        assert.deepStrictEqual(extractLayoutFiles(MODERN_REPORT), [
            { path: './Sales/Document/StandardSalesOrderConf.rdlc', fileName: 'StandardSalesOrderConf.rdlc', type: 'rdlc' },
            { path: './Sales/Document/StandardSalesOrderConf.docx', fileName: 'StandardSalesOrderConf.docx', type: 'word' },
            { path: './Sales/Document/StandardSalesOrderConfEmail.docx', fileName: 'StandardSalesOrderConfEmail.docx', type: 'word' }
        ]);
    });

    test('finds the layouts of the RDLCLayout and WordLayout properties', () => {
        assert.deepStrictEqual(extractLayoutFiles(LEGACY_REPORT).map(l => [l.fileName, l.type]), [
            ['CustomerList.rdlc', 'rdlc'],
            ['CustomerList.docx', 'word']
        ]);
    });

    test('finds layouts with brackets in the name and Excel layouts', () => {
        const report = "report 50100 Test\n{\n    rendering\n    {\n        layout(\"Purchase Order (RDLC)\")\n        {\n            Caption = 'Purchase Order (RDLC)';\n            LayoutFile = './src/PurchaseOrder.rdl';\n            Type = RDLC;\n        }\n        layout(ExcelLayout)\n        {\n            Type = Excel;\n            LayoutFile = 'PurchaseOrder.xlsx';\n        }\n    }\n}";
        assert.deepStrictEqual(extractLayoutFiles(report).map(l => [l.fileName, l.type]), [
            ['PurchaseOrder.rdl', 'rdlc'],
            ['PurchaseOrder.xlsx', 'other']
        ]);
    });

    test('processing-only reports have no layouts', () => {
        assert.deepStrictEqual(extractLayoutFiles(PROCESSING_ONLY_REPORT), []);
    });

    test('the copies get the name of the new report', () => {
        assert.deepStrictEqual(buildLayoutCopyPairs(extractLayoutFiles(MODERN_REPORT), 'MyOrderConf'), [
            { source: 'StandardSalesOrderConf.rdlc', target: 'MyOrderConf.rdlc', type: 'rdlc' },
            { source: 'StandardSalesOrderConf.docx', target: 'MyOrderConf.docx', type: 'word' },
            { source: 'StandardSalesOrderConfEmail.docx', target: 'MyOrderConfEmail.docx', type: 'word' }
        ]);
    });

    test('further layouts of the same type are numbered and .rdl becomes .rdlc', () => {
        const layouts = extractLayoutFiles("rendering\n{\n    layout(A) { LayoutFile = 'A.rdl'; }\n    layout(B) { LayoutFile = 'B.rdl'; }\n    layout(C) { LayoutFile = 'C.docx'; }\n    layout(D) { LayoutFile = 'D.docx'; }\n}");
        assert.deepStrictEqual(buildLayoutCopyPairs(layouts, 'New').map(p => p.target), ['New.rdlc', 'New_1.rdlc', 'New.docx', 'New_1.docx']);
    });

    test('the copied report points to the copied layouts', () => {
        const pairs = buildLayoutCopyPairs(extractLayoutFiles(MODERN_REPORT), 'MyOrderConf');
        const updated = updateLayoutReferences(MODERN_REPORT, './src/report/', pairs);
        assert.deepStrictEqual(extractLayoutFiles(updated).map(l => l.path), [
            './src/report/MyOrderConf.rdlc',
            './src/report/MyOrderConf.docx',
            './src/report/MyOrderConfEmail.docx'
        ]);
        assert.strictEqual(updated.split('\r\n').length, MODERN_REPORT.split('\r\n').length, 'line endings are kept');
    });

    test('the copied report with layout properties points to the copied layouts', () => {
        const report = LEGACY_REPORT.replace("    WordLayout", "    ExcelLayout = './Sales/Reports/CustomerList.xlsx';\n    WordLayout");
        const pairs = buildLayoutCopyPairs(extractLayoutFiles(report), 'MyCustomerList');
        const updated = updateLayoutReferences(report, './', pairs);
        assert.ok(updated.includes("    RDLCLayout = './MyCustomerList.rdlc';"));
        assert.ok(updated.includes("    ExcelLayout = './MyCustomerList.xlsx';"));
        assert.ok(updated.includes("    WordLayout = './MyCustomerList.docx';"));
    });

    test('references to layouts that are not copied stay unchanged', () => {
        assert.strictEqual(updateLayoutReferences(LEGACY_REPORT, './new/', []), LEGACY_REPORT);
    });

    test('the copied report gets a new ID and name and names its origin', () => {
        const copied = prepareCopiedReport(LEGACY_REPORT, 50100, 'My Customer List', 'Customer - List');
        assert.deepStrictEqual(copied.split('\n').slice(0, 3), [
            'report 50100 "My Customer List"',
            '{',
            '    // Copied from report 101: "Customer - List"'
        ]);
        assert.strictEqual(copied.split('\n').length, LEGACY_REPORT.split('\n').length + 1);
    });

    test('ID 0 and an unchanged name keep the declaration', () => {
        const copied = prepareCopiedReport(MODERN_REPORT, 0, 'Standard Sales - Order Conf.', 'Standard Sales - Order Conf.');
        assert.ok(copied.startsWith('report 1305 "Standard Sales - Order Conf."\r\n{\r\n    // Copied from report 1305: "Standard Sales - Order Conf."\r\n'));
    });

    test('content without a report stays unchanged', () => {
        const page = 'page 22 "Customer List"\n{\n}';
        assert.strictEqual(prepareCopiedReport(page, 50100, 'New', 'Old'), page);
    });

    test('the report extension refers to the layouts', () => {
        assert.strictEqual(
            reportTextBuilder.getReportExtensionFileContent('Customer - List', 'My Customer List', 50100, 'MyCustomerList.rdlc', 'MyCustomerList.docx', './src/layouts/'),
            [
                'reportextension 50100 "My Customer List" extends "Customer - List"',
                '{',
                "    RDLCLayout = './src/layouts/MyCustomerList.rdlc';",
                "    WordLayout = './src/layouts/MyCustomerList.docx';",
                '',
                '    dataset',
                '    {',
                '    }',
                '}',
                ''
            ].join('\n')
        );
    });

    test('the report extension of a processing-only report has no layout properties', () => {
        const content = reportTextBuilder.getReportExtensionFileContent('Copy Sales Document', 'My Copy', 50101, '', '', './');
        assert.strictEqual(content, 'reportextension 50101 "My Copy" extends "Copy Sales Document"\n{\n    dataset\n    {\n    }\n}\n');
    });

    test('folders are referenced relative to the workspace with forward slashes', () => {
        const workspace = path.resolve('work', 'app');
        assert.strictEqual(toWorkspaceRelativeFolder(workspace, path.join(workspace, 'src', 'report')), './src/report/');
        assert.strictEqual(toWorkspaceRelativeFolder(workspace, workspace), './');
    });
});

suite('RDLC file locator', () => {
    let tempDir: string;

    suiteSetup(() => {
        tempDir = createTempDir();
        fs.mkdirSync(path.join(tempDir, 'src', 'report'), { recursive: true });
        fs.writeFileSync(path.join(tempDir, 'src', 'report', 'Order.rdlc'), '');
        fs.writeFileSync(path.join(tempDir, 'src', 'report', 'Invoice.rdl'), '');
        fs.writeFileSync(path.join(tempDir, 'src', 'report', 'Local.rdlc'), '');
    });
    suiteTeardown(() => removeTempDir(tempDir));

    test('extracts RDLC layouts only', () => {
        assert.deepStrictEqual(RdlcFileLocator.extractLayoutPaths(MODERN_REPORT), ['./Sales/Document/StandardSalesOrderConf.rdlc']);
        assert.deepStrictEqual(RdlcFileLocator.extractLayoutPaths(LEGACY_REPORT), ['./Sales/Reports/CustomerList.rdlc']);
        assert.deepStrictEqual(RdlcFileLocator.extractLayoutPaths(PROCESSING_ONLY_REPORT), []);
    });

    test('resolves paths relative to the workspace', () => {
        const alFile = path.join(tempDir, 'src', 'report', 'Order.Report.al');
        assert.strictEqual(RdlcFileLocator.resolveLayoutPath('./src/report/Order.rdlc', alFile, tempDir), path.join(tempDir, 'src', 'report', 'Order.rdlc'));
        assert.strictEqual(RdlcFileLocator.resolveLayoutPath('.\\src\\report\\Order.rdlc', alFile, tempDir), path.join(tempDir, 'src', 'report', 'Order.rdlc'));
    });

    test('resolves paths relative to the AL file', () => {
        const alFile = path.join(tempDir, 'src', 'report', 'Local.Report.al');
        assert.strictEqual(RdlcFileLocator.resolveLayoutPath('Local.rdlc', alFile, tempDir), path.join(tempDir, 'src', 'report', 'Local.rdlc'));
    });

    test('finds the file when .rdl and .rdlc are mixed up', () => {
        const alFile = path.join(tempDir, 'Invoice.Report.al');
        assert.strictEqual(RdlcFileLocator.resolveLayoutPath('./src/report/Invoice.rdlc', alFile, tempDir), path.join(tempDir, 'src', 'report', 'Invoice.rdl'));
    });

    test('returns the expected location of missing files', () => {
        const alFile = path.join(tempDir, 'src', 'Missing.Report.al');
        assert.strictEqual(RdlcFileLocator.resolveLayoutPath('./layouts/Missing.rdlc', alFile, tempDir), path.join(tempDir, 'layouts', 'Missing.rdlc'));
        assert.strictEqual(RdlcFileLocator.resolveLayoutPath('./layouts/Missing.rdlc', alFile, ''), path.join(tempDir, 'src', 'layouts', 'Missing.rdlc'));
    });

    test('layout paths are relative to the folder of the app.json', () => {
        const appRoot = path.join(tempDir, 'apps', 'MyApp');
        const alFile = path.join(appRoot, 'src', 'report', 'Order.Report.al');
        fs.mkdirSync(path.join(appRoot, 'src', 'report'), { recursive: true });
        fs.writeFileSync(path.join(appRoot, 'app.json'), '{}');
        fs.writeFileSync(path.join(appRoot, 'src', 'report', 'Order.rdlc'), '');

        assert.strictEqual(RdlcFileLocator.findAppRoot(alFile), appRoot);
        assert.deepStrictEqual(
            RdlcFileLocator.parseALFileForRDLCLayouts("report 50100 Order\n{\n    RDLCLayout = './src/report/Order.rdlc';\n}", alFile),
            [path.join(appRoot, 'src', 'report', 'Order.rdlc')]
        );
    });
});
