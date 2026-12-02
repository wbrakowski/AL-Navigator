# AL Navigator - AI Coding Agent Instructions

## Project Overview
AL Navigator is a VS Code extension for Microsoft Dynamics 365 Business Central AL development. It provides:

- quick fixes that create variables and parameters (error AL0118)
- startup object selection for launch.json, with a status bar button
- report tools: copy reports including layouts, analyze and fix layouts, rename dataset columns
- the same report functions as tools for agents in the VS Code chat, and the analysis findings in the Problems panel
- Microsoft translations (hover and commands) and translations from comments into XLF files

The extension sends no usage data. The only network access is the download of the Microsoft translation files. Do not add tracking or other network access without an explicit request.

## Architecture

### Entry point
`src/extension.ts` registers everything in `activate()`. A command exists in two places, and a test fails if they differ:

1. `package.json` under `contributes.commands` (ID and title, the title starts with `AL Navigator: `)
2. `commandsToRegister` in `src/extension.ts` (implementation). Errors thrown by a command are logged and shown by the registration loop.

### Folders

| Folder                  | Content                                                                                                                                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/al/`               | Variable creation: `ALFiles` (known objects, file watchers), `ALFile`, `ALVariable`, `ALVarHelper` (abbreviations, type detection by name), `ALFileCrawler` (var sections of the active editor), `ALVariableOrdering` |
| `src/al/codeActions/`   | `ALCodeActionsProvider` (quick fixes for AL0118) and `ALAddVarOrParamCodeCommand`                                                            |
| `src/al/report/`        | Report copy (`report.ts`, `reportLayoutFiles.ts`, `reportTextBuilder.ts`), layout lookup (`rdlcFileLocator.ts`), column rename (`reportColumnRenamer.ts`, `variableSync.ts`) |
| `src/report/`           | Report analysis: `reportAnalyzer.ts` (dialogs), `reportFindings.ts` (findings with positions), `reportDataset.ts`, `reportFontFixer.ts`, `rdlExpressionFixer.ts`, `reportAlText.ts`, `reportLayoutSummary.ts` (compact layout description), `officeLayouts.ts` (reading Word and Excel layouts, renaming in Word), `reportFiles.ts` (file lookup and analysis without dialogs), `reportDiagnostics.ts` (Problems panel), `reportTools.ts` (agent tools) |
| `src/json/`             | Startup object: `launchjson_updater.ts` (dialogs, object cache), `launchJsonEditor.ts`, `alObjectScanner.ts`, `objectTranslations.ts`, `recentlyUsedObjects.ts`, `quickLaunchStatusBar.ts` |
| `src/translation/`      | Microsoft Base App translation lookup                                                                                                        |
| `src/external_resources/` | Download of the translation files (code taken from NAB AL Tools)                                                                           |
| `src/xlf/`              | Translations from developer comments into XLF targets                                                                                        |
| `src/files/`            | `appPackage.ts` (.app files), `folderHelper.ts` (workspace folders, package cache), `fileHelper.ts`                                          |
| `src/al_code_outline/`  | Access to the required extension AZ AL Dev Tools/AL Code Outline (object lists, object ID suggestion)                                        |
| `src/test/suite/`       | Tests, one file per feature area                                                                                                             |

### Separation of logic and UI
Text processing lives in functions that take and return strings and do not use the `vscode` API, for example `setStartupObject`, `scanPagesAndReports`, `findDatasetDifferences`, `fixFonts`, `renameFieldInRdl`, `insertTranslationsFromComments`. The functions that show dialogs and read or write files only call them. Keep this split for new code: it is what makes the features testable.

## Critical Development Patterns

### Package cache folder
Always use `getAlPackagesFolder()` from `src/files/folderHelper.ts`, never a hardcoded `.alpackages` path. Users can set other folders with `al.packageCachePath`. Check for `undefined` and mention `al.packageCachePath` in the error message.

### .app files
.app files are ZIP archives with a 40 byte header. Read them with `openAppPackage()` from `src/files/appPackage.ts`. It works in memory. Do not write temporary files into the package cache folder or the workspace.

```typescript
import { openAppPackage } from '../files/appPackage';

