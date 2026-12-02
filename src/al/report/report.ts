import * as vscode from 'vscode';
import * as path from 'path';
import * as FolderHelper from '../../files/folderHelper';
import { findPackageEntryByFileName, getAllReportsFromAppFiles, ReportInfo, writeFileIfMissing } from '../../files/fileHelper';
import { AppPackage, openAppPackage } from '../../files/appPackage';
import { loadObjectTranslations } from '../../json/launchjson_updater';
import { findObjectTranslation } from '../../json/objectTranslations';
import { StringFunctions } from '../../additional/stringFunctions';
import { reportTextBuilder } from './reportTextBuilder';
import { buildLayoutCopyPairs, extractLayoutFiles, LayoutCopyPair, prepareCopiedReport, updateLayoutReferences } from './reportLayoutFiles';
import { ALCodeOutlineExtension } from '../../al_code_outline/devToolsExtensionContext';
import { log } from '../../additional/console';

export class Report {
  /**
   * Lets the user pick a report from the .app files of the package cache
   */
  static async selectReport(): Promise<ReportInfo | undefined> {
    const workspaceFolder = FolderHelper.getActiveWorkspacePath();
    if (!workspaceFolder) {
      vscode.window.showErrorMessage('No active workspace folder found.');
      return undefined;
    }

    const alpackagesFolderPath = FolderHelper.getAlPackagesFolder(workspaceFolder);
    if (!alpackagesFolderPath) {
      vscode.window.showErrorMessage("No .alpackages folder found in workspace. Please check the 'al.packageCachePath' setting if you use a custom path.");
      return undefined;
    }

    const items = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Loading reports from app packages...', cancellable: false },
      async (progress) => {
        try {
          progress.report({ message: 'Extracting reports from .app files...' });
          const reports = getAllReportsFromAppFiles(alpackagesFolderPath);

          progress.report({ message: 'Loading translations for reports...' });
          const { language, translations } = await loadObjectTranslations(workspaceFolder);

          return reports.map(report => {
            const translation = findObjectTranslation({ type: 'Report', name: report.name, caption: report.caption }, translations, language);
            return {
              label: `Report | ID: ${report.id} | ${translation ? `${report.name} / ${translation}` : report.name}`,
              description: `App: ${report.appName}`,
              report
            };
          });
        } catch (error) {
          vscode.window.showErrorMessage(`Error loading reports: ${error.message}`);
          return undefined;
        }
      }
    );

    if (!items) {
      return undefined;
    }
    if (items.length === 0) {
      vscode.window.showInformationMessage('No reports found in any app package. Only apps that include their source code can be read.');
      return undefined;
    }

