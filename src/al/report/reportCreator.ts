import * as vscode from 'vscode';
import { Report } from './report';

export class ReportCreator {
    static async startCreateReportDialog() {
        const copyReport = 'Copy report including layout';
        const createExtension = 'Create report extension including layout';

        const selectedOption = await vscode.window.showQuickPick([copyReport, createExtension], {
            placeHolder: 'Select the desired operation',
        });
        if (!selectedOption) {
            return;
        }

        const report = await Report.selectReport();
        if (report) {
            await Report.copyReportToWorkspace(report, selectedOption === createExtension);
        }
    }
}
