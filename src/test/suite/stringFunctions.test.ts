import * as assert from 'assert';
import { StringFunctions } from '../../additional/stringFunctions';

suite('StringFunctions', () => {
    test('replaceAll replaces every occurrence and treats the search text literally', () => {
        assert.strictEqual(StringFunctions.replaceAll('Remove all "double" quotes" from this " text.', '"', ''), 'Remove all double quotes from this  text.');
        assert.strictEqual(StringFunctions.replaceAll('a.b.c', '.', '-'), 'a-b-c');
    });

    test('escapeRegExp escapes regular expression characters', () => {
        assert.strictEqual(StringFunctions.escapeRegExp('Amount (LCY)'), 'Amount \\(LCY\\)');
        assert.ok(new RegExp(StringFunctions.escapeRegExp('No.')).test('No.'));
        assert.ok(!new RegExp(StringFunctions.escapeRegExp('No.')).test('Nox'));
    });

    test('removeSpecialCharsAndSpaces keeps letters, digits and underscores', () => {
        assert.strictEqual(StringFunctions.removeSpecialCharsAndSpaces('Standard Sales - Order Conf. 2'), 'StandardSalesOrderConf2');
        assert.strictEqual(StringFunctions.removeSpecialCharsAndSpaces('My_Report'), 'My_Report');
    });

    test('titleCaseWord capitalizes the first letter only', () => {
        assert.strictEqual(StringFunctions.titleCaseWord('codeunit'), 'Codeunit');
        assert.strictEqual(StringFunctions.titleCaseWord('TABLE'), 'Table');
        assert.strictEqual(StringFunctions.titleCaseWord(''), '');
    });

    test('getNoOfLeftSpaces counts the indentation', () => {
        assert.strictEqual(StringFunctions.getNoOfLeftSpaces('    var'), 4);
        assert.strictEqual(StringFunctions.getNoOfLeftSpaces('var'), 0);
        assert.strictEqual(StringFunctions.getNoOfLeftSpaces('   '), 3);
    });

    suite('removePrefixAndSuffixFromVariableName', () => {
        test('removes a prefix', () => {
            assert.strictEqual(StringFunctions.removePrefixAndSuffixFromVariableName('EXItem', 'EX', ''), 'Item');
        });

        test('removes a suffix', () => {
            assert.strictEqual(StringFunctions.removePrefixAndSuffixFromVariableName('ItemKTG', '', 'KTG'), 'Item');
        });

        test('removes prefix and suffix together', () => {
            assert.strictEqual(StringFunctions.removePrefixAndSuffixFromVariableName('EXItemKTG', 'EX', 'KTG'), 'Item');
        });

        test('ignores the case of the name', () => {
            assert.strictEqual(StringFunctions.removePrefixAndSuffixFromVariableName('exItem', 'EX', ''), 'Item');
        });

        test('keeps names without the prefix or suffix', () => {
            assert.strictEqual(StringFunctions.removePrefixAndSuffixFromVariableName('Item', 'EX', 'KTG'), 'Item');
        });
    });
});
