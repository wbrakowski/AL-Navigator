import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { ALVariableOrdering } from '../../al/alVariableOrdering';
import { ALVarHelper } from '../../al/alVarHelper';
import { ALVariable } from '../../al/alVariable';
import { ALFile } from '../../al/alFile';
import { CommandType } from '../../al/codeActions/commandType';
import { createTempDir, removeTempDir } from './testHelper';

function createVariable(name: string, cmdType: CommandType = CommandType.LocalVariable): ALVariable {
    const variable = new ALVariable(name);
    variable.cmdType = cmdType;
    return variable;
}

suite('ALVariableOrdering', () => {
    test('object types come in the order of the AL guidelines', () => {
        const types = ['Record', 'Report', 'Codeunit', 'XmlPort', 'Page', 'Query', 'Notification', 'BigText', 'DateFormula', 'RecordId', 'RecordRef', 'FieldRef', 'FilterPageBuilder'];
        types.forEach((type, index) => assert.strictEqual(ALVariableOrdering.getVariableTypeSortPriority(type), index, type));
    });

    test('simple types come after all sorted types', () => {
        for (const type of ['Integer', 'Text', 'Boolean', 'Decimal', 'Label']) {
            assert.ok(!ALVariableOrdering.isSortedType(type), type);
            assert.ok(ALVariableOrdering.compareVariableTypes('FilterPageBuilder', type) < 0, type);
        }
    });

    test('the type is compared without regard to case', () => {
        assert.strictEqual(ALVariableOrdering.getVariableTypeSortPriority('record'), 0);
        assert.strictEqual(ALVariableOrdering.compareVariableTypes('CODEUNIT', 'Codeunit'), 0);
    });
});

suite('ALVarHelper', () => {
    test('getLongVarName removes everything but letters, digits and underscores', () => {
        assert.strictEqual(ALVarHelper.getLongVarName('Sales Header'), 'SalesHeader');
        assert.strictEqual(ALVarHelper.getLongVarName('G/L Entry'), 'GLEntry');
        assert.strictEqual(ALVarHelper.getLongVarName('No. Series'), 'NoSeries');
    });

    test('getShortVarName uses the abbreviations suggested by Microsoft', () => {
        assert.strictEqual(ALVarHelper.getShortVarName('Customer'), 'Cust');
        assert.strictEqual(ALVarHelper.getShortVarName('Vendor'), 'Vend');
        assert.strictEqual(ALVarHelper.getShortVarName('Sales Header'), 'SalesHdr');
        assert.strictEqual(ALVarHelper.getShortVarName('Item Journal Line'), 'ItemJnlLn');
        assert.strictEqual(ALVarHelper.getShortVarName('General Journal Line'), 'GenJnlLn');
    });

    test('getShortVarName combines words that belong together', () => {
        assert.strictEqual(ALVarHelper.getShortVarName('General Ledger Setup'), 'GLSetup');
    });

    test('getShortVarName returns an empty name for names without letters', () => {
        assert.strictEqual(ALVarHelper.getShortVarName('123'), '');
    });

    test('the variable type list contains the object types and is free of duplicates', () => {
        const types = ALVarHelper.getVariableTypeList();
        for (const type of ['Record', 'Codeunit', 'Page', 'Report', 'Query', 'XmlPort', 'Enum', 'Interface', 'InStream', 'OutStream']) {
            assert.ok(types.includes(type), type);
        }
        assert.strictEqual(new Set(types).size, types.length);
    });

    suite('type detection by variable name', () => {
        const expectations: [string, string][] = [
            ['IsHandled', 'Boolean'],
            ['PostingDate', 'Date'],
            ['StartTime', 'Time'],
            ['CustomerNo', 'Code[20]'],
            ['CurrencyCode', 'Code[10]'],
            ['Amount', 'Decimal'],
            ['LineNo', 'Integer'],
            ['Window', 'Dialog'],
            ['Description', 'Text'],
            ['RecRef', 'RecordRef'],
            ['MyRecordId', 'RecordId'],
            ['Variant', 'Variant']
        ];

        for (const [name, expectedType] of expectations) {
            test(`${name} is detected as ${expectedType}`, () => {
                const variable = createVariable(name);
                ALVarHelper.varNameMatchesPattern(variable, name);
                assert.ok(variable.alDataType, 'no type detected');
                assert.strictEqual(variable.alDataType.getStringForDataType(), expectedType);
            });
        }

        test('unknown names get no type', () => {
            const variable = createVariable('Something');
            ALVarHelper.varNameMatchesPattern(variable, 'Something');
            assert.strictEqual(variable.alDataType, undefined);
        });
    });
});

