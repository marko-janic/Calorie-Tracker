/**
 * The key field shows only "*". The real value is kept in state, and every edit of the shown text is
 * translated back: typed or pasted characters are the ones that are not "*" (API keys contain none), and
 * the "*" that remain are the old characters that were kept. Edits are applied at the end of the key.
 */
export function maskValue(value: string): string {
  return '*'.repeat(value.length);
}

export function applyMaskedEdit(previous: string, shown: string): string {
  const typed = shown.replace(/\*/g, '');
  const kept = Math.min(shown.length - typed.length, previous.length);
  return previous.slice(0, kept) + typed;
}
