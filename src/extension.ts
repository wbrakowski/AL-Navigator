'use strict';

import * as vscode from 'vscode';
import { CustomConsole, log } from './additional/console';
import * as Translator from './translation/translator';
import { ALFiles } from './al/alFiles';
import { ReportCreator } from './al/report/reportCreator';
import { renameReportColumn } from './al/report/reportColumnRenamer';
import * as LaunchJsonUpdater from './json/launchjson_updater';
import * as XlfUpdater from './xlf/xlf_updater';
import { ALCodeActionsProvider } from './al/codeActions/alCodeActionsProvider';
import { ReportAnalyzer } from './report/reportAnalyzer';
import { ReportDiagnostics } from './report/reportDiagnostics';
import { registerReportTools } from './report/reportTools';
import { QuickLaunchStatusBar } from './json/quickLaunchStatusBar';
import { FieldHoverProvider } from './additional/fieldHover';
import { setTranslationFilesFolder } from './external_resources/BaseAppTranslationFiles';

export function activate(context: vscode.ExtensionContext) {
    CustomConsole.customConsole = vscode.window.createOutputChannel('AL Navigator');
    context.subscriptions.push(CustomConsole.customConsole);

    setTranslationFilesFolder(context.globalStorageUri.fsPath);
    LaunchJsonUpdater.initializeRecentlyUsedManager(context);

    const quickLaunchStatusBar = new QuickLaunchStatusBar();
    context.subscriptions.push(quickLaunchStatusBar);

    // Every command listed here also has to be declared in package.json (contributes.commands)
    const commandsToRegister: { [command: string]: () => Promise<void> } = {
        'extension.ShowMSTranslation': () => Translator.showMicrosoftTranslation(false),
        'extension.ShowMSTranslationReverse': () => Translator.showMicrosoftTranslation(true),
        'extension.TranslateAndCopyToClipboard': () => Translator.translateAndCopyToClipboard(false),
        'extension.StartCreateReportDialog': () => ReportCreator.startCreateReportDialog(),
        'extension.analyzeReport': () => ReportAnalyzer.analyzeReport(),
        'extension.clearReportProblems': async () => ReportDiagnostics.get().clear(),
        'extension.selectStartupObjectId': async () => {
            await LaunchJsonUpdater.selectStartupObjectId();
            await quickLaunchStatusBar.updateStatusBarText();
        },
        'extension.clearObjectCache': () => LaunchJsonUpdater.clearObjectCache(),
        'extension.insertTranslationFromComment': () => XlfUpdater.insertTranslationFromComment(),
        'extension.renameALNavigator': () => renameReportColumn()
    };

    for (const command of Object.keys(commandsToRegister)) {
        context.subscriptions.push(vscode.commands.registerCommand(command, async () => {
            try {
                await commandsToRegister[command]();
            } catch (error) {
                log(`ERROR in ${command}: ${error.stack || error.message}`);
                vscode.window.showErrorMessage(`AL Navigator: ${error.message}`);
            }
        }));
    }

    const alFiles = new ALFiles();
    context.subscriptions.push(
        alFiles,
        ReportDiagnostics.get(),
        ...registerReportTools(),
        vscode.languages.registerCodeActionsProvider('al', new ALCodeActionsProvider(context, alFiles), {
            providedCodeActionKinds: ALCodeActionsProvider.providedCodeActionKinds,
        }),
        vscode.languages.registerHoverProvider('al', new FieldHoverProvider())
    );
}

export function deactivate() {
}
