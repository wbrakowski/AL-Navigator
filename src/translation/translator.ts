import * as vscode from 'vscode';
import * as tsl from './translationService';
import * as DocUtils from '../document/docUtils';

/**
 * Asks for a text (prefilled with the word at the cursor) and shows its Microsoft translation.
 * @param reverse true to translate from the target language to English
 */
export async function showMicrosoftTranslation(reverse: boolean) {
  await translateInput('Translate String:', reverse, false);
}

export async function translateAndCopyToClipboard(reverse: boolean) {
  await translateInput('Translate and copy translation for string:', reverse, true);
}

async function translateInput(prompt: string, reverse: boolean, copyToClipboard: boolean) {
  const editor = vscode.window.activeTextEditor;
  // AL escapes an apostrophe inside a text constant by doubling it
  const currentWord = editor ? DocUtils.getSelectedWord(editor).replace(/''/g, "'") : '';

  const searchString = await vscode.window.showInputBox({ value: currentWord, prompt });
  if (searchString !== undefined) {
    await tsl.showBaseAppTranslation(searchString, reverse, true, copyToClipboard);
  }
}
