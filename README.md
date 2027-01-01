# AL Navigator

**Simplify your AL development workflow in Visual Studio Code:**
create variables and parameters with a quick fix, switch the startup object of your launch.json with one click, copy, analyze and fix reports including their layouts, and look up Microsoft translations.

[![This extension is written in TypeScript](https://img.shields.io/github/languages/top/wbrakowski/al-navigator)](https://www.typescriptlang.org/)
[![Number of installs](https://img.shields.io/visual-studio-marketplace/i/wbrakowski.al-navigator)](https://marketplace.visualstudio.com/items?itemName=wbrakowski.al-navigator)
[![Share the love!](https://img.shields.io/visual-studio-marketplace/stars/wbrakowski.al-navigator)](https://marketplace.visualstudio.com/items?itemName=wbrakowski.al-navigator&ssr=false#review-details)
[![Last Visual Studio Code Marketplace update](https://img.shields.io/visual-studio-marketplace/last-updated/wbrakowski.al-navigator)](https://marketplace.visualstudio.com/items?itemName=wbrakowski.al-navigator&ssr=false#version-history)

---

## Features

| Area                    | What you get                                                                                                   |
| ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| **Variables**           | [Create local variables, global variables and parameters](#create-variables-and-parameters) with a quick fix.  |
| **Startup object**      | [Select the startup object](#select-the-startup-object) of your launch.json from the status bar.               |
| **Reports**             | [Copy reports including their layouts](#copy-reports-including-layout), [analyze and fix layouts](#analyze-and-optimize-reports), [rename columns](#rename-report-columns) in AL, RDLC and Word at once. |
| **AI agents**           | [Report tools for agents](#report-tools-for-ai-agents) in the VS Code chat: analyze a report, describe its layout, rename columns, fix fonts, copy reports. |
| **Translations**        | [Microsoft translations on hover and on demand](#microsoft-translations), [translations from comments into XLF files](#insert-translations-into-xlf-files). |

> **Upgrading from 0.9.x?** Version 1.0.0 removed the navigation shortcuts (Next DataItem, Keys, Next Action, End of local/global variables) and the collection of usage data. See the [changelog](CHANGELOG.md) for all changes.

---

### Create Variables and Parameters

Use a variable that does not exist yet, press **Ctrl + .** on the error AL0118 and choose one of the quick fixes:

- `Add local variable ... (AL Navigator)`
- `Add global variable ... (AL Navigator)`
- `Add parameter ... (AL Navigator)`

AL Navigator detects the type from the name. If it cannot, you select the type from a list.

Local variables:
![Create local variables](resources/ALNavigator1.gif)

Global variables:
![Create global variables](resources/ALNavigator2.gif)

Parameters:
![Create parameters](resources/ALNavigator3.gif)

New variables are inserted at the position that Microsoft's AL guidelines ask for: Record, Report, Codeunit, XmlPort, Page, Query, Notification, BigText, DateFormula, RecordId, RecordRef, FieldRef and FilterPageBuilder first and in this order, all other types after them. Variables of the same type are sorted by name.

#### Tips

| Tip                                                                                                                                                                                                      | Example                                                                                                             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Use the object name without special characters, following Microsoft's [naming conventions](https://learn.microsoft.com/dynamics365/business-central/dev-itpro/compliance/apptest-bestpracticesforalcode#variable-and-field-naming). | `SalesHeader` becomes `Record "Sales Header"`.                                                                      |
| Use the prefix **Temp** for temporary records.                                                                                                                                                           | `TempItem` becomes `Record Item temporary`.                                                                         |
| Use Microsoft's suggested abbreviations.                                                                                                                                                                 | `GLSetup` becomes `Record "General Ledger Setup"`, `Cust` becomes `Record Customer`.                                |
| Common names get their type without an object.                                                                                                                                                           | `PostingDate` becomes `Date`, `CustomerNo` becomes `Code[20]`, `IsHandled` becomes `Boolean`.                       |
| Type a placeholder and pick the suggested name.                                                                                                                                                          | Type `x`, select the record "Sales Line" and the name `SalesLine`: the placeholder is replaced as well.             |
| Let AL Navigator ignore your prefix or suffix.                                                                                                                                                           | With `"alNavigator.ignoreALPrefix": "EX"` the table "EX Test Table" is suggested as `TestTable`.                    |

---

### Select the Startup Object

The status bar shows the current startup object, for example `Page 9305: Sales Order List`. Click it (or run `AL Navigator: Select Startup Object ID in launch.json`) to choose a new one:

1. **Current Object**: the page or report in the active editor.
2. **Recently Used Objects**: your last 10 startup objects with the time of their last use.
3. **Popular Objects**: 30 commonly used Business Central pages (sales, purchase, inventory, finance, setup).
4. **All Objects**: all pages and reports of your workspace and of the .app files in your package cache. Names are shown with their translation where one is available, for example `Customer List / Debitoren`. Older versions of an app and your own app's package are left out.

After that you choose what to update:

- **launch.json files**: with several launch.json files in the workspace you select one or all of them. Enable `alNavigator.updateAllLaunchJsons` to always update all of them.
- **Configurations**: you select the configurations to update in one list. Enable `alNavigator.updateAllLaunchConfigurations` to always update all of them.

Comments and the formatting of your launch.json are preserved. Only `startupObjectId` and `startupObjectType` are written.

The object list is cached per workspace and refreshed when .app files or .al files change. If it ever looks outdated, run `AL Navigator: Clear Object Cache`.

---

### Copy Reports Including Layout

Run `AL Navigator: Create a new report` and choose:

- **Copy report including layout**: copies the report and all of its layouts (RDLC, Word, Excel) from an app package into your workspace. The copy gets a new object ID and name, a comment that names the original report, and layout properties that point to the copied files.
- **Create report extension including layout**: creates a report extension for the selected report with copies of its RDLC and Word layout.

How it works:

- The report list shows all reports of the .app files in your package cache, with translated names where available. Only apps that include their source code can be offered.
- If your workspace has several folders with reports or layouts, you select the target folders. For report extensions, folders named `reportextension` or `reportextensions` are preferred.
- Processing-only reports are copied without layouts.
- Existing files are never overwritten.

![Copy reports including layout](resources/createNewReport.gif)
![Create report extension including layout](resources/createNewReportExtension.gif)

---

### Analyze and Optimize Reports

Open a report, a report extension or an RDL/RDLC layout and run `AL Navigator: Analyze and Optimize Report`. Choose one analysis or all of them:

| Analysis        | Finds                                                                                                                                   | Fix                                                             |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| **Fonts**       | Fonts other than Segoe UI and text styles without a font (they fall back to Arial). Barcode fonts and variants like Segoe UI Semibold are left alone. | Sets Segoe UI.                                                  |
| **Expressions** | Irregular RDL expressions such as `Code.GetData` without parameters or `Fields!Name` without `.Value`.                                  | Corrects the expression.                                        |
| **Dataset**     | Columns of the AL dataset that no layout uses, and fields that a layout uses but AL does not define.                                    | Removes unused columns from AL, adds missing columns to AL.     |

Fonts and expressions are checked in RDLC layouts. The dataset is compared with **all layouts of the report: RDLC, Word and Excel**. A column counts as unused only if none of them uses it, and a report that only has Word or Excel layouts gets the dataset analysis right away.

The results are listed in the output panel **Report Analysis**. With **Fix Issues** you select which fixes to apply. The changed files are saved.

The findings also appear in the **Problems** panel, at the line they belong to: in the RDLC layout, and in the AL file for unused columns and for fields that a Word or Excel layout is missing (at the line that names the layout). An analyzed report stays under observation: when one of its layouts or its AL file changes, by you, by an agent or by git, the analysis runs again and fixed findings disappear. `AL Navigator: Clear Report Problems` removes all of them.

Good to know:

- From an AL file, the layouts are found through the layout properties (`RDLCLayout`, `WordLayout`, `ExcelLayout`) and the `rendering` section. With several RDLC layouts you select the one whose fonts and expressions are checked.
- From a layout file, the report that refers to this layout is found automatically. Without it, the dataset analysis is not offered.
- For report extensions the columns of the base report are taken into account. Only the columns of the extension itself are reported as unused.
- With an Excel layout no column is reported as unused: Business Central writes every column into the Data sheet of the workbook.
- Added columns use their own name as source. Replace it with the right source expression.
- Processing-only reports have no layout and cannot be analyzed.

---

### Rename Report Columns

Rename a dataset column in the AL report and in all of its RDLC and Word layouts in one step:

1. Place the cursor in the line of a `column(...)` inside a dataitem.
2. Run `AL Navigator: Rename report dataitem column` and enter the new name.

The column is renamed in AL. In RDLC layouts the field definition, its data field, all `Fields!Name` references and the automatically generated `NameFormat` field are renamed. In Word layouts the content controls that show the column are bound to the new name. Close the layout in Word before you rename.

Excel layouts are not changed: the names of the columns are also part of the queries and pivot tables of a workbook. The analysis shows what is left to change in Excel.

---

### Report Tools for AI Agents

An RDLC layout is several thousand lines of XML, Word and Excel layouts are files an agent cannot read at all, and the AL compiler does not tell you when a layout uses a column that no longer exists. AL Navigator offers its report functions as tools for the agents in the VS Code chat (for example GitHub Copilot), so that an agent does not have to read and edit layouts line by line:

| Tool                        | Reference               | What the agent gets                                                                                                                                      |
| --------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Analyze AL Report**       | `#analyzeAlReport`      | Fields that a layout (RDLC, Word, Excel) uses but the AL dataset does not define, columns that no layout uses, irregular expressions and fonts. Changes nothing. |
| **Get AL Report Layout**    | `#getAlReportLayout`    | A compact description of a layout. RDLC: tablixes and textboxes with expression and line. Word: the fields the document shows. Excel: sheets, columns of the Data sheet, pivot tables. Changes nothing. |
| **Rename AL Report Column** | `#renameAlReportColumn` | Renames a column in the AL report and in all of its RDLC and Word layouts.                                                                               |
| **Fix AL Report Fonts**     | `#fixAlReportFonts`     | Sets Segoe UI in an RDLC layout. Barcode fonts are left alone.                                                                                           |
| **Copy AL Report**          | `#copyAlReport`         | Copies a report with all layouts from an app package into the workspace, or creates a report extension for it.                                           |

The agent picks the tools on its own. You can also name one in your prompt with its reference. Some prompts to try:

- *Check the report "Customer Overview" against its layout and fix what you find.*
- *Rename the column Name to CustomerName in my sales invoice report.*
- *Where does the layout of this report show the customer address? Add the phone number below it.*
- *Copy report 1306 as "My Sales Invoice".*

Good to know:

- The tools that change files (rename, fonts, copy) ask for your confirmation first. Existing files are never overwritten by a copy.
- The description of a layout is a fraction of the file: for "Standard Sales - Invoice" of the Base Application about 25 KB instead of 494 KB. With a search text only the matching textboxes are listed.
- The findings of an analysis also appear in the **Problems** panel, see [Analyze and Optimize Reports](#analyze-and-optimize-reports).
- Word layouts are read and, when a column is renamed, changed. Excel layouts are read but never changed. Fonts and expressions are checked in RDLC layouts only.
- The tools run on your machine. Their results go to the language model of your chat, like the content of any file the agent reads.
- You can switch tools on and off in the tools list of the chat.

---

### Microsoft Translations

See how Microsoft translated a term in the Base App:

- **On hover**: enable `alNavigator.enableHoverProviders` and hover over a name or a text, for example a field name or a caption. This also works in the source of other apps (`.dal` files).
- `AL Navigator: Show Microsoft Translation (English -> Target Language)`
- `AL Navigator: Show Microsoft Translation (Target Language -> English)`
- `AL Navigator: Show translation and copy to clipboard (English -> Target Language)`

The commands start with the word at the cursor. The target language is set with `alNavigator.translationTargetLanguage`, the number of results with `alNavigator.maxNoOfShownTranslations`. The translation file of your language is downloaded once on first use.

![Show Translation On Hover](resources/ShowTranslationOnHover.gif)
![Show Target Translation](resources/ShowTargetTranslation.gif)
![Show English Translation](resources/ShowEnglishTranslation.gif)

---

### Insert Translations into XLF Files

If you write translations into the comments of your captions and labels, for example

```al
Caption = 'Customer', Comment = 'DEU="Debitor",FRA="Client"';
```

open the XLF file of a language (for example `MyApp.de-DE.xlf`) and run `AL Navigator: Insert translation from comment into xlf file`. The translation for the language of the file is written into the `target` element of every unit that is not translated yet. Existing translations are kept.

Supported comment prefixes: DEU, ENU, FRA, ESP (or ESN), ESM, ITA, NLD, NLB, DAN, SVE, NOR, FIN, CSY and ISL.

---

## Commands

| Command                                                                               | Description                                                                                      |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **AL Navigator: Select Startup Object ID in launch.json**                             | Select the startup object and write it to your launch.json files. Also available in the status bar. |
| **AL Navigator: Clear Object Cache**                                                  | Discard the cached object list of the startup object selection.                                  |
| **AL Navigator: Create a new report**                                                 | Copy a report including its layouts or create a report extension for it.                         |
| **AL Navigator: Analyze and Optimize Report**                                         | Analyze fonts, expressions and the dataset of a report and fix the issues.                       |
| **AL Navigator: Clear Report Problems**                                               | Remove the findings of the report analysis from the Problems panel.                              |
| **AL Navigator: Rename report dataitem column**                                       | Rename a dataset column in the AL report and its RDLC and Word layouts.                          |
| **AL Navigator: Show Microsoft Translation (English -> Target Language)**             | Show the Microsoft translation of an English text.                                               |
| **AL Navigator: Show Microsoft Translation (Target Language -> English)**             | Show the English text of a Microsoft translation.                                                |
| **AL Navigator: Show translation and copy to clipboard (English -> Target Language)** | Show the Microsoft translation and copy it to the clipboard.                                     |
| **AL Navigator: Insert translation from comment into xlf file**                       | Write the translations from developer comments into the targets of an XLF file.                  |

The quick fixes for variables and parameters appear in the light bulb menu (**Ctrl + .**) on the error AL0118.

---

## Settings

| Setting                                     | Default | Description                                                                                                  |
| ------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| `alNavigator.ignoreALPrefix`                | (empty) | Prefix that is removed from suggested variable names.                                                        |
| `alNavigator.ignoreALSuffix`                | (empty) | Suffix that is removed from suggested variable names.                                                        |
| `alNavigator.translationTargetLanguage`     | `de-de` | Target language of the Microsoft translations (hover and commands).                                          |
| `alNavigator.maxNoOfShownTranslations`      | `1`     | Maximum number of translations that are shown.                                                               |
| `alNavigator.enableHoverProviders`          | `false` | Show the Microsoft translation of names and texts on hover.                                                     |
| `alNavigator.updateAllLaunchJsons`          | `false` | Update all launch.json files of the workspace without asking which ones.                                     |
| `alNavigator.updateAllLaunchConfigurations` | `false` | Update all configurations of a launch.json without asking which ones.                                        |

### Custom package cache folder

AL Navigator reads .app files from the folder that the AL Language extension uses. If you set `al.packageCachePath`, the first existing path of the list is used, otherwise the `.alpackages` folder of the workspace:

```json
{
  "al.packageCachePath": [
    "./.alternativePackages",
    "C:\\SharedPackages\\BC"
  ]
}
```

---

## Requirements

Visual Studio Code 1.95 or newer, and these extensions:

| Extension                           |                                                                                                                                                                                                                            |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AL Language**                     | [![vs marketplace](https://img.shields.io/vscode-marketplace/v/ms-dynamics-smb.al.svg?label=vs%20marketplace)](https://marketplace.visualstudio.com/items?itemName=ms-dynamics-smb.al)                                     |
| **AZ AL Dev Tools/AL Code Outline** | [![vs marketplace](https://img.shields.io/vscode-marketplace/v/andrzejzwierzchowski.al-code-outline.svg?label=vs%20marketplace)](https://marketplace.visualstudio.com/items?itemName=andrzejzwierzchowski.al-code-outline) |

---

## Running the tests

Contributors need **Node.js 24.5 or later** to run the test suite. From the repository root, run `npm ci` to install the locked dependencies, then `npm test` to compile the extension and run the tests in an isolated VS Code instance. The first run downloads VS Code.

---

## Privacy

AL Navigator does not collect or send any usage data. The only network access is the one-time download of the Microsoft translation file for your target language when you use the translation features.

The [report tools for AI agents](#report-tools-for-ai-agents) run locally and open no connection themselves. What they return (for example column names and expressions of a layout) is handed to the agent that called them, and with it to the language model of your chat.

---

## Thanks to

- **David Feldhoff** for his contributions and feedback.
- **Andrzej Zwierzchowski** for providing an awesome API in the AZ AL Dev Tools/AL Code Outline extension.

---

## Resources

- [GitHub Repository](https://github.com/wbrakowski/AL-Navigator)
- [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=wbrakowski.al-navigator)
- [Blog posts about AL Navigator](https://wbrakowski.github.io/category/al-navigator/)
- [Changelog](CHANGELOG.md)

---

## Picture Attribution

[Alpaca Icon](https://vectorified.com/alpaca-icon)
