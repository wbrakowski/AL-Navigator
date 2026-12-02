import * as assert from 'assert';
import * as vscode from 'vscode';
import { ALFileCrawler } from '../../al/alFileCrawler';
import { VarTextBuilder } from '../../document/varTextBuilder';
import { ALVariable } from '../../al/alVariable';
import { CommandType } from '../../al/codeActions/commandType';
import { closeAllEditors, openEditor, setCursor } from './testHelper';

// Line numbers are zero based, like in the VS Code API
const CODEUNIT = [
    /*  0 */ 'codeunit 50100 Test',
    /*  1 */ '{',
    /*  2 */ '    procedure DoSomething()',
    /*  3 */ '    var',
    /*  4 */ '        Customer: Record Customer;',
    /*  5 */ '        Counter: Integer;',
    /*  6 */ '    begin',
    /*  7 */ '        Counter := 1;',
    /*  8 */ '    end;',
    /*  9 */ '',
    /* 10 */ '    local procedure NoVars(Value: Integer)',
    /* 11 */ '    begin',
    /* 12 */ "        Message('x');",
    /* 13 */ '    end;',
    /* 14 */ '',
    /* 15 */ '    var',
    /* 16 */ '        GlobalCust: Record Customer;',
    /* 17 */ '        GlobalInt: Integer;',
    /* 18 */ '}'
].join('\n');

const CODEUNIT_WITHOUT_GLOBALS = [
    /* 0 */ 'codeunit 50101 Test2',
    /* 1 */ '{',
    /* 2 */ '    trigger OnRun()',
    /* 3 */ '    begin',
    /* 4 */ '    end;',
    /* 5 */ '}'
].join('\n');

const IN_PROCEDURE_WITH_VARS = 7;
const IN_PROCEDURE_WITHOUT_VARS = 12;

function createVariable(name: string, cmdType: CommandType): ALVariable {
    const variable = new ALVariable(name);
    variable.cmdType = cmdType;
    variable.setDataType('Record', 1, name);
    return variable;
}

