import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { ALFiles } from '../../al/alFiles';
import { ALCodeOutlineExtension } from '../../al_code_outline/devToolsExtensionContext';
import { ObjectTypes } from '../../al/objectTypes';
import { UpdateTypes } from '../../additional/updateTypes';
import * as FolderHelper from '../../files/folderHelper';
import { createTempDir, removeTempDir } from './testHelper';

suite('VS Code test environment', () => {
    // The F5 test configuration uses the developer's own settings.
    if (process.env.AL_NAVIGATOR_TEST_PROFILE === 'isolated') {
        test('the isolated profile disables chat services and plugin updates', () => {
            const settings = vscode.workspace.getConfiguration();
            assert.strictEqual(settings.get('chat.disableAIFeatures'), true);
            assert.strictEqual(settings.get('extensions.autoUpdate'), 'off');
        });

        test('the isolated profile disables remote agent discovery before sign-in', () => {
            assert.strictEqual(vscode.workspace.getConfiguration('chat').get('remoteAgentHostsEnabled'), false);
        });
    }

    test('telemetry is disabled in the test host', () => {
        assert.strictEqual(vscode.env.isTelemetryEnabled, false);
    });
});

suite('ALFiles', () => {
    let alFiles: ALFiles;
    let tempDir: string;
    const originalGetObjectList = ALCodeOutlineExtension.getObjectList;

    suiteSetup(async () => {
        tempDir = createTempDir();
        // The object lists normally come from the AZ AL Dev Tools extension, which is not available in tests
        ALCodeOutlineExtension.getObjectList = async (objectType: string) => {
            switch (objectType) {
                case ObjectTypes.table: return ['Customer', 'Sales Header', 'Customer'];
                case ObjectTypes.codeunit: return ['Sales-Post'];
                case ObjectTypes.enum: return ['Sales Document Type'];
                default: return [];
            }
        };
        alFiles = new ALFiles();
        await alFiles.fillObjects();
    });

    suiteTeardown(() => {
        ALCodeOutlineExtension.getObjectList = originalGetObjectList;
        alFiles.dispose();
        removeTempDir(tempDir);
    });

    async function getDeclaration(varName: string): Promise<string> {
        const variable = await alFiles.getALVariableByName(varName, '', '');
        variable.typeAutomaticallyDetected = !!variable.alDataType;
        return variable.getVariableDeclarationString();
    }

    test('loads every object once', () => {
        assert.deepStrictEqual(alFiles.getObjectList(ObjectTypes.table), ['Customer', 'Sales Header']);
        assert.deepStrictEqual(alFiles.getObjectList(ObjectTypes.codeunit), ['Sales-Post']);
        assert.deepStrictEqual(alFiles.getObjectList(ObjectTypes.enum), ['Sales Document Type']);
        assert.deepStrictEqual(alFiles.getObjectList(ObjectTypes.page), []);
    });

    test('detects records by their full name', async () => {
        assert.strictEqual(await getDeclaration('Customer'), 'Customer: Record Customer;');
        assert.strictEqual(await getDeclaration('SalesHeader'), 'SalesHeader: Record "Sales Header";');
    });

    test('detects records by their abbreviated name', async () => {
        assert.strictEqual(await getDeclaration('Cust'), 'Cust: Record Customer;');
    });

    test('detects codeunits', async () => {
        assert.strictEqual(await getDeclaration('SalesPost'), 'SalesPost: Codeunit "Sales-Post";');
    });

    test('detects enums', async () => {
        assert.strictEqual(await getDeclaration('SalesDocumentType'), 'SalesDocumentType: Enum "Sales Document Type";');
    });

    test('extension objects are not offered as variable types', async () => {
        const uri = vscode.Uri.file(path.join(tempDir, 'CustExt.TableExt.al'));
        fs.writeFileSync(uri.fsPath, 'tableextension 50110 "Cust Extension" extends Customer\n{\n}');
        await alFiles.updateALFiles(uri, UpdateTypes.insert);

        const variable = await alFiles.getALVariableByName('CustExtension', '', '');
        assert.strictEqual(variable.alDataType, undefined);
    });

    test('the prefix Temp creates a temporary record', async () => {
        assert.strictEqual(await getDeclaration('TempCustomer'), 'TempCustomer: Record Customer temporary;');
    });

    test('names like Template are not temporary records', async () => {
        const variable = await alFiles.getALVariableByName('Template', '', '');
        assert.strictEqual(variable.isTemporary, false);
        assert.strictEqual(variable.alDataType, undefined);
    });

    test('a trailing digit is ignored for the type detection', async () => {
        assert.strictEqual(await getDeclaration('Customer2'), 'Customer2: Record Customer;');
    });

    test('falls back to the type detection by name pattern', async () => {
        assert.strictEqual(await getDeclaration('PostingDate'), 'PostingDate: Date;');
    });

    test('follows created, changed and deleted workspace files', async () => {
        const uri = vscode.Uri.file(path.join(tempDir, 'MyTable.Table.al'));

        fs.writeFileSync(uri.fsPath, 'table 50100 "My Table"\n{\n}');
        await alFiles.updateALFiles(uri, UpdateTypes.insert);
        assert.strictEqual(await getDeclaration('MyTable'), 'MyTable: Record "My Table";');

        fs.writeFileSync(uri.fsPath, 'table 50100 "Renamed Table"\n{\n}');
        await alFiles.updateALFiles(uri, UpdateTypes.modify);
        assert.strictEqual(await getDeclaration('RenamedTable'), 'RenamedTable: Record "Renamed Table";');
        assert.strictEqual((await alFiles.getALVariableByName('MyTable', '', '')).alDataType, undefined);
        assert.strictEqual(alFiles.getObjectList(ObjectTypes.table).filter(name => name === 'Renamed Table').length, 1);

        fs.unlinkSync(uri.fsPath);
        await alFiles.updateALFiles(uri, UpdateTypes.delete);
        assert.strictEqual((await alFiles.getALVariableByName('RenamedTable', '', '')).alDataType, undefined);
    });
});

