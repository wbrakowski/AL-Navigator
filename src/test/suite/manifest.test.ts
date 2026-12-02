import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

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
