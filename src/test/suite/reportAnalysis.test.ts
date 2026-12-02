import * as assert from 'assert';
import { getBaseReportName, isProcessingOnlyReport, isReportObject } from '../../report/reportAlText';
import { addDatasetColumns, extractDatasetColumnNames, extractUsedFieldNames, findDatasetDifferences, removeDatasetColumns } from '../../report/reportDataset';
import { ReportFontFixer } from '../../report/reportFontFixer';
import { RdlExpressionFixer } from '../../report/rdlExpressionFixer';
import { variableSync } from '../../al/report/variableSync';
import { findColumnName, isInsideDataset } from '../../al/report/reportColumnRenamer';

const REPORT = [
    /*  0 */ 'report 50100 "Customer Overview"',
    /*  1 */ '{',
    /*  2 */ "    RDLCLayout = './CustomerOverview.rdlc';",
    /*  3 */ '',
    /*  4 */ '    dataset',
    /*  5 */ '    {',
    /*  6 */ '        dataitem(Customer; Customer)',
    /*  7 */ '        {',
    /*  8 */ '            column(No; "No.")',
    /*  9 */ '            {',
    /* 10 */ '            }',
    /* 11 */ '            column(Name; Name) { IncludeCaption = true; }',
    /* 12 */ '            column(Balance; "Balance (LCY)")',
    /* 13 */ '            {',
    /* 14 */ '            }',
    /* 15 */ '            column(FormattedDate; Format(WorkDate()))',
    /* 16 */ '            {',
    /* 17 */ '            }',
    /* 18 */ '            column(Unused; Address) { }',
    /* 19 */ '        }',
    /* 20 */ '    }',
    /* 21 */ '}'
].join('\n');

const REPORT_EXTENSION = [
    'reportextension 50101 "Customer Overview Ext" extends "Customer Overview"',
    '{',
    '    dataset',
    '    {',
    '        add(Customer)',
    '        {',
    '            column(City; City) { }',
    '        }',
    '    }',
    '}'
].join('\n');

const LAYOUT = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<Report>',
    '  <DataSets>',
    '    <DataSet Name="DataSet_Result">',
    '      <Fields>',
    '        <Field Name="No">',
    '          <DataField>No</DataField>',
    '        </Field>',
    '        <Field Name="NoSeries">',
    '          <DataField>NoSeries</DataField>',
    '        </Field>',
    '        <Field Name="Balance">',
    '          <DataField>Balance</DataField>',
    '        </Field>',
    '        <Field Name="BalanceFormat">',
    '          <DataField>BalanceFormat</DataField>',
    '        </Field>',
    '      </Fields>',
    '    </DataSet>',
    '  </DataSets>',
    '  <Body>',
    '    <Textbox Name="No">',
    '      <TextRun>',
    '        <Value>=Fields!No.Value &amp; " " &amp; Fields!NoSeries.Value</Value>',
    '        <Style>',
    '          <FontFamily>Arial</FontFamily>',
    '          <Format>=Fields!BalanceFormat.Value</Format>',
    '        </Style>',
    '      </TextRun>',
    '      <TextRun>',
    '        <Value>=First(Fields!name.Value) &amp; Fields!FormattedDate.Value</Value>',
    '        <Style>',
    '          <FontWeight>Bold</FontWeight>',
    '        </Style>',
    '      </TextRun>',
    '      <TextRun>',
    '        <Value>=Fields!Missing.Value</Value>',
    '        <Style>',
    '          <FontFamily>Segoe UI</FontFamily>',
    '        </Style>',
    '      </TextRun>',
    '      <TextRun>',
    '        <Value>*123*</Value>',
    '        <Style>',
    '          <FontFamily>IDAutomationHC39M</FontFamily>',
    '        </Style>',
    '      </TextRun>',
    '    </Textbox>',
    '  </Body>',
    '</Report>'
].join('\r\n');