suite('Workspace folders', () => {
    let workspace: string;

    function writeFile(relativePath: string, content: string = ''): void {
        const filePath = path.join(workspace, relativePath);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, content);
    }

    suiteSetup(() => {
        workspace = createTempDir();
        writeFile('src/report/Invoice.Report.al', 'report 50100 Invoice\n{\n}');
        writeFile('src/report/layouts/Invoice.rdlc');
        writeFile('src/reportextension/CustomerList.ReportExt.al', 'namespace Contoso;\n\nreportextension 50101 CustList extends "Customer - List"\n{\n}');
        writeFile('src/reportextension/CustomerList.rdl');
        writeFile('src/codeunit/Helper.Codeunit.al', 'codeunit 50102 Helper\n{\n    // runs report 50100\n}');
        writeFile('.alpackages/Microsoft_Base Application_27.0.0.0.app');
        writeFile('.hidden/Hidden.Report.al', 'report 50103 Hidden\n{\n}');
        writeFile('node_modules/pkg/Module.rdlc');
    });
    suiteTeardown(() => removeTempDir(workspace));

    test('finds the default folders for reports and report extensions', () => {
        assert.strictEqual(FolderHelper.findReportFolder(workspace), path.join(workspace, 'src', 'report'));
        assert.strictEqual(FolderHelper.findReportExtensionFolder(workspace), path.join(workspace, 'src', 'reportextension'));
        assert.strictEqual(FolderHelper.findReportFolder(path.join(workspace, 'src')), undefined);
    });

    test('finds the folders that contain report layouts', () => {
        assert.deepStrictEqual(FolderHelper.findFoldersWithReportLayouts(workspace), [
            path.join(workspace, 'src', 'report', 'layouts'),
            path.join(workspace, 'src', 'reportextension')
        ]);
    });

    test('finds the folders that contain reports or report extensions', () => {
        assert.deepStrictEqual(FolderHelper.findFoldersWithReportAlFiles(workspace), [
            path.join(workspace, 'src', 'report'),
            path.join(workspace, 'src', 'reportextension')
        ]);
    });

    test('uses the .alpackages folder of the workspace by default', () => {
        assert.strictEqual(FolderHelper.getAlPackagesFolder(workspace), path.join(workspace, '.alpackages'));
        assert.strictEqual(FolderHelper.getAlPackagesFolder(path.join(workspace, 'src')), undefined);
    });
});
