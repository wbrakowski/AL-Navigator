import * as assert from 'assert';
import { getStartupObject, parseLaunchJson, setStartupObject } from '../../json/launchJsonEditor';
import { compareVersions, scanPagesAndReports, selectLatestAppFiles } from '../../json/alObjectScanner';
import { RecentlyUsedObjectsManager } from '../../json/recentlyUsedObjects';
import { createFakeExtensionContext } from './testHelper';

const LAUNCH_JSON = `{
    // Use IntelliSense to learn about possible attributes.
    "version": "0.2.0",
    "configurations": [
        {
            "name": "Local Container", // my docker container
            "type": "al",
            "request": "launch",
            "server": "http://bc",
            "startupObjectId": 22,
            "startupObjectType": "Page",
        },
        /* {
            "name": "Disabled"
        }, */
        {
            "name": "Cloud Sandbox",
            "type": "al",
            "request": "launch",
            "environmentType": "Sandbox"
        },
    ]
}
`;

suite('launch.json editor', () => {
    test('parses launch.json with comments and trailing commas', () => {
        const launchJson = parseLaunchJson(LAUNCH_JSON);
        assert.strictEqual(launchJson.configurations.length, 2);
        assert.strictEqual(launchJson.configurations[0].name, 'Local Container');
        assert.strictEqual(launchJson.configurations[1].name, 'Cloud Sandbox');
    });

    test('reports the position of syntax errors', () => {
        assert.throws(() => parseLaunchJson('{\n  "configurations": oops\n}'), /Failed to parse launch.json:\nLine 2, Column \d+/);
    });

    test('accepts a file without configurations', () => {
        assert.deepStrictEqual(parseLaunchJson('{ "version": "0.2.0" }'), { version: '0.2.0' });
    });

    test('reads the first startup object', () => {
        assert.deepStrictEqual(getStartupObject(parseLaunchJson(LAUNCH_JSON)), { id: 22, type: 'Page' });
        assert.strictEqual(getStartupObject({ configurations: [{ name: 'No startup object' }] }), undefined);
        assert.deepStrictEqual(getStartupObject({ configurations: [{ startupObjectId: 50100 }] }), { id: 50100, type: 'Page' });
    });

    test('updates an existing startup object and keeps comments and all other content', () => {
        const updated = setStartupObject(LAUNCH_JSON, [0], 50100, 'Report');
        const expected = LAUNCH_JSON
            .replace('"startupObjectId": 22', '"startupObjectId": 50100')
            .replace('"startupObjectType": "Page"', '"startupObjectType": "Report"');
        assert.strictEqual(updated, expected);
    });

    test('adds the startup object to configurations that have none', () => {
        const updated = setStartupObject(LAUNCH_JSON, [1], 42, 'Page');
        const configurations = parseLaunchJson(updated).configurations;
        assert.strictEqual(configurations[1].startupObjectId, 42);
        assert.strictEqual(configurations[1].startupObjectType, 'Page');
        assert.strictEqual(configurations[1].environmentType, 'Sandbox');
        assert.strictEqual(configurations[0].startupObjectId, 22, 'other configurations stay untouched');
        assert.ok(updated.includes('// my docker container'));
        assert.ok(updated.includes('/* {'));
    });

    test('updates several configurations at once', () => {
        const configurations = parseLaunchJson(setStartupObject(LAUNCH_JSON, [0, 1], 9305, 'Page')).configurations;
        assert.deepStrictEqual(configurations.map(c => c.startupObjectId), [9305, 9305]);
    });

    test('keeps tab indentation and Windows line endings when adding properties', () => {
        const content = '{\r\n\t"configurations": [\r\n\t\t{\r\n\t\t\t"name": "Tabs"\r\n\t\t}\r\n\t]\r\n}\r\n';
        const updated = setStartupObject(content, [0], 30, 'Page');
        assert.ok(updated.includes('\r\n\t\t\t"startupObjectId": 30'), updated);
        assert.ok(!/[^\r]\n/.test(updated), 'no Unix line endings');
        assert.ok(!/^ +"/m.test(updated), 'no space indentation');
    });
});

suite('AL object scanner', () => {
    test('finds pages and reports with quoted and unquoted names', () => {
        const objects = scanPagesAndReports('page 50100 "My Page"\n{\n}\n\nreport 50101 MyReport\n{\n}', 'Test App');
        assert.deepStrictEqual(objects, [
            { id: 50100, name: 'My Page', type: 'Page', appName: 'Test App', caption: undefined },
            { id: 50101, name: 'MyReport', type: 'Report', appName: 'Test App', caption: undefined }
        ]);
    });

    test('finds the declaration after a byte order mark, namespace and comments', () => {
        const content = '\uFEFFnamespace Contoso;\n\n// A page\npage 50100 "My Page"\n{\n}';
        assert.strictEqual(scanPagesAndReports(content, 'App').length, 1);
    });

    test('ignores other object types and mentions inside the code', () => {
        const content = [
            'pageextension 50100 "Customer Card Ext" extends "Customer Card"',
            '{',
            '}',
            'reportextension 50101 "My Report Ext" extends "Customer - List"',
            '{',
            '    // Copied from report 101: "Customer - List"',
            '}',
            'codeunit 50102 "Run Page 21"',
            '{',
            '}'
        ].join('\n');
        assert.deepStrictEqual(scanPagesAndReports(content, 'App'), []);
    });

    test('filters by object type', () => {
        const content = 'page 50100 "My Page"\n{\n}\nreport 50101 "My Report"\n{\n}';
        assert.deepStrictEqual(scanPagesAndReports(content, 'App', ['report']).map(o => o.name), ['My Report']);
    });

    test('reads the caption of the object', () => {
        const content = [
            'page 50100 "Customer Overview"',
            '{',
            "    Caption = 'Customers';",
            '    PageType = List;',
            '    layout',
            '    {',
            "        field(Name; Rec.Name) { Caption = 'Field Caption'; }",
            '    }',
            '}'
        ].join('\n');
        assert.strictEqual(scanPagesAndReports(content, 'App')[0].caption, 'Customers');
    });

    test('does not mistake a field caption for the object caption', () => {
        const content = [
            'page 50100 "Customer Overview"',
            '{',
            '    PageType = List;',
            '    layout',
            '    {',
            "        field(Name; Rec.Name) { Caption = 'Field Caption'; }",
            '    }',
            '}'
        ].join('\n');
        assert.strictEqual(scanPagesAndReports(content, 'App')[0].caption, undefined);
    });

    test('ignores locked captions because they are technical names', () => {
        const content = "page 50100 \"API Customers\"\n{\n    Caption = 'customers', Locked = true;\n    PageType = API;\n}";
        assert.strictEqual(scanPagesAndReports(content, 'App')[0].caption, undefined);
    });

    test('reads captions with an apostrophe', () => {
        const content = "report 50100 \"My Report\"\n{\n    Caption = 'Customer''s Orders';\n}";
        assert.strictEqual(scanPagesAndReports(content, 'App')[0].caption, "Customer's Orders");
    });

    test('compares version numbers by their numeric parts', () => {
        assert.strictEqual(compareVersions('27.0.38460.40242', '27.0.38460.40242'), 0);
        assert.strictEqual(compareVersions('27.10.0.0', '27.9.0.0'), 1);
        assert.strictEqual(compareVersions('26.5.0.0', '27.0.0.0'), -1);
        assert.strictEqual(compareVersions('27.0', '27.0.0.1'), -1);
    });

    test('selects the latest version of each app and skips the workspace app', () => {
        const appFiles = [
            'Microsoft_Base Application_27.0.38460.40242.app',
            'Microsoft_Base Application_27.10.1.0.app',
            'Microsoft_Base Application_26.5.0.0.app',
            'Microsoft_System Application_27.0.0.0.app',
            'Contoso_My_App_1.0.0.0.app',
            'Contoso_My_App_1.0.0.1.app',
            'unexpected.app'
        ];
        assert.deepStrictEqual(selectLatestAppFiles(appFiles, 'My_App'), [
            'Microsoft_Base Application_27.10.1.0.app',
            'Microsoft_System Application_27.0.0.0.app'
        ]);
        assert.ok(selectLatestAppFiles(appFiles).includes('Contoso_My_App_1.0.0.1.app'));
    });
});

suite('Recently used startup objects', () => {
    test('the most recently used object comes first', async () => {
        const manager = new RecentlyUsedObjectsManager(createFakeExtensionContext());
        await manager.addRecentlyUsedObject(22, 'Customer List', 'Page');
        await manager.addRecentlyUsedObject(50100, 'My Report', 'Report');
        assert.deepStrictEqual(manager.getRecentlyUsedObjects().map(o => o.id), [50100, 22]);
    });

    test('using an object again moves it to the top without a duplicate', async () => {
        const manager = new RecentlyUsedObjectsManager(createFakeExtensionContext());
        await manager.addRecentlyUsedObject(22, 'Customer List', 'Page');
        await manager.addRecentlyUsedObject(27, 'Vendor List', 'Page');
        await manager.addRecentlyUsedObject(22, 'Customer List', 'Page');
        assert.deepStrictEqual(manager.getRecentlyUsedObjects().map(o => o.id), [22, 27]);
    });

    test('a page and a report with the same ID are different objects', async () => {
        const manager = new RecentlyUsedObjectsManager(createFakeExtensionContext());
        await manager.addRecentlyUsedObject(50100, 'My Page', 'Page');
        await manager.addRecentlyUsedObject(50100, 'My Report', 'Report');
        assert.strictEqual(manager.getRecentlyUsedObjects().length, 2);
    });

    test('keeps the 10 most recent objects', async () => {
        const manager = new RecentlyUsedObjectsManager(createFakeExtensionContext());
        for (let id = 1; id <= 12; id++) {
            await manager.addRecentlyUsedObject(id, `Page ${id}`, 'Page');
        }
        const ids = manager.getRecentlyUsedObjects().map(o => o.id);
        assert.strictEqual(ids.length, 10);
        assert.ok(ids.includes(12) && ids.includes(3) && !ids.includes(2) && !ids.includes(1));
    });

    test('clears the list', async () => {
        const manager = new RecentlyUsedObjectsManager(createFakeExtensionContext());
        await manager.addRecentlyUsedObject(22, 'Customer List', 'Page');
        await manager.clearRecentlyUsedObjects();
        assert.deepStrictEqual(manager.getRecentlyUsedObjects(), []);
    });

    test('formats the time since the last use', () => {
        const manager = new RecentlyUsedObjectsManager(createFakeExtensionContext());
        const now = Date.UTC(2026, 0, 15, 12, 0, 0);
        const minute = 60000;
        assert.strictEqual(manager.getTimeAgo(now - 30 * 1000, now), 'just now');
        assert.strictEqual(manager.getTimeAgo(now - 5 * minute, now), '5m ago');
        assert.strictEqual(manager.getTimeAgo(now - 2 * 60 * minute, now), '2h ago');
        assert.strictEqual(manager.getTimeAgo(now - 3 * 24 * 60 * minute, now), '3d ago');
        assert.strictEqual(manager.getTimeAgo(now - 30 * 24 * 60 * minute, now), new Date(now - 30 * 24 * 60 * minute).toLocaleDateString());
    });
});
