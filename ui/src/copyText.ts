/**
 * Copies text to the clipboard, falling back to a hidden text box and the
 * browser's copy command where the Clipboard API is missing. Rejects when
 * neither works. The deck page's Copy Arena Deck and the deck Share dialog's
 * Copy deck list both copy through it.
 */
export async function copyPlainText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand('copy');
  textarea.remove();
  if (!copied) {
    throw new Error('Clipboard copy failed');
  }
}
