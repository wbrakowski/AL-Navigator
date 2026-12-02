import * as assert from 'assert';
import * as LaunchJsonUpdater from '../../json/launchjson_updater';
import { parseLaunchJson } from '../../json/launchJsonEditor';
import { QuickLaunchStatusBar } from '../../json/quickLaunchStatusBar';
import {
    clearTestWorkspace,
    createAppFile,
    createFakeExtensionContext,
    FakeDialogs,
    openWorkspaceFile,
    readWorkspaceFile,
    setSetting,
    workspacePath,
    writeWorkspaceFile
} from './testHelper';

const LAUNCH_JSON = `{
    // Launch configurations of the test app
    "version": "0.2.0",
    "configurations": [
        {
            "name": "Sandbox",
            "type": "al",
            "request": "launch",
            "environmentType": "Sandbox",
            "startupObjectId": 30,
            "startupObjectType": "Page", // the item card
        },
        {
            "name": "Docker",
            "type": "al",
            "request": "launch",
            "server": "https://bc29",
            "serverInstance": "BC"
        }
    ]
}
`;

const WORKSPACE_PAGE = [
    'page 50100 "Customer Overview"',
    '{',
    "    Caption = 'Customer Overview', Comment = 'DEU=\"Debitorenübersicht\"';",
    '    PageType = List;',
    '}'
].join('\n');

function transUnit(id: string, source: string, target: string, generatorNote: string): string {
    return [
        `        <trans-unit id="${id}" size-unit="char" translate="yes" xml:space="preserve">`,
        `          <source>${source}</source>`,
        `          <target>${target}</target>`,
        `          <note from="Xliff Generator" annotates="general" priority="3">${generatorNote}</note>`,
        `        </trans-unit>`
    ].join('\n');
}

const BASE_APP_XLF = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<xliff version="1.2">',
    '  <file datatype="xml" source-language="en-US" target-language="de-DE" original="Base Application">',
    '    <body>',
    '      <group id="body">',
    transUnit('Page 2515400266 - Property 2879900210', 'Customers', 'Debitoren', 'Page Customer List - Property Caption'),
    transUnit('Report 1132266733 - Property 2879900210', 'Customer - List', 'Debitor - Liste', 'Report Customer - List - Property Caption'),
    '      </group>',
    '    </body>',
    '  </file>',
    '</xliff>'
].join('\n');

const BASE_APP = '.alpackages/Microsoft_Base Application_27.0.0.0.app';

const BASE_APP_ENTRIES = {
    'src/Sales/Customer/CustomerList.Page.al': "page 22 \"Customer List\"\n{\n    Caption = 'Customers';\n}",
    'src/Sales/Reports/CustomerList.Report.al': 'report 101 "Customer - List"\n{\n}',
    'src/Sales/Customer/Customer.Table.al': 'table 18 Customer\n{\n}',
    'Translations/Base Application.de-DE.xlf': BASE_APP_XLF
};

const OPTION_CURRENT = '$(file) Current Object';
const OPTION_RECENT = '$(history) Recently Used Objects';
const OPTION_POPULAR = '$(star-full) Popular Objects';
const OPTION_ALL = '$(list-unordered) All Objects';

/** The startup objects of all configurations of a launch.json, e.g. ['Page 22', undefined] */
function startupObjects(launchJson: string = '.vscode/launch.json'): Array<string | undefined> {
    return parseLaunchJson(readWorkspaceFile(launchJson)).configurations
        .map(configuration => configuration.startupObjectId === undefined
            ? undefined
            : `${configuration.startupObjectType} ${configuration.startupObjectId}`);
}

function statusBarText(statusBar: QuickLaunchStatusBar): string {
    return (statusBar as any).statusBarItem.text;
}