suite('Report detection', () => {
    test('recognizes reports and report extensions', () => {
        assert.ok(isReportObject(REPORT));
        assert.ok(isReportObject(REPORT_EXTENSION));
        assert.ok(isReportObject('namespace Contoso;\n\nreport 50100 MyReport\n{\n}'));
        assert.ok(!isReportObject('codeunit 50100 "Report Helper"\n{\n    // runs report 50100\n}'));
    });

    test('recognizes processing-only reports', () => {
        assert.ok(isProcessingOnlyReport('report 50100 Batch\n{\n    ProcessingOnly = true;\n}'));
        assert.ok(isProcessingOnlyReport('report 50100 Batch\n{\n    dataset\n    {\n    }\n}'));
        assert.ok(!isProcessingOnlyReport(REPORT));
        assert.ok(!isProcessingOnlyReport("report 50100 X\n{\n    rendering\n    {\n        layout(A) { LayoutFile = 'A.docx'; }\n    }\n}"));
    });

    test('reads the base report of a report extension', () => {
        assert.strictEqual(getBaseReportName(REPORT_EXTENSION), 'Customer Overview');
        assert.strictEqual(getBaseReportName('reportextension 50101 MyExt extends MyReport\n{\n}'), 'MyReport');
        assert.strictEqual(getBaseReportName(REPORT), undefined);
    });
});

suite('Report dataset analysis', () => {
    test('lists the dataset columns of a report', () => {
        assert.deepStrictEqual(extractDatasetColumnNames(REPORT), ['No', 'Name', 'Balance', 'FormattedDate', 'Unused']);
        assert.deepStrictEqual(extractDatasetColumnNames(REPORT_EXTENSION), ['City']);
    });

    test('columns in comments are not part of the dataset', () => {
        assert.deepStrictEqual(extractDatasetColumnNames('            // column(Old; Old) { }\n            column(New; New) { }'), ['New']);
    });

    test('lists the fields used in the layout once each', () => {
        assert.deepStrictEqual(extractUsedFieldNames(LAYOUT), ['No', 'NoSeries', 'BalanceFormat', 'name', 'FormattedDate', 'Missing']);
    });

    test('finds unused columns and missing fields', () => {
        const differences = findDatasetDifferences(extractDatasetColumnNames(REPORT), extractUsedFieldNames(LAYOUT));
        assert.deepStrictEqual(differences.unused, ['Unused']);
        assert.deepStrictEqual(differences.missing, ['NoSeries', 'Missing']);
    });

    test('a column only used through its Format field counts as used', () => {
        assert.deepStrictEqual(findDatasetDifferences(['Balance'], ['BalanceFormat']), { unused: [], missing: [] });
    });

    test('column names that contain the word Format are compared by their full name', () => {
        assert.deepStrictEqual(findDatasetDifferences(['FormattedDate', 'DocumentFormat'], ['FormattedDate', 'DocumentFormat']), { unused: [], missing: [] });
        assert.deepStrictEqual(findDatasetDifferences(['FormattedDate'], []).unused, ['FormattedDate']);
    });

    test('names are compared without regard to case', () => {
        assert.deepStrictEqual(findDatasetDifferences(['Name'], ['name']), { unused: [], missing: [] });
    });

    test('removes unused columns with their lines and keeps everything else', () => {
        const result = removeDatasetColumns(REPORT, ['Unused', 'No']);
        assert.deepStrictEqual(result.removed, ['No', 'Unused']);
        const expected = REPORT.split('\n').filter((_, lineNo) => ![8, 9, 10, 18].includes(lineNo)).join('\n');
        assert.strictEqual(result.content, expected);
    });

    test('removing nothing keeps the content', () => {
        assert.deepStrictEqual(removeDatasetColumns(REPORT, ['DoesNotExist']), { content: REPORT, removed: [] });
    });

    test('adds missing columns after the last column', () => {
        const lines = addDatasetColumns(REPORT, ['NoSeries', 'Missing']).split('\n');
        assert.deepStrictEqual(lines.slice(18, 26), [
            '            column(Unused; Address) { }',
            '            column(NoSeries; NoSeries)',
            '            {',
            '            }',
            '            column(Missing; Missing)',
            '            {',
            '            }',
            '        }'
        ]);
        assert.deepStrictEqual(extractDatasetColumnNames(lines.join('\n')), ['No', 'Name', 'Balance', 'FormattedDate', 'Unused', 'NoSeries', 'Missing']);
    });

    test('adds columns to a report extension', () => {
        assert.deepStrictEqual(extractDatasetColumnNames(addDatasetColumns(REPORT_EXTENSION, ['PostCode'])), ['City', 'PostCode']);
    });

    test('adds the first column at the start of the last dataitem', () => {
        const report = 'report 50100 Empty\n{\n    dataset\n    {\n        dataitem(Customer; Customer)\n        {\n        }\n    }\n}';
        assert.deepStrictEqual(addDatasetColumns(report, ['Name']).split('\n').slice(4, 10), [
            '        dataitem(Customer; Customer)',
            '        {',
            '            column(Name; Name)',
            '            {',
            '            }',
            '        }'
        ]);
    });

    test('cannot add columns without a dataitem', () => {
        assert.strictEqual(addDatasetColumns('report 50100 Empty\n{\n}', ['Name']), undefined);
    });
});