suite('ALFileCrawler', () => {
    let editor: vscode.TextEditor;

    suiteSetup(async () => editor = await openEditor(CODEUNIT));
    suiteTeardown(closeAllEditors);

    test('finds the var section of the procedure at the cursor', () => {
        setCursor(editor, IN_PROCEDURE_WITH_VARS);
        assert.strictEqual(ALFileCrawler.findLocalVarSectionStartLineNo(), 3);
        assert.strictEqual(ALFileCrawler.findLocalVarSectionEndLineNo(false), 5);
        assert.strictEqual(ALFileCrawler.findProcedureStartLineNo(), 2);
    });

    test('reports a missing local var section', () => {
        setCursor(editor, IN_PROCEDURE_WITHOUT_VARS);
        assert.strictEqual(ALFileCrawler.findLocalVarSectionStartLineNo(), -1);
        assert.strictEqual(ALFileCrawler.findProcedureStartLineNo(), 10);
    });

    test('finds the global var section and ignores the local ones', () => {
        setCursor(editor, IN_PROCEDURE_WITH_VARS);
        assert.strictEqual(ALFileCrawler.findGlobalVarSectionStartLineNo(), 15);
        assert.strictEqual(ALFileCrawler.findGlobalVarSectionEndLineNo(), 17);
        assert.strictEqual(ALFileCrawler.findGlobalVarCreationPos(), 18);
    });

    suite('insert position of a new local variable', () => {
        const expectations: [string, string, number, string][] = [
            ['Record', 'Bank', 4, 'records are sorted by name: before Customer'],
            ['Record', 'Vendor', 5, 'records are sorted by name: after Customer, before the Integer'],
            ['Codeunit', 'Mgt', 5, 'object types come before simple types'],
            ['Integer', 'Amount', 5, 'same simple type is sorted by name: before Counter'],
            ['Integer', 'Total', 6, 'same simple type is sorted by name: after Counter'],
            ['Text', 'Name', 6, 'other simple types are added at the end']
        ];

        for (const [type, name, expectedLine, description] of expectations) {
            test(`${type} ${name}: ${description}`, () => {
                setCursor(editor, IN_PROCEDURE_WITH_VARS);
                assert.strictEqual(ALFileCrawler.findVariableInsertLineWithSorting(CommandType.LocalVariable, type, name), expectedLine);
            });
        }

        test('without a var section the variable goes in front of begin', () => {
            setCursor(editor, IN_PROCEDURE_WITHOUT_VARS);
            assert.strictEqual(ALFileCrawler.findVariableInsertLineWithSorting(CommandType.LocalVariable, 'Record', 'Vendor'), 11);
        });
    });

    test('insert position of a new global variable', () => {
        setCursor(editor, IN_PROCEDURE_WITH_VARS);
        assert.strictEqual(ALFileCrawler.findVariableInsertLineWithSorting(CommandType.GlobalVariable, 'Record', 'Vendor'), 17);
        assert.strictEqual(ALFileCrawler.findVariableInsertLineWithSorting(CommandType.GlobalVariable, 'Boolean', 'Found'), 18);
    });

    test('a parameter is inserted in the line of the procedure', () => {
        setCursor(editor, IN_PROCEDURE_WITHOUT_VARS);
        assert.strictEqual(ALFileCrawler.findVariableInsertLineWithSorting(CommandType.Parameter, 'Record', 'Vendor'), 10);
    });

    test('detects procedure calls', () => {
        // "Message" in line 12 is followed by a bracket, "Counter" in line 7 is not
        assert.strictEqual(ALFileCrawler.isProcedureCall(new vscode.Range(12, 8, 12, 15)), true);
        assert.strictEqual(ALFileCrawler.isProcedureCall(new vscode.Range(7, 8, 7, 15)), false);
    });

    suite('declaration text', () => {
        test('local variable in an existing var section', () => {
            setCursor(editor, IN_PROCEDURE_WITH_VARS);
            const declaration = VarTextBuilder.buildVarDeclaration(editor.selection, createVariable('Vendor', CommandType.LocalVariable));
            assert.strictEqual(declaration.declaration, '        Vendor: Record Vendor;');
            assert.strictEqual(declaration.createsVarSection, false);
        });

        test('local variable creates a missing var section', () => {
            setCursor(editor, IN_PROCEDURE_WITHOUT_VARS);
            const declaration = VarTextBuilder.buildVarDeclaration(editor.selection, createVariable('Vendor', CommandType.LocalVariable));
            assert.strictEqual(declaration.declaration, '    var\n        Vendor: Record Vendor;');
            assert.strictEqual(declaration.createsVarSection, true);
        });

        test('global variable in an existing var section', () => {
            setCursor(editor, IN_PROCEDURE_WITH_VARS);
            const declaration = VarTextBuilder.buildVarDeclaration(editor.selection, createVariable('Vendor', CommandType.GlobalVariable));
            assert.strictEqual(declaration.declaration, '        Vendor: Record Vendor;');
        });

        test('first parameter of a procedure', () => {
            setCursor(editor, IN_PROCEDURE_WITH_VARS);
            const declaration = VarTextBuilder.buildVarDeclaration(editor.selection, createVariable('Vendor', CommandType.Parameter));
            assert.strictEqual(declaration.declaration, 'Vendor: Record Vendor');
        });

        test('further parameters are separated by a semicolon', () => {
            setCursor(editor, IN_PROCEDURE_WITHOUT_VARS);
            const declaration = VarTextBuilder.buildVarDeclaration(editor.selection, createVariable('Vendor', CommandType.Parameter));
            assert.strictEqual(declaration.declaration, '; Vendor: Record Vendor');
        });
    });
});

suite('ALFileCrawler in an object without global variables', () => {
    let editor: vscode.TextEditor;

    suiteSetup(async () => editor = await openEditor(CODEUNIT_WITHOUT_GLOBALS));
    suiteTeardown(closeAllEditors);

    test('the global var section is created in front of the closing bracket', () => {
        setCursor(editor, 3);
        assert.strictEqual(ALFileCrawler.findGlobalVarSectionStartLineNo(), -1);
        assert.strictEqual(ALFileCrawler.findVariableInsertLineWithSorting(CommandType.GlobalVariable, 'Record', 'Vendor'), 5);

        const variable = new ALVariable('Vendor');
        variable.cmdType = CommandType.GlobalVariable;
        variable.setDataType('Record', 1, 'Vendor');
        const declaration = VarTextBuilder.buildVarDeclaration(editor.selection, variable);
        assert.strictEqual(declaration.declaration, '    var\n        Vendor: Record Vendor;');
        assert.strictEqual(declaration.createsVarSection, true);
    });
});