for (const entry of openAppPackage(appFilePath).getEntries()) {
    if (entry.entryName.endsWith('.al')) {
        const content = entry.getData().toString('utf-8');
    }
}
```

Only apps that include their source code contain .al files.

### launch.json
Use `parseLaunchJson()` and `setStartupObject()` from `src/json/launchJsonEditor.ts`. They accept comments and trailing commas and keep comments and formatting. Only `startupObjectId` and `startupObjectType` are written, because launch.json has no property for the object name.

### Report layouts
- Layout paths in AL are relative to the folder of the app.json. `RdlcFileLocator.parseALFileForRDLCLayouts()` returns the absolute paths of the RDLC layouts (property `RDLCLayout` and `rendering` layouts).
- `extractLayoutFiles()` in `reportLayoutFiles.ts` returns all layouts of a report, including Word and Excel.
- App packages store RDLC layouts as `.rdl` or `.rdlc`. Treat both extensions as the same file.
- Never change barcode fonts (`ReportFontFixer.BARCODE_FONT_PATTERNS`).
- Business Central adds a `<name>Format` field to the layout dataset for decimal columns. Dataset comparison and column rename have to take it into account.
- `resolveReportLayouts()` in `reportFiles.ts` returns all layouts of a report with their files and types (RDLC, Word, Excel). The dataset is always compared with all of them: a column is unused only if no layout uses it.
- Word (.docx) and Excel (.xlsx) layouts are ZIP archives of XML files, read in memory in `officeLayouts.ts`. A Word layout refers to a column through the `w:xpath` of its content controls, an Excel layout through the columns of its table `Data`. Word layouts are changed by the column rename, Excel layouts are never changed: column names are also part of the queries stored in the workbook.

### Object name translations
`objectTranslations.ts` builds keys of the form `<Type>-<Caption or object name>`, e.g. `Page-Customer List`. German specific rules (glossary, word endings) are only applied when the translation language is German.

### Agent tools
The tools for agents are declared in `package.json` under `contributes.languageModelTools` and implemented in `REPORT_TOOLS` in `src/report/reportTools.ts`. A test fails if the two differ or if the README does not list a tool.

- A tool is a function `<name>ForAgent(input)` that returns a plain object. It shows no dialogs and no messages. Errors are thrown with a message that tells the agent what to pass instead.
- Tools read files with `readTextFile()` and write them with `writeTextFile()` from `reportFiles.ts`: agents write to disk without the editor, so the file is the source of truth unless an editor has unsaved changes.
- Results are compact: one-based line numbers, workspace relative paths, repeated findings grouped. The `modelDescription` in package.json says what the tool returns and when to use it.
- Tools that change files define a `confirmation`. They must not write outside of the workspace folder.
- `ReportDiagnostics` shows findings in the Problems panel and analyzes a report again when its files change on disk. After changing files, a tool calls `refreshFile()` so that the panel is up to date when the tool returns.

### Logging
Use `log()` from `src/additional/console.ts`. It writes to the output channel "AL Navigator" and adds the prefix. Log results and errors, not every step. Do not use `console.log`.

### User messages
- Errors: `vscode.window.showErrorMessage()`, warnings: `showWarningMessage()`, information: `showInformationMessage()`
- Name the file or setting the user has to check.
- One summary message per command instead of one message per file.
- No emojis in messages, README or CHANGELOG. Codicons like `$(rocket)` in quick picks and the status bar are fine.

## Build, Test, Package

```powershell
npm run compile   # TypeScript build to out/ (noUnusedLocals is enabled)
npm run watch     # build in watch mode (default build task)
npm test          # clean build, then all tests in a VS Code test instance
npx vsce package  # create the .vsix
```

- Tests run with `--disable-extensions`, so AZ AL Dev Tools is not available. Tests that need object lists replace `ALCodeOutlineExtension.getObjectList` (see `workspace.test.ts`).
- `runTest.ts` opens an empty workspace folder and a fresh user data folder for every run. Both are removed afterwards.
- Helpers for editors, temp folders, .app files, the test workspace and a fake extension context are in `src/test/suite/testHelper.ts`.
- Every bug fix and every new function gets a test. Put new logic into a function without `vscode` API so that it can be tested directly.
- Flows with dialogs are tested in the `*Flow*.test.ts` files and `variableQuickFix.test.ts`. `FakeDialogs` replaces quick picks, input boxes and messages: the test prepares the answers of the user (`pick`, `type`, `press`) and checks the shown dialogs and messages. A dialog without a prepared answer fails the test.
- Flow tests write their files with `writeWorkspaceFile()` and open them with `openWorkspaceFile()`. Do not open them another way: VS Code keeps closed documents in memory, and only `openWorkspaceFile()` reloads documents that differ from their file.
- Not covered by tests: the appearance of dialogs, hover and quick fixes inside the editor, the agent tools inside the chat (the tests call the tool functions directly, because the extension is not activated without AZ AL Dev Tools), and everything that needs the AL Language extension or AZ AL Dev Tools (real diagnostics, object lists, object ID suggestion). Check these with F5 ("Run Extension") in a workspace with AL files.
- `manifest.test.ts` checks that commands and agent tools are registered, that README documents every command, tool and setting, and that CHANGELOG has an entry for the version in package.json.

## Release Process

For every change to the extension:

1. **`CHANGELOG.md`**: add an entry at the top. Heading `### **[X.Y.Z]**`, prefixes `**New Feature:**`, `**Enhancement:**`, `**Fixed:**`, `**Breaking Change:**`. Describe what changes for the user, not how the code changed. Add the GitHub issue number (e.g. `#172`) when there is one.
2. **`package.json`**: bump the version. Patch for fixes, minor for new features, major for breaking changes.
3. **`README.md`**: document new or changed features in their section, and keep the tables "Commands" and "Settings" complete.
4. Commit code, tests, CHANGELOG, version and README together.

## Conventions
- TypeScript files use camelCase (`reportFontFixer.ts`), classes use PascalCase.
- Code comments are written in English. Comment what the code cannot show on its own, not what the next line does.
- Do not keep commented-out code or unused functions.
- New runtime dependencies increase the package size for every user. Prefer the Node.js and VS Code APIs. Build tools belong in `devDependencies`.
- Preserve the line endings and indentation of files that are modified (AL, RDL, XLF, launch.json).
- Extension activates on AL files (`onLanguage:al`) and when an agent calls one of its tools. Minimum VS Code version: 1.95.0.