suite('Report font analysis', () => {
    test('finds fonts other than Segoe UI but leaves barcode fonts alone', () => {
        assert.deepStrictEqual(ReportFontFixer.findWrongFonts(LAYOUT), [{ line: 25, column: 10, fontFamily: 'Arial' }]);
    });

    test('font names are compared without regard to case, and variants of Segoe UI are left alone', () => {
        const layout = LAYOUT
            .replace('<FontFamily>Segoe UI</FontFamily>', '<FontFamily>segoe uI</FontFamily>')
            .replace('<FontFamily>IDAutomationHC39M</FontFamily>', '<FontFamily>Segoe UI Semibold</FontFamily>');
        assert.deepStrictEqual(ReportFontFixer.findWrongFonts(layout).map(font => font.fontFamily), ['Arial']);
        const fixed = ReportFontFixer.fixFonts(layout).content;
        assert.ok(fixed.includes('<FontFamily>segoe uI</FontFamily>'), 'the spelling in the layout is kept');
        assert.ok(fixed.includes('<FontFamily>Segoe UI Semibold</FontFamily>'), 'a semibold heading stays semibold');
    });

    test('recognizes barcode fonts', () => {
        for (const font of ['IDAutomationHC39M', 'Code128', 'Free 3 of 9 Barcode', 'QR Code Font', 'DataMatrix']) {
            assert.ok(ReportFontFixer.isBarcodeFont(font), font);
        }
        assert.ok(!ReportFontFixer.isBarcodeFont('Arial'));
        assert.ok(!ReportFontFixer.isBarcodeFont('Segoe UI'));
    });

    test('finds text run styles without a font family', () => {
        assert.deepStrictEqual(ReportFontFixer.findTextRunsWithoutFont(LAYOUT), [{ line: 31, column: 15 }]);
    });

    test('replaces wrong fonts and adds the missing one', () => {
        const result = ReportFontFixer.fixFonts(LAYOUT);
        assert.strictEqual(result.replaced, 1);
        assert.strictEqual(result.added, 1);

        const lines = result.content.split('\r\n');
        assert.strictEqual(lines[25], '          <FontFamily>Segoe UI</FontFamily>');
        assert.deepStrictEqual(lines.slice(31, 35), [
            '        <Style>',
            '          <FontFamily>Segoe UI</FontFamily>',
            '          <FontWeight>Bold</FontWeight>',
            '        </Style>'
        ]);
        assert.ok(result.content.includes('<FontFamily>IDAutomationHC39M</FontFamily>'));
        assert.strictEqual(lines.length, LAYOUT.split('\r\n').length + 1);
    });

    test('a fixed layout has no font issues left', () => {
        const fixed = ReportFontFixer.fixFonts(LAYOUT).content;
        assert.deepStrictEqual(ReportFontFixer.findWrongFonts(fixed), []);
        assert.deepStrictEqual(ReportFontFixer.findTextRunsWithoutFont(fixed), []);
        assert.deepStrictEqual(ReportFontFixer.fixFonts(fixed), { content: fixed, replaced: 0, added: 0 });
    });

    test('adds the font to a style written in one line', () => {
        const layout = '<TextRun>\n  <Style><Color>Red</Color></Style>\n</TextRun>';
        assert.strictEqual(ReportFontFixer.fixFonts(layout).content, '<TextRun>\n  <Style>\n    <FontFamily>Segoe UI</FontFamily>\n    <Color>Red</Color></Style>\n</TextRun>');
    });
});

