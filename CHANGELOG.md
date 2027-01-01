# Change Log

All notable changes to the "AL Navigator" extension are documented here, newest version first.

### **[1.2.1]**

- **Fixed:** Updated minimatch in the extension packaging tools to address [excessive resource use](https://github.com/advisories/GHSA-g3hv-75wg-m249) and [incorrect matching of escaped file names](https://github.com/advisories/GHSA-c859-jr93-m5j4). The extension's runtime dependencies are unchanged.
- **Fixed:** Updated the test and packaging tools to prevent excessive resource use when parsing [YAML documents](https://github.com/advisories/GHSA-2xrw-5p2q-h55j) and [version ranges](https://github.com/advisories/GHSA-rfgr-cjwv-66j6).
- **Fixed:** Running the test suite no longer requires deprecated versions of glob or the unsupported inflight package.
- **Fixed:** The test runner launches VS Code directly on Windows and disables telemetry in test sessions. The temporary npm test profile also disables chat services, remote agent discovery and automatic plugin updates. Running the tests now requires Node.js 24.5 or later.

### **[1.2.0]**

The report functions now work with Word and Excel layouts as well.

- **New Feature:** The dataset analysis compares the AL dataset with all layouts of a report: RDLC, Word and Excel. A field that a Word or Excel layout uses but AL no longer defines is reported, in the Problems panel at the line of the AL file that names the layout
- **Enhancement:** A column counts as unused only if no layout of the report uses it. Before, a column that only a Word layout used was offered for removal. With an Excel layout no column is reported as unused, because every column appears in the Data sheet of the workbook
- **New Feature:** `Analyze and Optimize Report` and the tool Analyze AL Report also work for reports that only have Word or Excel layouts
- **New Feature:** Renaming a report column (command and tool) also updates the Word layouts of the report. Excel layouts are not changed, the analysis shows what is left to change in Excel
- **New Feature:** The tool Get AL Report Layout describes Word layouts (the fields the document shows, and its repeaters) and Excel layouts (sheets, columns of the Data sheet, pivot tables)
- **Fixed:** Variants of the font such as `Segoe UI Semibold` were reported as wrong fonts, and the fix turned semibold headings into regular text

### **[1.1.0]**

The report functions are now available to the AI agents in the VS Code chat, and the findings of the report analysis appear in the Problems panel.

**Report tools for AI agents**
- **New Feature:** Analyze AL Report (`#analyzeAlReport`): the agent gets the fields that a layout uses but the AL dataset does not define, the unused columns, irregular expressions and fonts, with line numbers. The AL compiler does not report a layout that uses a column that no longer exists, this tool does
- **New Feature:** Get AL Report Layout (`#getAlReportLayout`): a compact description of an RDLC layout (dataset fields, parameters, fonts, tablixes with their groups, textboxes with expression and line) instead of several thousand lines of XML. For "Standard Sales - Invoice" of the Base Application that is about 25 KB instead of 494 KB
- **New Feature:** Rename AL Report Column (`#renameAlReportColumn`), Fix AL Report Fonts (`#fixAlReportFonts`) and Copy AL Report (`#copyAlReport`): the agent renames a column in AL and in all RDLC layouts, sets Segoe UI in a layout, or copies a report with its layouts from an app package, each in one step. These three tools ask for your confirmation before they change files

**Analyze and Optimize Report**
- **New Feature:** The findings appear in the Problems panel, at their line in the layout file and, for unused columns, in the AL file. Unused columns are only listed there when the report has no further layouts that could use them. An analyzed report stays under observation: when its layout or AL file changes, the analysis runs again and fixed findings disappear
- **New Feature:** New command `AL Navigator: Clear Report Problems` removes the findings from the Problems panel
- **Enhancement:** The output panel lists unused columns and missing fields with their line
- **Fixed:** Other spellings of the font, such as `segoe ui` in layouts of the Base Application, were reported as wrong fonts
- **Enhancement:** For a report extension, the base report is also read from the app packages of the package cache. Before, the dataset could only be compared when the base report was in the workspace or "Go to Definition" found it

**Requirements**
- AL Navigator now needs Visual Studio Code 1.95 or newer (before: 1.83), because the tools for agents use an interface that older versions do not have. Older versions of Visual Studio Code keep AL Navigator 1.0.1

### **[1.0.1]**

The dialog flows of all commands are now covered by automated tests. The tests found three errors:

- **Fixed:** Create variable or parameter: when another name was selected for the variable, the name in the code was only replaced correctly if the cursor was at the end of the name. With the cursor after the `F` of `Foo.Find()`, the result was `SalesHeaderoo.Find()`
- **Fixed:** Analyze report: the output panel with the results took the focus. A second analysis or a column rename started right afterwards did not find the report in the editor and showed an error instead. The focus now stays in the editor
- **Fixed:** Select startup object: with several launch.json files in the workspace, the files are now listed in a fixed order (by path) and the status bar always reads the first of them. Before, the order depended on the file search

**Internal**
- 285 automated tests (before: 211). The new tests run the commands in a workspace of their own and answer the quick picks, input boxes and messages like a user would

### **[1.0.0]**

A cleanup release: features that are no longer needed are gone, everything that stays was reviewed, corrected and covered by automated tests.

**Removed**
- **Breaking Change:** Removed the navigation commands and their keyboard shortcuts: Next DataItem (starting from top/bottom), Keys, Next Action, End of local variables, End of global variables. The outline and "Go to Symbol in Editor" (Ctrl+Shift+O) cover this
- **Breaking Change:** Removed the collection of anonymous usage data. AL Navigator no longer sends any usage data. The setting `alNavigator.enableTelemetry` no longer exists and can be deleted from your settings
- **Enhancement:** The extension package shrank from about 30 MB to about 0.2 MB: nine runtime dependencies were removed, and the README images are no longer part of the package

**Select startup object**
- **Fixed:** Six entries of "Popular Objects" opened a different page than their name said (for example "Sales Credit Memo List" opened the sales return orders, "User Setup" opened "Copy Profile"). All 30 entries were checked against the Base Application
- **Fixed:** When you deselected all configurations of a launch.json in the configuration list, that file was updated anyway
- **Fixed:** Text like `page 5 of` inside comments or code could be listed as an object, and the caption of a field could be taken for the caption of the page
- **Fixed:** German word endings and abbreviations were used to build translations for other languages as well
- **Fixed:** Translations of objects with a hyphen in their name (e.g. "Standard Sales - Order Conf.") were not found by the object name
- **Fixed:** "Current Object" uses the content of the editor, including unsaved changes
- **Enhancement:** .app files are read in memory. No temporary .zip files are written into the package cache folder anymore
- **Enhancement:** The translation language is detected once per session instead of on every selection, and each workspace .al file is read only once

**Create a new report**
- **Fixed:** The report is taken from the file in which it was found. Before, the file name was guessed from the report name, so reports in files with a different naming were not found
- **Fixed:** For reports without a rendering section, the layout files are taken from the RDLCLayout, WordLayout and ExcelLayout properties instead of guessed file names
- **Fixed:** Report extensions referred to the layout in the folder of the AL file with backslashes, also when the layout was copied to another folder
- **Fixed:** RDLC layouts of the rendering section were referenced as `.rdl` although the copied file is named `.rdlc`
- **Enhancement:** Report extensions are created as `<Name>.ReportExt.al` (was `<Name>.report.al`) and only the two layouts they refer to (RDLC and Word) are copied
- **Enhancement:** One summary message instead of one message per file. No temporary folders are created in the workspace anymore

**Analyze and Optimize Report**
- **Fixed:** Column names that contain the word "Format" (e.g. `FormattedDate`) were compared with a shortened name and reported as unused or missing
- **Fixed:** For report extensions, columns of the base report that the layout does not use were reported as unused, although they cannot be removed in the extension
- **Fixed:** "Fix Issues" asked a second time for fonts and expressions and reported success regardless of the answer. The fixes are now applied directly and the files are saved
- **Fixed:** The correction for an empty expression inserted a quotation mark instead of an empty text
- **Fixed:** Layout paths are resolved relative to the folder of the app.json, so the layouts are also found when the app is in a subfolder of the workspace
- **Enhancement:** Text styles without a font are part of the font analysis
- **Enhancement:** Started from a layout file, the report that refers to this layout is used instead of any AL file that contains the file name

**Rename report dataitem column**
- **Fixed:** Renaming a column also changed other fields that start with the same name (renaming `No` changed `Fields!NoSeries`) and other elements with that name, such as text boxes
- **Enhancement:** The column of the cursor line is renamed, wherever the cursor is in that line. Before, the word at the cursor was renamed, which could be the source expression

**Translations**
- **Fixed:** Hover translations only appeared where "Go to Definition" found a target. They now work on the text alone and also appear on captions and labels and in the source of other apps (`.dal` files). Comments get no hover
- **Fixed:** Hover translations parsed the complete translation file on every hover. The file is now read once per session
- **Fixed:** The downloaded translation file was stored inside the extension and lost with every update. It is now kept in the storage folder of the extension
- **Fixed:** "Target Language -> English" returned one translation more than `alNavigator.maxNoOfShownTranslations` allows
- **Fixed:** "Show translation and copy to clipboard" wrote to the clipboard even when no translation was found
- **Enhancement:** `alNavigator.enableHoverProviders` takes effect immediately, without a reload
- **Enhancement:** "Insert translation from comment into xlf file" supports all languages of the comment translations (was 10). Empty targets written as `<target/>` or with attributes are filled (before, a second target was added or the unit was skipped)

**Variables and parameters**
- **Fixed:** Objects created or renamed in the workspace during a session were not recognized until VS Code was reloaded
- **Fixed:** Object names that are not plain identifiers were only quoted when they contained a space, `+`, `/` or `-`. Names with other characters, such as a dot or an ampersand, are quoted as well
- **Fixed:** With both `alNavigator.ignoreALPrefix` and `alNavigator.ignoreALSuffix` set, only the prefix was removed
- **Fixed:** Selecting the type TestPage or ControlAddIn manually failed with an error
- **Fixed:** A variable named like an enum, query, XmlPort or interface showed an empty type list and was not created. These types are detected now
- **Enhancement:** Abbreviated names (e.g. `Cust`) are recognized for objects of the workspace as well

**Internal**
- 211 automated tests for variables, startup object, report copy, report analysis, column rename, translations and the extension manifest (before: 2)
- Removed dependencies: `@vscode/extension-telemetry`, `axios`, `entities`, `fs-extra`, `html`, `open`, `xml2js`, `-`, and `typescript` as runtime dependency. Removed `tslint`

### **[0.9.10]**
- **Fixed:** Updated transitive dependencies (`axios`, `undici`, `qs`, `markdown-it`, `fast-uri`, `brace-expansion`, `@azure/msal-node` and others) to resolve all open Dependabot alerts; `npm audit` now reports 0 vulnerabilities

### **[0.9.9]**
- **Fixed:** Updated transitive `follow-redirects` dependency to 1.16.2 to resolve Dependabot-reported high severity vulnerabilities (array-form headers bypass cross-origin credential stripping, `sensitiveHeaders` regex escaping can expose credential headers) - Dependabot alerts #148, #149

### **[0.9.8]**
- **Fixed:** Updated transitive `js-yaml` dependency to 4.3.2/3.15.2 to resolve Dependabot-reported DoS vulnerability ("maxTotalMergeKeys does not limit CPU use for empty merge sources", GHSA-2883-xcg3-v3hh / GHSA-r3ph-w7gj-g6xm)

### **[0.9.7]**
- **Fixed:** Removed usage of deprecated `util.isNullOrUndefined` (removed in Node.js 22+) which caused "Create a new report" to fail with `(0, util_1.isNullOrUndefined) is not a function` on VS Code 1.123.0+ #194

### **[0.9.6]**
- **Fixed:** Updated axios dependency from ^1.13.5 to ^1.15.0 to resolve critical SSRF vulnerability (GHSA-3p68-rc4w-qgx5) and header injection vulnerability (GHSA-fvcv-3m26-pcqx) #192
- **Fixed:** Applied npm audit fixes for brace-expansion, diff, minimatch, and picomatch vulnerabilities #192

### **[0.9.5]**
- **Fixed:** Corrected casing of `InStream` data type (was `Instream`) in `ALDataTypes` enum and variable type list - ensures correct AL syntax is generated when creating `InStream` variables #187
- **Fixed:** Typo in `alVariableOrdering.ts` comment (`N  otification` → `Notification`)

### **[0.9.4]**
- **Performance:** Massive performance improvement for startup object selection - translation cache is now loaded once at startup and reused for both current object detection and object list display, eliminating redundant XLF file parsing that caused 3-5 second delays
- **Fixed:** Cache not being utilized during current object detection - the extension now properly checks cache validity before extracting translations, reducing load time from ~5 seconds to <1 second when cache is valid
- **Enhancement:** Improved cache loading strategy - cache is now loaded early in the command flow, allowing both current object translation lookup and full object list to benefit from cached translations

### **[0.9.1] - [0.9.3]**
- Collection of anonymous usage data (removed again in 1.0.0)

### **[0.9.0]**
- **New Feature:** Report translation support in "Create a new report" dialog - when browsing reports to copy, the extension now displays translated report names (e.g., "Standard Sales - Order Conf. / Verkauf - Auftragsbestätigung") using the same translation system as the startup object selection
- **Enhancement:** Caption-based report translation - reports are translated using their Caption property as the primary lookup key, ensuring accurate translations match the actual report captions in XLF files
- **Enhancement:** Multi-source translation loading for reports - translations are loaded from .app packages, workspace XLF files, and AL file comment translations, with proper priority handling
- **Fixed:** Extended AL file parsing for files with copyright headers - the extension now searches up to 50 lines (instead of 10) to find object declarations, correctly handling files with lengthy copyright headers, namespace declarations, and multiple using statements
- **Enhancement:** "Current Object" in startup object selection now shows object name and translation - when selecting a startup object, the "Current Object" option now displays the full object name with translation (e.g., "Report 50100: Standard Sales - Order Conf. Copy / Verkauf - Auftragsbestätigung") matching the format of other objects in the list
- **Enhancement:** Improved object detection in startup selection - the extension now extracts and displays the Caption property from the currently open page or report, providing more accurate translation lookups
- **Enhancement:** Comment-aware object parsing - the parser now recognizes files starting with comment blocks (// or /*) in addition to namespace declarations, ensuring reliable object detection across different file formats

### **[0.8.9]**
- **Fixed:** Support for unquoted object names - the extension now correctly detects and processes objects with unquoted names (e.g., `report 50101 MyReport` in addition to `report 50101 "MyReport"`), ensuring all AL objects are properly recognized regardless of naming style

### **[0.8.8]**
- **Enhancement:** Caption-based translation lookup - the extension now extracts the Caption property from page and report objects and uses it as the primary key for finding translations in XLF files, resulting in more accurate translations
- **Enhancement:** Smart Caption detection with Locked property handling - Captions marked with `Locked = true` (technical/API names) are automatically ignored and fallback to using the object name for translation lookup
- **Enhancement:** Improved translation accuracy - by using the Caption property which often matches the actual translation keys in XLF files, the extension now finds more direct translations without relying on fallback strategies
- **Enhancement:** Multi-level translation fallback - when a Caption exists, the extension first tries to find a translation for the Caption, then falls back to the object name, and finally applies intelligent fallback strategies if needed
- **Performance:** Efficient Caption extraction - uses regex pattern matching to extract Captions from the next ~2000 characters after object declaration, avoiding full file parsing
- **Enhancement:** Caption extraction from all sources - Captions are extracted from workspace .al files, .app packages, and during incremental cache updates for consistent behavior

### **[0.8.7]**
- **New Feature:** Object list now displays translations from XLF files - when selecting startup objects, the extension shows both English and translated object names (e.g., "Customer List / Debitorenliste") automatically detected from your .app packages
- **Enhancement:** Automatic translation extraction from .app packages - the extension now parses XLF translation files from all .app files in your .alpackages folder to provide accurate object name translations
- **Enhancement:** Multi-language support for object selection - works with all available languages in your .app dependencies, no configuration needed
- **Enhancement:** Automatic language detection - the extension automatically detects and loads ALL available translations from XLF files without requiring manual language configuration
- **Enhancement:** Simplified user experience - removed language switcher button from object selection. The extension now shows all available translations automatically from your dependencies
- **Enhancement:** Improved cache stability - cache key no longer depends on language configuration, making it more stable across different workspace setups
- **Enhancement:** Significantly improved translation coverage with 10 new intelligent fallback strategies - the extension now automatically translates many more object names that previously appeared only in English
- **New Feature:** Name patterns for objects without a direct translation: the suffixes Entity, Part, FactBox, Preview and Card and the prefix "APIV2 -" are ignored, and the German words for Lines, Setup, Activities and Wizard are appended to the translation of the base name
- **New Feature:** German glossary for common Business Central abbreviations (G/L, IC, Job, Purch., Whse., VAT and more), used when no translation is found
- **Impact:** Translation coverage improved from ~73% to ~76% (111 of previously untranslated 1250 objects now covered). The system is future-proof and will automatically improve as Microsoft adds more base translations in future releases.

### **[0.8.6]**
- **Fixed:** Custom .alpackages folder path support - the startup object selection now properly respects the `al.packageCachePath` setting in settings.json, allowing you to use .app files from custom locations (e.g., shared network folders or alternative local paths)
- **Enhancement:** Comprehensive logging for .alpackages folder detection - added detailed debug messages to the AL Navigator output channel showing which paths are checked and why a path is used or skipped
- **Enhancement:** Better error messages when .alpackages folder is not found - the extension now provides helpful hints about checking your `al.packageCachePath` configuration
- **Enhancement:** Improved error handling when accessing .alpackages folders - errors are now caught and logged with detailed information including the attempted path

### **[0.8.5]**
- **New Feature:** Multi-launch.json file selection - when multiple launch.json files exist in your workspace, you can now select which files to update
- **New Feature:** Added setting `alNavigator.updateAllLaunchJsons` (default: false) - when enabled, automatically updates all launch.json files in the workspace without prompting for selection
- **New Feature:** Multi-configuration selection - when multiple launch configurations exist in launch.json, you can now select which specific configurations to update with the startup object
- **New Feature:** Added setting `alNavigator.updateAllLaunchConfigurations` (default: false) - when enabled, all configurations in a launch.json are updated without prompting; when disabled, you can select which configurations to update
- **Enhancement:** Improved workflow - reordered selection process: first select object, then choose launch.json files, then select configurations (if needed)
- **Enhancement:** Unified configuration selection dialog - all configurations from all selected launch.json files are now shown in a single multi-select dialog with clear file path indicators
- **Enhancement:** Smart .app file filtering - the extension now excludes previous versions of your own app from the object list when browsing "All Objects"
- **Enhancement:** Duplicate app version handling - when multiple versions of the same dependency app exist in .alpackages, only the latest version is shown in the object list
- **Enhancement:** Improved object list readability - significantly cleaner object selection with fewer duplicates when working with multi-app workspaces
- **Enhancement:** Comprehensive logging to AL Navigator output channel - detailed debug information for troubleshooting launch.json updates
- **Fixed:** Overlapping edit error - resolved the issue that occurred when updating launch.json files with multiple configurations by applying edits sequentially instead of batching them
- **Fixed:** Launch.json configuration selection now properly handles files with multiple AL configurations (e.g., for different containers)
- **Fixed:** Better error handling with detailed error messages and stack traces in the AL Navigator console

### **[0.8.4]**
- **Fixed:** Launch.json parser now supports JSON files with comments - the extension can now properly read and modify launch.json files that contain single-line (//) or multi-line (/* */) comments
- **Enhancement:** Improved compatibility with Visual Studio Code's default launch.json format which often includes commented-out configurations
- **Enhancement:** Launch.json files are now modified in-place, preserving original formatting and comments when updating startupObjectId values

### **[0.8.3]**
- **Enhancement:** Variable creation now respects AL's official type ordering - variables are automatically inserted in the correct position according to AL Language specification: Record, Report, Codeunit, XmlPort, Page, Query, Notification, BigText, DateFormula, RecordId, RecordRef, FieldRef, FilterPageBuilder (complex types), followed by simple types
- **Enhancement:** Variables of the same type are now sorted alphabetically by name for better readability
- **Enhancement:** Improved code organization for variable insertion - new variables are no longer always added at the end of var sections, but instead placed at the appropriate position based on their type
- **Enhancement:** Better code readability - properly sorted variable declarations make AL code more maintainable and compliant with Microsoft's AL coding standards
- **Fixed:** Automatic variable type detection now works correctly again - fixes regression where simple object names (e.g., "Item", "Customer") were not automatically recognized as their corresponding AL types

### **[0.8.2]**
- **Enhancement:** Report Analyzer now supports report extensions in addition to regular reports
- **Enhancement:** Processing-only report detection - automatically detects when a report or its base report (for extensions) is processing-only
- **Enhancement:** Informative message shown when attempting to analyze processing-only reports or their extensions, explaining that layout analysis is not available
- **Fixed:** Report extensions are now properly recognized by the analyzer

### **[0.8.1]**
- **Fixed:** Launch.json updater now only modifies `startupObjectId` and `startupObjectType` properties (removed invalid `startupObjectName` property)
- **Enhancement:** Object names are now stored in extension global state instead of launch.json for better compatibility
- **Enhancement:** Status bar still displays the object name by retrieving it from extension storage
- **Enhancement:** Cleaner launch.json files that adhere to Business Central's official configuration schema

### **[0.8.0]**
- **New Feature:** Report extension folder support - when creating report extensions, the extension now intelligently detects and offers reportextension/reportextensions folders
- **Enhancement:** Improved folder selection for report extensions - prioritizes folders named "reportextension" or "reportextensions" when available
- **Enhancement:** Better support for processing-only reports - reports without layout files (like "Copy Sales Document" report 292) can now be copied successfully
- **Fixed:** Processing-only reports no longer show false "No .AL file found" error message when creating report extensions
- **Enhancement:** Report extension detection - folders with .reportext.al files are now included in folder selection
- **Enhancement:** More accurate error messaging - clearly indicates when neither AL file nor layout files are found

### **[0.7.9]**
- **New Feature:** Analyze and Optimize Report - Unified analyzer that combines font checking, expression validation, and dataset variable analysis
- **New Feature:** Quick Launch Status Bar - Status bar button for quick access to startup object switching
- **New Feature:** Recently Used Objects - Track and quickly select from your 10 most recently used startup objects
- **Enhancement:** Single command "Analyze and Optimize Report" works from both AL report files and RDL/RDLC layout files
- **Enhancement:** Smart file detection - automatically finds corresponding AL or RDL files depending on where the command is run
- **Enhancement:** Multi-analysis selection - choose to analyze fonts, expressions, dataset, or all at once
- **Enhancement:** Detailed analysis results shown in dedicated output panel with categorized issues
- **Enhancement:** Auto-fix capabilities with multi-select option - fix fonts, expressions, and/or unused variables in one go
- **Enhancement:** Dataset analysis now shows both unused fields (defined but not used) and missing fields (referenced but not defined)
- **Enhancement:** Launch.json Updater - Added "Current Object" option to directly use the currently open Page or Report as startup object
- **Enhancement:** Quick selection menu now shows up to 4 options: Current Object (if applicable), Recently Used, Popular Objects, and All Objects
- **Enhancement:** Improved user experience for setting startup object with context-aware menu
- **Enhancement:** Report Creator - Automatically opens the created AL file after copying a report or creating a report extension
- **Enhancement:** Better workflow - immediately start editing the new report without manual navigation
- **Enhancement:** Status bar shows current startup object with type, ID, and name (e.g., "Page 9305: Sales Order List")
- **Enhancement:** Object name is now cached in launch.json for better performance
- **Enhancement:** Recently used objects display time ago (e.g., "5m ago", "2h ago", "3d ago")
- **Enhancement:** Hover translation feature now supports both single quotes (') and double quotes (") for accurate text selection
- **Enhancement:** Improved RDL/RDLC file locator with multi-strategy path resolution for better reliability
- **Enhancement:** Updated Base App Translation SAS token and switched to graceful-fs for better file handling
- **Breaking Change:** Removed individual commands: "Replace report font families with Segoe UI", "Replace irregular RDL expressions", and "Remove unused variables from report dataset" - all functionality now available through the unified "Analyze and Optimize Report" command
- **Breaking Change:** Removed duplicate "Quick Launch Switcher" command - functionality consolidated into "Select Startup Object ID"

### **[0.7.8]**
- **Enhancement:** Optimized report creation workflow - automatically detects which app package contains the report without requiring user selection
- **Enhancement:** Faster report copying with improved user experience and clearer feedback messages
- **New Feature:** Full support for multiple report layouts - automatically copies ALL layout files from rendering section (RDLC, Word, Excel, etc.)
- **Enhancement:** Intelligent layout file naming - preserves meaningful suffixes like "Themable", "Email", "Blue" when copying multiple layouts
- **Enhancement:** Smart folder selection - separate prompts for AL files and layout files when multiple folders are detected
- **Enhancement:** Complete layout reference updates - all RDLCLayout, WordLayout, and LayoutFile properties are updated with correct paths
- **Enhancement:** Backward compatibility maintained - legacy reports without rendering section continue to work as before

### **[0.7.7]**
- **New Feature:** Quick Access to Popular Business Central Objects - Choose from 35 commonly used pages when setting startup object
- **Enhancement:** Quick selection menu with "Popular Objects" and "All Objects" options
- **Enhancement:** Popular objects include Sales (Quotes, Orders, Invoices, Credit Memos), Purchase (Quotes, Orders, Invoices, Credit Memos), Inventory, Finance, and Administration pages

### **[0.7.6]**
- **Enhancement:** Improved launch.json detection - now finds launch.json files in nested folder structures (e.g., AL-Go/Betzold App/.vscode/launch.json)
- **New Feature:** Option to update all launch.json files at once when multiple are found in workspace
- **Enhancement:** User can now select which launch.json file(s) to update when multiple exist
- **Enhancement:** Better feedback messages showing how many files and configurations were updated

### **[0.7.5]**
- **New Feature:** Replace irregular RDL expressions (fixes common errors like `Code.GetData` without parameters, incomplete function calls, missing field names)

### **[0.7.4]**
- **New Feature:** Replace report font families with Segoe UI (automatically fixes non-Segoe UI fonts in RDL/RDLC files while preserving barcode fonts)
- **Enhancement:** Also adds Segoe UI to textboxes without explicit FontFamily definition (which default to Arial)

### **[0.7.3]**
- **Fixed:** Temp recognition not working correctly, fixes issue 156
- **Enhancement:** Prefilter `startupObjectId` with current object, implements enhancement from issue 152
- **Enhancement:** Sets startupObjectId in all launch.json configurations, not just the first one

### **[0.7.2]**
- **Fixed:** Issue with xlf updater

### **[0.7.1]**
- **New Feature:** Support for custom .alpackages folder paths

### **[0.7.0]**
- **Enhancement:** Optimized translation on hover functionality by better recognizing words that belong together
- **Enhancement:** Optimized finding of rdl(c) layout files in reports in the rendering section

### **[0.6.9]**
- **Enhancement:** Improved XLF updating for comments that contain description AND translation

### **[0.6.8]**
- **Fixed:** Minor fixes for xlf updater
- **Enhancement:** Improved finding of rdlc files for variable renaming/removing
- **Enhancement:** Do not update rdl(c) files when removing variables, just remove the variable and let user rebuild

### **[0.6.7]**
- **Fixed:** Minor fixes for xlf updater

### **[0.6.6]**
- **Fixed:** Minor fixes

### **[0.6.5]**
- **New Feature:** AL Navigator: Rename report dataitem column

### **[0.6.4]**
- **New Feature:** Insert translation from comment into xlf
- **Fixed:** Issue where the .zip file still existed after changing the launch.json
- **Enhancement:** Minor improvements for launch.json updating

### **[0.6.3]**
- **New Feature:** Select `startupObjectId` in `launch.json` using a dropdown list.

### **[0.6.2]**
- **Enhancement:** Automatically create arrays with correct casing
- **Enhancement:** Improved importing of report layouts, supporting namespaces in report files
- **New Feature:** Remove unused variables from reports

### **[0.6.1]**
- **Fixed:** Issue where translations for texts containing single apostrophes were not displayed correctly

### **[0.6.0]**
- **Fixed:** Minor fixes related to copying reports

### **[0.5.9]**
- **New Feature:** Support for copying reports specifically for TSO apps (KatarGo)

### **[0.5.8]**
- **Fixed:** Minor bug when creating a report

### **[0.5.7]**
- **Fixed:** Issues with report creation and variable creation

### **[0.5.6]**
- **Fixed:** Bug in the report creation process

### **[0.5.5]**
- **Fixed:** Issue with variable creation (#112) - Special thanks to dannoe

### **[0.5.4]**
- **New Feature:** Translate and copy text to clipboard

### **[0.5.3]**
- **Enhancement:** Extended the copy report functionality with automatic ID assignment to new reports
- **Enhancement:** Dialog for selecting report names

### **[0.5.2]**
- **New Feature:** Ability to copy reports

### **[0.5.1]**
- **Enhancement:** Improved translation functionalities with faster and more reliable performance
- **Enhancement:** Reactivated hover translations for fields
- **Breaking Change:** Removed the "Open Microsoft Translation" functionality

### **[0.5.0]**
- **Fixed:** Improved the detection of correct variable insertion positions
- **Fixed:** Better handling of objects with identical names (e.g., tables vs. pages)

### **[0.4.9]**
- **Fixed:** Display issues for special characters in Microsoft translations

### **[0.4.8]**
- **Enhancement:** Compatibility with AL Language Extension version 8.2.545335

### **[0.4.7]**
- **Enhancement:** Improved indentation for created variable sections (#76)

### **[0.4.6]**
- **Enhancement:** Temporarily disabled hover functionality

### **[0.4.5]**
- **Enhancement:** Renamed `disableHoverProviders` to `enableHoverProviders`

### **[0.4.4]**
- **Enhancement:** Disabled hover providers by default

### **[0.4.3]**
- **New Feature:** Microsoft translations on hover for field names
- **New Feature:** Configuration setting `disableHoverProviders`

### **[0.4.2]**
- **New Feature:** Search functionality for translations across all products if no Dynamics NAV translation is found
- **New Feature:** Configuration setting `maxNoOfShownTranslations`

### **[0.4.1]**
- **Fixed:** Loading of enum lists
- **Fixed:** Issues where the local variable section could not be found for creating new variables
- **Enhancement:** Improved performance by loading the object list only on the first variable/parameter creation

### **[0.4.0]**
- **Fixed:** Indentation issues when creating variables using CodeAction

### **[0.3.9]**
- **New Feature:** Open Microsoft translations for target language → English
- **New Feature:** Show Microsoft translations for target language → English

### **[0.3.8]**
- **Fixed:** Minor bug fixes

### **[0.3.7]**
- **Enhancement:** Improved "Add local variable" and "Add parameter" functionalities
- **New Feature:** Show Microsoft translation

### **[0.3.6]**
- **New Feature:** Open Microsoft translation.

### **[0.3.5]**
- **Enhancement:** Prevented "Add local variable" or "Add parameter" from appearing in Request Pages
- **Enhancement:** Improved tracking of file name and object name changes

### **[0.3.4]**
- **Fixed:** Minor bug fixes

### **[0.3.3]**
- **Enhancement:** Loaded workspace objects on startup instead of during first variable creation
- **Enhancement:** Support for complex variables using recursive functions (e.g., `List of [Dictionary of [Code[50], Decimal]]`)
- **Fixed:** `ignoreALSuffix` bug
- **New Feature:** Add parameters
- **Enhancement:** Removed irrelevant shortcuts

### **[0.3.2]**
- **Enhancement:** Recognized newly downloaded `.alpackages`

### **[0.3.1]**
- **New Feature:** Configuration settings `ignoreALPrefix` and `ignoreALSuffix`
- **Enhancement:** Improved detection and removal of prefixes/suffixes from variable names
- **Fixed:** Duplicate entries in the object selection list

### **[0.3.0]**
- **Enhancement:** Recognized TestPages alongside Pages in object lists
- **Enhancement:** Users can now replace placeholder variables with suggested variable names
- **New Feature:** Jump through data items starting from the bottom

### **[0.2.9]**
- **Fixed:** Query recognition issues
- **Fixed:** Correctly created arrays
- **Enhancement:** Prevented variable creation if the variable type selection is canceled
- **Enhancement:** Improved detection of variables with specific naming patterns (e.g., Dates, Dialogs, Booleans)

### **[0.2.8]**
- **Fixed:** Naming issues for temporary variables
- **Enhancement:** Improved handling of global/local variables followed by parentheses
- **Enhancement:** Improved support for dictionary types, including lengths for `Code` and `Text`

### **[0.2.7]**
- **Enhancement:** Enhanced detection of temporary records
- **Enhancement:** Better recognition of short variable names like `PurchLine`
- **Enhancement:** Improved navigation to global variable sections
- **Enhancement:** Ability to select objects from a list when automatic detection fails

### **[0.2.6]**
- **Enhancement:** Automatically jumped to newly created variables without object types
- **Enhancement:** Users can select variable types when automatic detection fails

### **[0.2.5]**
- **New Feature:** Support for creating global variables
- **Fixed:** Issues with variable creation in newly created `.al` files

### **[0.2.4]**
- **Enhancement:** Significant improvements to variable creation
- **Enhancement:** Enhanced detection of variables that can or should be created

### **[0.2.2]**
- **Enhancement:** Improved DataItem navigation to avoid jumping into `OnPreDataItems`
- **New Feature:** Jump to `OnDeleteTrigger` (Ctrl + Alt + D + D)
- **New Feature:** Jump to `OnModifyTrigger` (Ctrl + Alt + M + M)
- **New Feature:** Jump to `OnInsertTrigger` (Ctrl + Alt + I + I)

### **[0.1.6]**
- **Enhancement:** Added new extension image
- **Breaking Change:** Removed "Add Procedure Stub" feature (replaced by a better implementation)
- **New Feature:** Jump to the last line of global variables (Ctrl + Alt + G)
- **New Feature:** Jump through actions (Ctrl + Alt + A)

### **[0.1.5]**
- **Enhancement:** Code refactoring

### **[0.1.4]**
- **Enhancement:** Enhanced parameter type detection
- **Enhancement:** Improved automatic variable declaration - recognized standard objects and objects from workspace files

### **[0.1.3]**
- **Fixed:** Issues with procedure stub creation

### **[0.1.2]**
- **New Feature:** Support for creating procedure stubs with return values
- **New Feature:** Functionality for adding procedure stubs in workspace files not currently open

### **[0.1.1]**
- **New Feature:** Procedure stub creation in the current file

### **[0.0.2] - [0.1.0]**
- **Fixed:** Bug fixes

### **[0.0.1]**
- Initial release.
