import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { runTests } from '@vscode/test-electron';

async function main() {
	// The tests of the dialog flows need an open workspace folder. Workspace and user data are created
	// for every run, so that no settings or files of an earlier run influence the tests.
	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'al-navigator-test-run-'));
	const workspaceFolder = path.join(tempDir, 'workspace');
	fs.mkdirSync(workspaceFolder);
	let failed = false;

	try {
		// The suite tests agent tools directly and needs no signed-in chat services or plugin updates.
		const userDataDir = path.join(tempDir, 'user-data');
		const settingsDir = path.join(userDataDir, 'User');
		fs.mkdirSync(settingsDir, { recursive: true });
		fs.writeFileSync(path.join(settingsDir, 'settings.json'), JSON.stringify({
			'chat.disableAIFeatures': true,
			// Prevent cloud session discovery from requesting a GitHub session during startup.
			'chat.remoteAgentHostsEnabled': false,
			'extensions.autoUpdate': 'off'
		}));

		// The folder containing the Extension Manifest package.json
		// Passed to `--extensionDevelopmentPath`
		const extensionDevelopmentPath = path.resolve(__dirname, '../../');

		// The path to test runner
		// Passed to --extensionTestsPath
		const extensionTestsPath = path.resolve(__dirname, './suite/index');

		// Download VS Code, unzip it and run the integration test.
		// Other extensions are disabled, the tests only need the modules of this extension.
		await runTests({
			extensionDevelopmentPath,
			extensionTestsPath,
			extensionTestsEnv: { AL_NAVIGATOR_TEST_PROFILE: 'isolated' },
			launchArgs: [
				workspaceFolder,
				'--disable-extensions',
				// Keep VS Code's background telemetry requests out of the isolated test host.
				'--disable-telemetry',
				'--disable-workspace-trust',
				`--user-data-dir=${userDataDir}`
			]
		});
	} catch (err) {
		console.error('Failed to run tests');
		failed = true;
	}

	try {
		fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
	} catch (error) {
		console.warn(`Could not remove ${tempDir}`);
	}
	if (failed) {
		process.exit(1);
	}
}

main();