suite('RDL expression analysis', () => {
    const value = (expression: string) => `        <Value>${expression}</Value>`;

    test('valid expressions are not reported', () => {
        const layout = [
            value('=Fields!No.Value'),
            value('=Fields!No.Value &amp; " " &amp; Fields!Name.Value'),
            value('=Code.GetData(1,2)'),
            value('=Code.SetData(Fields!Data.Value, 1)'),
            value('=IIf(Fields!Amount.Value &gt; 0, "Yes", "No")'),
            value('=Sum(Fields!Amount.Value)'),
            value('=Parameters!Title.Value'),
            value('=First(Fields!CompanyName.Value, "DataSet_Result")'),
            value('=Globals!PageNumber'),
            value('Customer')
        ].join('\r\n');
        assert.deepStrictEqual(RdlExpressionFixer.findIrregularExpressions(layout), []);
        assert.deepStrictEqual(RdlExpressionFixer.fixExpressions(layout), { content: layout, replaced: 0 });
    });

    test('reports irregular expressions with their position', () => {
        const layout = [value('=Fields!No.Value'), value('=Code.GetData')].join('\n');
        const issues = RdlExpressionFixer.findIrregularExpressions(layout);
        assert.strictEqual(issues.length, 1);
        assert.strictEqual(issues[0].pattern, 'Code.GetData without parameters');
        assert.strictEqual(issues[0].line, 1);
        assert.strictEqual(issues[0].column, layout.split('\n')[1].indexOf('Code.GetData'));
        assert.strictEqual(issues[0].match, 'Code.GetData');
    });

    const corrections: [string, string][] = [
        ['=Code.GetData', '=Code.GetData(1,1)'],
        ['=Code.GetData(1)', '=Code.GetData(1,1)'],
        ['=Fields!Amount', '=Fields!Amount.Value'],
        ['=Parameters!Title', '=Parameters!Title.Value'],
        ['=Sum()', '=Sum(Fields!FieldName.Value)'],
        ['=', '=""'],
        ['=Fields!A.Value == 1', '=Fields!A.Value = 1']
    ];
    for (const [irregular, corrected] of corrections) {
        test(`corrects ${irregular}`, () => {
            const result = RdlExpressionFixer.fixExpressions(value(irregular) + '\r\n' + value('=Fields!Other.Value'));
            assert.strictEqual(result.content, value(corrected) + '\r\n' + value('=Fields!Other.Value'));
            assert.ok(result.replaced >= 1);
        });
    }

    test('a fixed layout has no irregular expressions left', () => {
        const layout = corrections.map(([irregular]) => value(irregular)).join('\r\n');
        const fixed = RdlExpressionFixer.fixExpressions(layout).content;
        assert.deepStrictEqual(RdlExpressionFixer.findIrregularExpressions(fixed), []);
    });
});

suite('Rename report column', () => {
    test('renames the field definition, its Format field and all references', () => {
        const renamed = variableSync.renameFieldInRdl(LAYOUT, 'Balance', 'BalanceLCY');
        assert.ok(renamed.includes('<Field Name="BalanceLCY">'));
        assert.ok(renamed.includes('<DataField>BalanceLCY</DataField>'));
        assert.ok(renamed.includes('<Field Name="BalanceLCYFormat">'));
        assert.ok(renamed.includes('<DataField>BalanceLCYFormat</DataField>'));
        assert.ok(renamed.includes('=Fields!BalanceLCYFormat.Value'));
        assert.ok(!/Balance(Format)?[<".]/.test(renamed), 'the old name is gone');
    });

    test('does not touch other fields that start with the same name or other elements with that name', () => {
        const renamed = variableSync.renameFieldInRdl(LAYOUT, 'No', 'CustomerNo');
        assert.ok(renamed.includes('<Value>=Fields!CustomerNo.Value &amp; " " &amp; Fields!NoSeries.Value</Value>'));
        assert.ok(renamed.includes('<Field Name="CustomerNo">'));
        assert.ok(renamed.includes('<Field Name="NoSeries">'));
        assert.ok(renamed.includes('<DataField>NoSeries</DataField>'));
        assert.ok(renamed.includes('<Textbox Name="No">'));
    });

    test('renaming an unused name changes nothing', () => {
        assert.strictEqual(variableSync.renameFieldInRdl(LAYOUT, 'DoesNotExist', 'NewName'), LAYOUT);
    });

    test('finds the column name in a line, wherever the cursor is', () => {
        assert.deepStrictEqual(findColumnName('            column(Balance; "Balance (LCY)")'), { name: 'Balance', start: 19 });
        assert.deepStrictEqual(findColumnName('column( Name ;Name) { }'), { name: 'Name', start: 8 });
        assert.strictEqual(findColumnName('            dataitem(Customer; Customer)'), undefined);
        assert.strictEqual(findColumnName('            // column(Name; Name)'), undefined);
    });

    test('accepts columns of dataitems and of report extensions only', () => {
        assert.ok(isInsideDataset(REPORT.split('\n'), 12));
        assert.ok(isInsideDataset(REPORT_EXTENSION.split('\n'), 6));
        assert.ok(!isInsideDataset(['page 50100 Test', '{', '    layout', '    {', '        column(Name; Name)'], 4));
    });
});
