import * as assert from 'assert';
import * as vscode from 'vscode';
import { ALFiles } from '../../al/alFiles';
import { ALCodeActionsProvider } from '../../al/codeActions/alCodeActionsProvider';
import { ALCodeOutlineExtension } from '../../al_code_outline/devToolsExtensionContext';
import { ObjectTypes } from '../../al/objectTypes';
import {
    clearTestWorkspace,
    createFakeExtensionContext,
    FakeDialogs,
    openWorkspaceFile,
    setCursor,
    setSetting,
    writeWorkspaceFile
} from './testHelper';

const CODEUNIT_FILE = 'src/QuickFix.Codeunit.al';

function codeunit(statement: string): string {
    return [
        /* 0 */ 'codeunit 50100 "Quick Fix"',
        /* 1 */ '{',
        /* 2 */ '    procedure Run()',
        /* 3 */ '    begin',
        /* 4 */ `        ${statement}`,
        /* 5 */ '    end;',
        /* 6 */ '}'
    ].join('\n');
}

suite('Create variable or parameter: quick fix flow', () => {
    let dialogs: FakeDialogs;
    let alFiles: ALFiles;
    let provider: ALCodeActionsProvider;
    let context: vscode.ExtensionContext;
    let diagnostics: vscode.DiagnosticCollection;
    let editor: vscode.TextEditor;
    const originalGetObjectList = ALCodeOutlineExtension.getObjectList;

    suiteSetup(() => {
        // The object lists normally come from the AZ AL Dev Tools extension, which is not available in tests
        ALCodeOutlineExtension.getObjectList = async (objectType: string) => {
            switch (objectType) {
                case ObjectTypes.table: return ['Customer', 'Sales Header', 'CCO Setup'];
                case ObjectTypes.codeunit: return ['Sales-Post'];
                case ObjectTypes.page: return ['Customer Card'];
                default: return [];
            }
        };
        context = createFakeExtensionContext();
        alFiles = new ALFiles();
        provider = new ALCodeActionsProvider(context, alFiles);
        diagnostics = vscode.languages.createDiagnosticCollection('al-navigator-test');
    });

    setup(async () => {
        await clearTestWorkspace();
        dialogs = new FakeDialogs();
    });

    teardown(async () => {
        dialogs.restore();
        diagnostics.clear();
        await setSetting('ignoreALPrefix', undefined);
    });

    suiteTeardown(async () => {
        ALCodeOutlineExtension.getObjectList = originalGetObjectList;
        diagnostics.dispose();
        alFiles.dispose();
        context.subscriptions.forEach(subscription => subscription.dispose());
        await clearTestWorkspace();
    });

    /**
     * Opens a codeunit with the statement, reports its first identifier as unknown (like the AL compiler does)
     * and returns the quick fixes for it.
     * @param cursorOffset Position of the cursor inside the identifier, by default at its end
     */
    async function getQuickFixes(content: string, identifier: string, diagnosticCode: string = 'AL0118', cursorOffset: number = identifier.length): Promise<vscode.CodeAction[]> {
        writeWorkspaceFile(CODEUNIT_FILE, content);
        editor = await openWorkspaceFile(CODEUNIT_FILE);

        const lines = content.split('\n');
        const line = lines.findIndex(text => text.includes(identifier));
        const column = lines[line].indexOf(identifier);
        const diagnostic = new vscode.Diagnostic(
            new vscode.Range(line, column, line, column + identifier.length),
            `The name '${identifier}' does not exist in the current context.`,
            vscode.DiagnosticSeverity.Error
        );
        diagnostic.code = diagnosticCode;
        diagnostics.set(editor.document.uri, [diagnostic]);

        setCursor(editor, line, column + cursorOffset);
        return provider.provideCodeActions(editor.document, editor.selection) || [];
    }

    /**
     * Runs a quick fix. VS Code does not wait for the command of a code action, so the test calls
     * the command object of the provider directly to know when the variable was inserted.
     */
    async function applyQuickFix(quickFixes: vscode.CodeAction[], kind: 'local variable' | 'global variable' | 'parameter'): Promise<string[]> {
        const quickFix = quickFixes.find(action => action.title.includes(kind));
        assert.ok(quickFix, `No quick fix for a ${kind}: ${quickFixes.map(action => action.title).join(', ')}`);

        const internals = provider as any;
        const command = [internals._addLocalVarCmd, internals._addGlobalVarCmd, internals._addParamCmd]
            .find(candidate => candidate.name === quickFix.command.command);
        await command.runAsync(new vscode.Range(editor.selection.active, editor.selection.active));
        return editor.document.getText().split('\n');
    }

    test('offers a local variable, a global variable and a parameter for an unknown name', async () => {
        const quickFixes = await getQuickFixes(codeunit('Customer.Get();'), 'Customer');

        assert.deepStrictEqual(quickFixes.map(action => action.title), [
            'Add local variable Customer (AL Navigator)',
            'Add global variable Customer (AL Navigator)',
            'Add parameter Customer (AL Navigator)'
        ]);
        assert.ok(quickFixes.every(action => action.kind.value === vscode.CodeActionKind.QuickFix.value));
    });

    test('offers nothing for procedure calls and for other diagnostics', async () => {
        assert.deepStrictEqual(await getQuickFixes(codeunit('DoSomething();'), 'DoSomething'), []);
        assert.deepStrictEqual(await getQuickFixes(codeunit('Customer.Get();'), 'Customer', 'AL0132'), []);
    });

    test('creates a local variable with the type that belongs to its name', async () => {
        const lines = await applyQuickFix(await getQuickFixes(codeunit('Customer.Get();'), 'Customer'), 'local variable');

        assert.deepStrictEqual(lines.slice(2, 7), [
            '    procedure Run()',
            '    var',
            '        Customer: Record Customer;',
            '    begin',
            '        Customer.Get();'
        ]);
        assert.strictEqual(dialogs.quickPicks.length, 0, 'the type is detected without asking');
    });

    test('creates a global variable in a new var section at the end of the object', async () => {
        const lines = await applyQuickFix(await getQuickFixes(codeunit('SalesHeader.Find();'), 'SalesHeader'), 'global variable');

        assert.deepStrictEqual(lines.slice(5), [
            '    end;',
            '    var',
            '        SalesHeader: Record "Sales Header";',
            '}'
        ]);
    });

    test('creates a parameter in the procedure of the cursor', async () => {
        const lines = await applyQuickFix(await getQuickFixes(codeunit('SalesPost.Run();'), 'SalesPost'), 'parameter');

        assert.strictEqual(lines[2], '    procedure Run(SalesPost: Codeunit "Sales-Post")');
        assert.strictEqual(lines.length, 7);
    });

    test('adds a variable to an existing var section in the order of the types', async () => {
        const content = codeunit('Customer.Get();').replace('    begin', '    var\n        SalesHeader: Record "Sales Header";\n        Counter: Integer;\n    begin');
        const lines = await applyQuickFix(await getQuickFixes(content, 'Customer'), 'local variable');

        assert.deepStrictEqual(lines.slice(3, 7), [
            '    var',
            '        Customer: Record Customer;',
            '        SalesHeader: Record "Sales Header";',
            '        Counter: Integer;'
        ]);
    });

    test('asks for the type of a name that it does not recognize', async () => {
        dialogs.pick('Integer');
        const lines = await applyQuickFix(await getQuickFixes(codeunit('Foo := 1;'), 'Foo'), 'local variable');

        assert.strictEqual(dialogs.quickPicks[0].placeHolder, 'Select variable type');
        assert.deepStrictEqual(lines.slice(3, 5), ['    var', '        Foo: Integer;']);
    });

    test('asks for the object and the name of an object variable and renames the variable in the code', async () => {
        dialogs.pick('Record', 'Sales Header', 'SalesHeader');
        const lines = await applyQuickFix(await getQuickFixes(codeunit('Foo.Find();'), 'Foo'), 'local variable');

        assert.strictEqual(dialogs.quickPicks[1].placeHolder, 'Select Record');
        assert.deepStrictEqual(dialogs.quickPicks[1].labels, ['Customer', 'Sales Header', 'CCO Setup']);
        assert.strictEqual(dialogs.quickPicks[2].placeHolder, 'Select variable name');
        assert.strictEqual(dialogs.quickPicks[2].labels[0], 'Foo', 'the typed name is offered first');
        assert.ok(dialogs.quickPicks[2].labels.includes('SalesHeader'));

        assert.deepStrictEqual(lines.slice(3, 7), [
            '    var',
            '        SalesHeader: Record "Sales Header";',
            '    begin',
            '        SalesHeader.Find();'
        ]);
    });

    test('renames the variable in the code wherever the cursor is in its name', async () => {
        dialogs.pick('Record', 'Sales Header', 'SalesHeader');
        const lines = await applyQuickFix(await getQuickFixes(codeunit('Foo.Find();'), 'Foo', 'AL0118', 1), 'local variable');

        assert.strictEqual(lines[6], '        SalesHeader.Find();');
    });

    test('keeps the typed name when it is selected', async () => {
        dialogs.pick('Page', 'Customer Card', 'Foo');
        const lines = await applyQuickFix(await getQuickFixes(codeunit('Foo.Run();'), 'Foo'), 'local variable');

        assert.deepStrictEqual(lines.slice(4, 7), ['        Foo: Page "Customer Card";', '    begin', '        Foo.Run();']);
    });

    const typesWithDetails: Array<{ title: string; picks: string[]; inputs: Array<string | undefined>; declaration: string }> = [
        { title: 'Text with a length', picks: ['Text'], inputs: ['50'], declaration: 'Foo: Text[50];' },
        { title: 'Text without a length', picks: ['Text'], inputs: [undefined], declaration: 'Foo: Text;' },
        { title: 'Code with a length', picks: ['Code'], inputs: ['20'], declaration: 'Foo: Code[20];' },
        { title: 'Label with its text', picks: ['Label'], inputs: ['Hello World'], declaration: "Foo: Label 'Hello World';" },
        { title: 'List', picks: ['List', 'Integer'], inputs: [], declaration: 'Foo: List of [Integer];' },
        { title: 'Dictionary', picks: ['Dictionary', 'Integer', 'Boolean'], inputs: [], declaration: 'Foo: Dictionary of [Integer, Boolean];' },
        { title: 'array', picks: ['array', 'Decimal'], inputs: ['5'], declaration: 'Foo: array[5] of Decimal;' }
    ];
    for (const type of typesWithDetails) {
        test(`asks for the details of the type ${type.title}`, async () => {
            dialogs.pick(...type.picks).type(...type.inputs);
            const lines = await applyQuickFix(await getQuickFixes(codeunit('Foo := Bar;'), 'Foo'), 'local variable');

            assert.strictEqual(lines[4].trim(), type.declaration);
            dialogs.assertAllAnswersUsed();
        });
    }

    test('creates nothing when the type selection is cancelled', async () => {
        const content = codeunit('Foo.Find();');
        const cancellations: Array<{ picks: Array<string | undefined>; inputs: Array<string | undefined> }> = [
            { picks: [undefined], inputs: [] },
            { picks: ['Record', undefined], inputs: [] },
            { picks: ['Record', 'Customer', undefined], inputs: [] },
            { picks: ['Code'], inputs: [undefined] },
            { picks: ['Label'], inputs: [undefined] },
            { picks: ['array'], inputs: [undefined] }
        ];
        for (const cancellation of cancellations) {
            dialogs.pick(...cancellation.picks).type(...cancellation.inputs);
            const lines = await applyQuickFix(await getQuickFixes(content, 'Foo'), 'local variable');
            assert.strictEqual(lines.join('\n'), content, JSON.stringify(cancellation));
        }
        dialogs.assertAllAnswersUsed();
    });

    test('alNavigator.ignoreALPrefix removes the prefix from the suggested variable names', async () => {
        dialogs.pick('Record', 'CCO Setup', undefined);
        await applyQuickFix(await getQuickFixes(codeunit('Foo.Get();'), 'Foo'), 'local variable');
        assert.deepStrictEqual(dialogs.quickPicks[2].labels.slice(0, 2), ['Foo', 'CCOSetup']);

        await setSetting('ignoreALPrefix', 'cco');
        dialogs.pick('Record', 'CCO Setup', 'Setup');
        const lines = await applyQuickFix(await getQuickFixes(codeunit('Foo.Get();'), 'Foo'), 'local variable');

        assert.deepStrictEqual(dialogs.quickPicks[5].labels.slice(0, 2), ['Foo', 'Setup']);
        assert.deepStrictEqual(lines.slice(3, 7), [
            '    var',
            '        Setup: Record "CCO Setup";',
            '    begin',
            '        Setup.Get();'
        ]);
    });
});
