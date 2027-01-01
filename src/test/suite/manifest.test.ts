import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { satisfies } from 'semver';

// From out/test/suite to the root folder of the extension
const extensionRoot = path.resolve(__dirname, '..', '..', '..');
const manifest = JSON.parse(fs.readFileSync(path.join(extensionRoot, 'package.json'), 'utf8'));
const readme = fs.readFileSync(path.join(extensionRoot, 'README.md'), 'utf8');

const REMOVED_COMMANDS = [
    'extension.DataItem', 'extension.DataItemBottom', 'extension.Keys', 'extension.Actions',
    'extension.LastLocalVarLine', 'extension.LastGlobalVarLine'
];

suite('Extension manifest', () => {
    const contributedCommands: { command: string; title: string }[] = manifest.contributes.commands;
    const contributedTools: any[] = manifest.contributes.languageModelTools;
    const settings: string[] = Object.keys(manifest.contributes.configuration[0].properties);

    test('every contributed command is registered in extension.ts and the other way round', () => {
        const extensionSource = fs.readFileSync(path.join(extensionRoot, 'out', 'extension.js'), 'utf8');
        const registeredCommands = extensionSource.match(/'extension\.[A-Za-z]+'/g).map(command => command.replace(/'/g, '')).sort();
        assert.deepStrictEqual(registeredCommands, contributedCommands.map(c => c.command).sort());
    });

    test('command titles start with the name of the extension', () => {
        for (const command of contributedCommands) {
            assert.ok(command.title.startsWith('AL Navigator: '), command.title);
        }
    });

    test('every contributed agent tool is implemented in reportTools.ts and the other way round', () => {
        const toolsSource = fs.readFileSync(path.join(extensionRoot, 'out', 'report', 'reportTools.js'), 'utf8');
        const implementedTools = Array.from(new Set(toolsSource.match(/'alnavigator_[a-z_]+'/g))).map(tool => tool.replace(/'/g, '')).sort();
        assert.deepStrictEqual(implementedTools, contributedTools.map(tool => tool.name).sort());
    });

    test('agent tools describe themselves for the model and the user, and the README lists them', () => {
        for (const tool of contributedTools) {
            assert.ok(tool.modelDescription.length > 100, `${tool.name} needs a description that tells the model when to use it`);
            assert.ok(tool.userDescription && tool.displayName, tool.name);
            assert.strictEqual(tool.inputSchema.type, 'object', tool.name);
            for (const required of tool.inputSchema.required) {
                assert.ok(tool.inputSchema.properties[required].description, `${tool.name}: ${required}`);
            }
            assert.ok(readme.includes(`\`#${tool.toolReferenceName}\``), `README does not mention the tool #${tool.toolReferenceName}`);
        }
    });

    test('the removed navigation commands and their keyboard shortcuts are gone', () => {
        const commands = contributedCommands.map(c => c.command);
        for (const removedCommand of REMOVED_COMMANDS) {
            assert.ok(!commands.includes(removedCommand), removedCommand);
        }
        assert.strictEqual(manifest.contributes.keybindings, undefined);
    });

    test('nothing of the telemetry is left', () => {
        assert.ok(!settings.some(setting => /telemetry/i.test(setting)));
        assert.ok(!Object.keys(manifest.dependencies).some(dependency => /telemetry|applicationinsights/i.test(dependency)));
        assert.ok(!/telemetr/i.test(readme), 'README still mentions telemetry');
        assert.ok(!fs.existsSync(path.join(extensionRoot, 'out', 'telemetry')));
    });

    test('only packages that the extension needs at runtime are dependencies', () => {
        assert.deepStrictEqual(Object.keys(manifest.dependencies).sort(), ['adm-zip', 'jsonc-parser']);
    });

    const vulnerableRanges = {
        minimatch: '>=7.0.0 <=11.0.7', // Dependabot #199 and #201
        'js-yaml': '>=3.0.0 <3.15.3 || >=4.0.0 <4.3.3', // GHSA-2xrw-5p2q-h55j
        semver: '<5.7.3 || >=6.0.0 <6.3.2 || >=7.0.0 <7.8.6' // GHSA-rfgr-cjwv-66j6
    };
    const lock = JSON.parse(fs.readFileSync(path.join(extensionRoot, 'package-lock.json'), 'utf8'));
    for (const [name, range] of Object.entries(vulnerableRanges)) {
        test(`the lockfile excludes vulnerable ${name} versions`, () => {
            for (const location of Object.keys(lock.packages).filter(key => key.endsWith(`node_modules/${name}`))) {
                const version = lock.packages[location].version;
                assert.ok(!satisfies(version, range), `${location}@${version} matches ${range}`);
            }
        });
    }

    function unsupportedTestPackages(packages: Record<string, { version?: string; deprecated?: string }>): string[] {
        return Object.keys(packages).filter(location => {
            if (location.endsWith('node_modules/inflight')) {
                return true;
            }
            if (!location.endsWith('node_modules/glob')) {
                return false;
            }
            const { version, deprecated } = packages[location];
            return !!deprecated || !satisfies(version, manifest.devDependencies.glob);
        });
    }

    test('all glob copies match the project range and the lockfile excludes deprecated glob and inflight', () => {
        assert.deepStrictEqual(unsupportedTestPackages(lock.packages), []);
    });

    test('a nested glob 8 is rejected even without npm deprecation metadata', () => {
        const nested = 'node_modules/mocha/node_modules/glob';
        assert.deepStrictEqual(unsupportedTestPackages({
            'node_modules/glob': lock.packages['node_modules/glob'],
            [nested]: { version: '8.1.0' }
        }), [nested]);
    });

    test('the README documents every command and every setting', () => {
        for (const command of contributedCommands) {
            assert.ok(readme.includes(command.title), `README does not mention the command "${command.title}"`);
        }
        for (const setting of settings) {
            assert.ok(readme.includes(`\`${setting}\``), `README does not mention the setting ${setting}`);
        }
    });

    test('the version has an entry in the changelog', () => {
        const changelog = fs.readFileSync(path.join(extensionRoot, 'CHANGELOG.md'), 'utf8');
        assert.ok(changelog.includes(`[${manifest.version}]`), `CHANGELOG.md has no entry for version ${manifest.version}`);
    });

    test('README and changelog contain no emojis and only refer to images that exist', () => {
        const changelog = fs.readFileSync(path.join(extensionRoot, 'CHANGELOG.md'), 'utf8');
        const emoji = /[\u2600-\u27BF\u2B00-\u2BFF\uFE0F]|[\uD83C-\uD83E][\uDC00-\uDFFF]/;
        assert.ok(!emoji.test(readme), 'README contains an emoji');
        assert.ok(!emoji.test(changelog), 'CHANGELOG contains an emoji');

        const images = Array.from(readme.matchAll(/\]\((resources\/[^)]+)\)/g)).map(match => match[1]);
        assert.ok(images.length > 0);
        for (const image of images) {
            assert.ok(fs.existsSync(path.join(extensionRoot, image)), `${image} does not exist`);
        }
    });
});