    const selected = await vscode.window.showQuickPick(items, {
      placeHolder: 'Select a report to copy (Report | ID | Name | App)',
      matchOnDescription: true
    });
    return selected ? selected.report : undefined;
  }

  /**
   * Copies a report and its layouts from an app package into the workspace,
   * or creates a report extension for it that uses copies of the layouts.
   */
  static async copyReportToWorkspace(report: ReportInfo, createExtension: boolean) {
    const workspaceFolder = FolderHelper.getActiveWorkspacePath();
    if (!workspaceFolder) {
      vscode.window.showInformationMessage('No active workspace folder found.');
      return;
    }

    const objectName = await vscode.window.showInputBox({
      prompt: `Enter a name for the report object '${report.name}':`,
      value: report.name,
      validateInput: (name) => name && name.trim().length > 0 ? null : 'Object name cannot be empty.'
    });
    if (!objectName) {
      return;
    }

    const alFolder = await FolderHelper.promptForFolderSelection(this.findAlFolders(workspaceFolder, createExtension), 'AL');
    if (!alFolder) {
      return;
    }
    const layoutFolders = FolderHelper.findFoldersWithReportLayouts(workspaceFolder);
    const layoutFolder = layoutFolders.length > 0 ? await FolderHelper.promptForFolderSelection(layoutFolders, 'layout') : alFolder;
    if (!layoutFolder) {
      return;
    }

    try {
      const result = await this.createReportFiles(report, objectName, createExtension, workspaceFolder, alFolder, layoutFolder);
      if (!result) {
        vscode.window.showErrorMessage(`Report '${report.name}' not found in ${report.appName}.`);
        return;
      }

      vscode.window.showInformationMessage(
        result.createdFiles.length > 0
          ? `Created ${result.createdFiles.join(', ')} from ${report.appName}.`
          : `Nothing was created: ${path.basename(result.alFilePath)} and its layouts already exist.`
      );
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(result.alFilePath));
    } catch (error) {
      log(`ERROR creating report: ${error.stack || error.message}`);
      vscode.window.showErrorMessage(`Error creating report: ${error.message}`);
    }
  }

  /**
   * Writes the copied report or the report extension and the layouts. Existing files are kept.
   * @returns undefined if the app package does not contain the report anymore
   */
  static async createReportFiles(
    report: ReportInfo, objectName: string, createExtension: boolean, workspaceFolder: string, alFolder: string, layoutFolder: string
  ): Promise<{ alFilePath: string; createdFiles: string[]; objectId: number } | undefined> {
    const objectId = await this.getFirstSuggestedReportId();
    const appPackage = openAppPackage(report.appFilePath);
    const reportEntry = appPackage.getEntries().find(entry => entry.entryName === report.entryName);
    if (!reportEntry) {
      return undefined;
    }
    const reportContent = reportEntry.getData().toString('utf8');

    const targetFileName = StringFunctions.removeSpecialCharsAndSpaces(objectName);
    let layoutPairs = buildLayoutCopyPairs(extractLayoutFiles(reportContent), targetFileName);
    if (createExtension) {
      // The report extension refers to one RDLC and one Word layout, further layouts would be left unused
      layoutPairs = layoutPairs.filter(pair => pair === layoutPairs.find(p => p.type === pair.type) && pair.type !== 'other');
    }
    const layoutFolderInAl = FolderHelper.toWorkspaceRelativeFolder(workspaceFolder, layoutFolder);
    const createdFiles: string[] = [];
    const availableLayouts = this.copyLayoutFiles(appPackage, layoutPairs, layoutFolder, createdFiles);

    let alFilePath: string;
    if (createExtension) {
      const rdlcLayout = availableLayouts.find(layout => layout.type === 'rdlc');
      const wordLayout = availableLayouts.find(layout => layout.type === 'word');
      alFilePath = path.join(alFolder, `${targetFileName}.ReportExt.al`);
      const content = reportTextBuilder.getReportExtensionFileContent(
        report.name, objectName, objectId, rdlcLayout ? rdlcLayout.target : '', wordLayout ? wordLayout.target : '', layoutFolderInAl
      );
      if (writeFileIfMissing(alFilePath, content)) {
        createdFiles.unshift(path.basename(alFilePath));
      }
    } else {
      alFilePath = path.join(alFolder, `${targetFileName}.Report.al`);
      const content = updateLayoutReferences(prepareCopiedReport(reportContent, objectId, objectName, report.name), layoutFolderInAl, layoutPairs);
      if (writeFileIfMissing(alFilePath, content)) {
        createdFiles.unshift(path.basename(alFilePath));
      }
    }
    return { alFilePath, createdFiles, objectId };
  }

  /**
   * Returns the folders a new report can go to, the preferred one first.
   * Report extensions go to a folder for report extensions if there is one, otherwise next to the reports.
   */
  static findAlFolders(workspaceFolder: string, createExtension: boolean): string[] {
    const foldersWithReports = FolderHelper.findFoldersWithReportAlFiles(workspaceFolder);

    if (createExtension) {
      const extensionFolders = foldersWithReports.filter(folder => folder.toLowerCase().includes('reportextension'));
      if (extensionFolders.length > 0) {
        return extensionFolders;
      }
      const extensionFolder = FolderHelper.findReportExtensionFolder(workspaceFolder);
      if (extensionFolder) {
        return [extensionFolder];
      }
    }

    return foldersWithReports.length > 0 ? foldersWithReports : [FolderHelper.findReportFolder(workspaceFolder) || workspaceFolder];
  }

  // Returns the layouts that are available in the target folder. Existing files are kept and not overwritten.
  private static copyLayoutFiles(appPackage: AppPackage, layoutPairs: LayoutCopyPair[], layoutFolder: string, createdFiles: string[]): LayoutCopyPair[] {
    const availableLayouts: LayoutCopyPair[] = [];
    for (const layoutPair of layoutPairs) {
      const entry = findPackageEntryByFileName(appPackage, layoutPair.source);
      if (entry) {
        if (writeFileIfMissing(path.join(layoutFolder, layoutPair.target), entry.getData())) {
          createdFiles.push(layoutPair.target);
        }
        availableLayouts.push(layoutPair);
      }
    }
    return availableLayouts;
  }

  private static async getFirstSuggestedReportId(): Promise<number> {
    try {
      return (await ALCodeOutlineExtension.getFirstSuggestedReportId()) || 0;
    } catch (error) {
      log(`No object ID suggestion available: ${error.message}`);
      return 0;
    }
  }
}