suite('Select startup object: dialog flow', () => {
    let dialogs: FakeDialogs;

    setup(async () => {
        await clearTestWorkspace();
        writeWorkspaceFile('app.json', '{ "name": "My App" }');
        writeWorkspaceFile('.vscode/launch.json', LAUNCH_JSON);
        writeWorkspaceFile('src/CustomerOverview.Page.al', WORKSPACE_PAGE);
        createAppFile(workspacePath(BASE_APP), BASE_APP_ENTRIES);

        dialogs = new FakeDialogs();
        LaunchJsonUpdater.initializeRecentlyUsedManager(createFakeExtensionContext());
        // The object cache is kept in the module, it must not survive from one test to the next
        await LaunchJsonUpdater.clearObjectCache();
        dialogs.messages.length = 0;
    });

    teardown(async () => {
        dialogs.restore();
        await setSetting('updateAllLaunchJsons', undefined);
        await setSetting('updateAllLaunchConfigurations', undefined);
    });

    suiteTeardown(clearTestWorkspace);

    test('sets a popular object in all configurations and keeps the comments of the launch.json', async () => {
        dialogs.pick('Popular Objects', 'Customer List', ['Sandbox', 'Docker']);
        await LaunchJsonUpdater.selectStartupObjectId();

        assert.deepStrictEqual(dialogs.quickPicks[0].labels, [OPTION_POPULAR, OPTION_ALL]);
        assert.deepStrictEqual(dialogs.quickPicks[2].labels.map(label => label.trim()), ['Sandbox', 'Docker']);
        assert.deepStrictEqual(dialogs.quickPicks[2].picked.map(label => label.trim()), ['Sandbox', 'Docker'], 'all configurations are preselected');

        assert.deepStrictEqual(startupObjects(), ['Page 22', 'Page 22']);
        const content = readWorkspaceFile('.vscode/launch.json');
        assert.ok(content.includes('// Launch configurations of the test app'));
        assert.ok(content.includes('// the item card'));
        assert.ok(content.includes('"serverInstance": "BC"'));

        assert.deepStrictEqual(dialogs.messages.map(message => message.text), [
            'Updated startupObjectId to Page | ID: 22 | Customer List in 2 configurations across 1 launch.json file.'
        ]);
        assert.deepStrictEqual(LaunchJsonUpdater.getCurrentStartupObjectName(), { id: 22, type: 'Page', name: 'Customer List' });
        dialogs.assertAllAnswersUsed();
    });

    test('changes only the selected configuration', async () => {
        dialogs.pick('Popular Objects', 'Sales Order List', ['Docker']);
        await LaunchJsonUpdater.selectStartupObjectId();

        assert.deepStrictEqual(startupObjects(), ['Page 30', 'Page 9305']);
        assert.deepStrictEqual(dialogs.texts('info'), [
            'Updated startupObjectId to Page | ID: 9305 | Sales Order List in 1 configuration across 1 launch.json file.'
        ]);
    });

    test('alNavigator.updateAllLaunchConfigurations updates all configurations without asking', async () => {
        await setSetting('updateAllLaunchConfigurations', true);
        dialogs.pick('Popular Objects', 'Item List');
        await LaunchJsonUpdater.selectStartupObjectId();

        assert.strictEqual(dialogs.quickPicks.length, 2);
        assert.deepStrictEqual(startupObjects(), ['Page 31', 'Page 31']);
    });

    test('lists the pages and reports of the workspace and the .app files with their translations', async () => {
        dialogs.pick('All Objects', 'Customer - List', ['Sandbox']);
        await LaunchJsonUpdater.selectStartupObjectId();

        assert.deepStrictEqual(dialogs.quickPicks[1].labels, [
            'Page | ID: 22 | Customer List / Debitoren',
            'Page | ID: 50100 | Customer Overview / Debitorenübersicht',
            'Report | ID: 101 | Customer - List / Debitor - Liste'
        ]);
        assert.deepStrictEqual(startupObjects(), ['Report 101', undefined]);
        assert.deepStrictEqual(LaunchJsonUpdater.getCurrentStartupObjectName(), { id: 101, type: 'Report', name: 'Customer - List / Debitor - Liste' });
    });

    test('a page that is added to the workspace appears in the list without clearing the cache', async () => {
        dialogs.pick('All Objects', undefined);
        await LaunchJsonUpdater.selectStartupObjectId();
        assert.strictEqual(dialogs.quickPicks[1].labels.length, 3);

        writeWorkspaceFile('src/VendorOverview.Page.al', 'page 50101 "Vendor Overview"\n{\n}');
        dialogs.pick('All Objects', 'Vendor Overview', ['Sandbox']);
        await LaunchJsonUpdater.selectStartupObjectId();

        assert.ok(dialogs.quickPicks[3].labels.includes('Page | ID: 50101 | Vendor Overview'), dialogs.quickPicks[3].labels.join('\n'));
        assert.deepStrictEqual(startupObjects(), ['Page 50101', undefined]);
    });

    test('offers the page of the active editor as current object', async () => {
        await openWorkspaceFile('src/CustomerOverview.Page.al');
        dialogs.pick('Current Object', ['Sandbox', 'Docker']);
        await LaunchJsonUpdater.selectStartupObjectId();

        assert.deepStrictEqual(dialogs.quickPicks[0].labels, [OPTION_CURRENT, OPTION_POPULAR, OPTION_ALL]);
        assert.deepStrictEqual(startupObjects(), ['Page 50100', 'Page 50100']);
        assert.deepStrictEqual(dialogs.texts('info'), [
            'Updated startupObjectId to Page | ID: 50100 | Customer Overview / Debitorenübersicht in 2 configurations across 1 launch.json file.'
        ]);
    });

    test('does not offer a current object for other AL objects', async () => {
        writeWorkspaceFile('src/Helper.Codeunit.al', 'codeunit 50102 Helper\n{\n}');
        await openWorkspaceFile('src/Helper.Codeunit.al');
        dialogs.pick(undefined);
        await LaunchJsonUpdater.selectStartupObjectId();

        assert.deepStrictEqual(dialogs.quickPicks[0].labels, [OPTION_POPULAR, OPTION_ALL]);
    });

    test('offers the objects that were used before, the last one first', async () => {
        dialogs.pick('Popular Objects', 'Customer List', ['Sandbox']);
        await LaunchJsonUpdater.selectStartupObjectId();
        dialogs.pick('Popular Objects', 'Item Card', ['Sandbox']);
        await LaunchJsonUpdater.selectStartupObjectId();

        dialogs.pick('Recently Used Objects', 'Customer List', ['Docker']);
        await LaunchJsonUpdater.selectStartupObjectId();

        const [options, recentObjects] = dialogs.quickPicks.slice(-3);
        assert.deepStrictEqual(options.labels, [OPTION_RECENT, OPTION_POPULAR, OPTION_ALL]);
        assert.deepStrictEqual(recentObjects.labels, ['Page | ID: 30 | Item Card', 'Page | ID: 22 | Customer List']);
        assert.deepStrictEqual(startupObjects(), ['Page 30', 'Page 22']);
        dialogs.assertAllAnswersUsed();
    });

    test('changes nothing when a dialog is cancelled', async () => {
        dialogs.pick(undefined);
        await LaunchJsonUpdater.selectStartupObjectId();
        assert.deepStrictEqual(dialogs.messages, []);

        dialogs.pick('Popular Objects', undefined);
        await LaunchJsonUpdater.selectStartupObjectId();
        assert.deepStrictEqual(dialogs.texts('info'), ['No object selected.']);

        dialogs.pick('Popular Objects', 'Customer List', undefined);
        await LaunchJsonUpdater.selectStartupObjectId();
        dialogs.pick('Popular Objects', 'Customer List', []);
        await LaunchJsonUpdater.selectStartupObjectId();
        assert.deepStrictEqual(dialogs.texts('info'), ['No object selected.', 'No configurations selected for update.', 'No configurations selected for update.']);

        assert.strictEqual(readWorkspaceFile('.vscode/launch.json'), LAUNCH_JSON);
        assert.strictEqual(LaunchJsonUpdater.getCurrentStartupObjectName(), undefined);
    });

    test('reports a missing launch.json', async () => {
        await clearTestWorkspace();
        dialogs.pick('Popular Objects', 'Customer List');
        await LaunchJsonUpdater.selectStartupObjectId();

        assert.deepStrictEqual(dialogs.texts('error'), ['No launch.json file found in the workspace.']);
    });

    test('reports a launch.json that cannot be parsed and leaves it unchanged', async () => {
        const broken = '{\n    "configurations": oops\n}';
        writeWorkspaceFile('.vscode/launch.json', broken);
        await setSetting('updateAllLaunchConfigurations', true);
        dialogs.pick('Popular Objects', 'Customer List');
        await LaunchJsonUpdater.selectStartupObjectId();

        assert.strictEqual(readWorkspaceFile('.vscode/launch.json'), broken);
        const errors = dialogs.texts('error');
        assert.strictEqual(errors.length, 2, errors.join('\n'));
        assert.ok(errors[0].startsWith(`Error updating ${workspacePath('.vscode/launch.json')}: Failed to parse launch.json`), errors[0]);
        assert.strictEqual(errors[1], 'Failed to update any launch.json files.');
    });

    suite('with several projects', () => {
        const PROJECT_A = 'ProjectA/.vscode/launch.json';
        const PROJECT_B = 'ProjectB/.vscode/launch.json';

        setup(async () => {
            await clearTestWorkspace();
            writeWorkspaceFile(PROJECT_A, LAUNCH_JSON);
            writeWorkspaceFile(PROJECT_B, LAUNCH_JSON);
        });

        test('asks which launch.json to update', async () => {
            dialogs.pick('Popular Objects', 'Customer List', 'ProjectB', ['Sandbox']);
            await LaunchJsonUpdater.selectStartupObjectId();

            assert.deepStrictEqual(dialogs.quickPicks[2].labels, ['$(check-all) Update All launch.json Files', '$(file) ProjectA', '$(file) ProjectB']);
            assert.deepStrictEqual(startupObjects(PROJECT_A), ['Page 30', undefined]);
            assert.deepStrictEqual(startupObjects(PROJECT_B), ['Page 22', undefined]);
        });

        test('updates the selected configurations of all files', async () => {
            dialogs.pick('Popular Objects', 'Customer List', 'Update All', ['Docker']);
            await LaunchJsonUpdater.selectStartupObjectId();

            assert.strictEqual(dialogs.quickPicks[3].labels.length, 4, 'the configurations of both files are offered in one dialog');
            assert.deepStrictEqual(startupObjects(PROJECT_A), ['Page 30', 'Page 22']);
            assert.deepStrictEqual(startupObjects(PROJECT_B), ['Page 30', 'Page 22']);
            assert.deepStrictEqual(dialogs.texts('info'), [
                'Updated startupObjectId to Page | ID: 22 | Customer List in 2 configurations across 2 launch.json files.'
            ]);
        });

        test('alNavigator.updateAllLaunchJsons updates all files without asking', async () => {
            await setSetting('updateAllLaunchJsons', true);
            await setSetting('updateAllLaunchConfigurations', true);
            dialogs.pick('Popular Objects', 'Customer List');
            await LaunchJsonUpdater.selectStartupObjectId();

            assert.strictEqual(dialogs.quickPicks.length, 2);
            assert.deepStrictEqual(startupObjects(PROJECT_A), ['Page 22', 'Page 22']);
            assert.deepStrictEqual(startupObjects(PROJECT_B), ['Page 22', 'Page 22']);
        });

        test('the status bar shows the startup object of the first project', async () => {
            writeWorkspaceFile(PROJECT_B, LAUNCH_JSON.replace('"startupObjectId": 30', '"startupObjectId": 31'));
            const statusBar = new QuickLaunchStatusBar();
            try {
                await statusBar.updateStatusBarText();
                assert.strictEqual(statusBarText(statusBar), '$(rocket) Page 30');
            } finally {
                statusBar.dispose();
            }
        });
    });

    suite('status bar', () => {
        test('shows the startup object of the launch.json and its name after a selection', async () => {
            const statusBar = new QuickLaunchStatusBar();
            try {
                await statusBar.updateStatusBarText();
                assert.strictEqual(statusBarText(statusBar), '$(rocket) Page 30', 'the name is unknown until an object was selected');

                dialogs.pick('Popular Objects', 'Customer List', ['Sandbox']);
                await LaunchJsonUpdater.selectStartupObjectId();
                await statusBar.updateStatusBarText();
                assert.strictEqual(statusBarText(statusBar), '$(rocket) Page 22: Customer List');
            } finally {
                statusBar.dispose();
            }
        });

        test('shows that no startup object is set', async () => {
            writeWorkspaceFile('.vscode/launch.json', '{ "configurations": [ { "name": "Empty" } ] }');
            const statusBar = new QuickLaunchStatusBar();
            try {
                await statusBar.updateStatusBarText();
                assert.strictEqual(statusBarText(statusBar), '$(rocket) No Startup');
            } finally {
                statusBar.dispose();
            }
        });
    });
});