suite('ALVariable declarations', () => {
    test('record without special characters', () => {
        const variable = createVariable('Customer');
        variable.setDataType('Record', 1, 'Customer');
        assert.strictEqual(variable.getVariableDeclarationString(), 'Customer: Record Customer;');
    });

    test('object names that are not plain identifiers are quoted', () => {
        const names: [string, string][] = [
            ['Sales Header', 'Record "Sales Header"'],
            ['G/L Entry', 'Record "G/L Entry"'],
            ['No. Series', 'Record "No. Series"'],
            ['Cust.Ledger', 'Record "Cust.Ledger"']
        ];
        for (const [objectName, expected] of names) {
            const variable = createVariable('Rec');
            variable.setDataType('Record', 1, objectName);
            assert.strictEqual(variable.getVariableDeclarationString(), `Rec: ${expected};`);
        }
    });

    test('temporary is only added to records', () => {
        const record = createVariable('TempItem');
        record.isTemporary = true;
        record.setDataType('Record', 1, 'Item');
        assert.strictEqual(record.getVariableDeclarationString(), 'TempItem: Record Item temporary;');

        const codeunit = createVariable('TempMgt');
        codeunit.isTemporary = true;
        codeunit.setDataType('Codeunit', 1, 'Mgt');
        assert.strictEqual(codeunit.getVariableDeclarationString(), 'TempMgt: Codeunit Mgt;');
    });

    test('parameters have no semicolon', () => {
        const variable = createVariable('Customer', CommandType.Parameter);
        variable.setDataType('Record', 1, 'Customer');
        assert.strictEqual(variable.getVariableDeclarationString(), 'Customer: Record Customer');
    });

    test('Code and Text with and without length', () => {
        const code = createVariable('DocNo');
        code.setDataType('Code', 1, '20');
        assert.strictEqual(code.getVariableDeclarationString(), 'DocNo: Code[20];');

        const text = createVariable('Txt');
        text.setDataType('Text', 1);
        assert.strictEqual(text.getVariableDeclarationString(), 'Txt: Text;');
    });

    test('Label with text', () => {
        const variable = createVariable('HelloMsg');
        variable.setDataType('Label', 1, 'Hello');
        assert.strictEqual(variable.getVariableDeclarationString(), "HelloMsg: Label 'Hello';");
    });

    test('List, Dictionary and array', () => {
        const list = createVariable('Numbers');
        list.setDataType('List', 1);
        list.setDataType('Integer', 2);
        assert.strictEqual(list.getVariableDeclarationString(), 'Numbers: List of [Integer];');

        const dictionary = createVariable('Lookup');
        dictionary.setDataType('Dictionary', 1);
        dictionary.setDataType('Integer', 2);
        dictionary.setDataType('Text', 3);
        assert.strictEqual(dictionary.getVariableDeclarationString(), 'Lookup: Dictionary of [Integer, Text];');

        const array = createVariable('Values');
        array.setDataType('array', 1, '5');
        array.setDataType('Integer', 2);
        assert.strictEqual(array.getVariableDeclarationString(), 'Values: array[5] of Integer;');
    });

    test('ignored prefix and suffix are removed from manually typed names', () => {
        const variable = createVariable('EXItemKTG');
        variable.ignoreALPrefix = 'EX';
        variable.ignoreALSuffix = 'KTG';
        variable.setDataType('Integer', 1);
        assert.strictEqual(variable.getVariableDeclarationString(), 'Item: Integer;');
    });
});

suite('ALFile object detection', () => {
    let tempDir: string;

    function createALFile(content: string): ALFile {
        const filePath = path.join(tempDir, `Test${fs.readdirSync(tempDir).length}.al`);
        fs.writeFileSync(filePath, content);
        return new ALFile(vscode.Uri.file(filePath));
    }

    suiteSetup(() => tempDir = createTempDir());
    suiteTeardown(() => removeTempDir(tempDir));

    test('table with quoted name becomes a Record', () => {
        const alObject = createALFile('table 50100 "My Table"\n{\n}').alObject;
        assert.strictEqual(alObject.objectType, 'Record');
        assert.strictEqual(alObject.objectID, '50100');
        assert.strictEqual(alObject.objectNo, 50100);
        assert.strictEqual(alObject.objectName, 'My Table');
        assert.strictEqual(alObject.longVarName, 'MyTable');
    });

    test('object with unquoted name', () => {
        const alObject = createALFile('codeunit 50101 MyCodeunit\r\n{\r\n}').alObject;
        assert.strictEqual(alObject.objectType, 'Codeunit');
        assert.strictEqual(alObject.objectName, 'MyCodeunit');
    });

    test('declaration after copyright header, namespace and using statements', () => {
        const content = [
            '// ------------------------------------------------',
            '// Copyright (c) Contoso. All rights reserved.',
            '// ------------------------------------------------',
            'namespace Contoso.Sales;',
            '',
            'using Microsoft.Sales.Customer;',
            '',
            'page 50102 "Customer Overview"',
            '{',
            '}'
        ].join('\n');
        const alObject = createALFile(content).alObject;
        assert.strictEqual(alObject.objectType, 'Page');
        assert.strictEqual(alObject.objectNo, 50102);
        assert.strictEqual(alObject.objectName, 'Customer Overview');
    });

    test('declaration after a byte order mark and empty lines', () => {
        const alObject = createALFile('\uFEFF\n\nreport 50103 "My Report"\n{\n}').alObject;
        assert.strictEqual(alObject.objectType, 'Report');
        assert.strictEqual(alObject.objectName, 'My Report');
    });

    test('extension objects keep their own type', () => {
        assert.strictEqual(createALFile('tableextension 50104 "Cust Ext" extends Customer\n{\n}').alObject.objectType, 'Tableextension');
        assert.strictEqual(createALFile('pageextension 50105 "Cust Card Ext" extends "Customer Card"\n{\n}').alObject.objectType, 'Pageextension');
    });

    test('enums, queries and interfaces are detected', () => {
        assert.strictEqual(createALFile('enum 50106 "My Enum"\n{\n}').alObject.objectType, 'Enum');
        assert.strictEqual(createALFile('query 50107 "My Query"\n{\n}').alObject.objectType, 'Query');

        const alObject = createALFile('interface "IPrice Calculation"\n{\n}').alObject;
        assert.strictEqual(alObject.objectType, 'Interface');
        assert.strictEqual(alObject.objectName, 'IPrice Calculation');
        assert.strictEqual(alObject.objectNo, 0);
    });

    test('files without a supported object stay empty', () => {
        const alObject = createALFile('permissionset 50108 "My Permissions"\n{\n}').alObject;
        assert.strictEqual(alObject.objectType, '');
        assert.strictEqual(alObject.objectName, '');
    });
});
