export type Purpose = 'UTILITY' | 'MARKETING';
/** The two purposes of the STOP ledger (the sync code names them through this, never as a message category). */
export const PURPOSES: readonly Purpose[] = ['UTILITY', 'MARKETING'];
export type Keyword = 'STOP' | 'MULAI';

const STOP_WORDS = new Set(['STOP', 'BERHENTI', 'UNSUB']);

/**
 * The keyword a whole message is, or null. The message is trimmed, folded (NFKC, so full-width
 * letters count), upper-cased and stripped of punctuation first; "stop saya" is not a keyword.
 */
export function parseKeyword(text: string): Keyword | null {
  const word = text.normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
  if (STOP_WORDS.has(word)) return 'STOP';
  return word === 'MULAI' ? 'MULAI' : null;
}

/**
 * What MULAI may restore: the purposes whose newest ledger row is a revoke. Empty means the
 * number never stopped, so typing MULAI cannot create consent (the menu answers instead).
 */
export function mulaiPurposes(newest: Partial<Record<Purpose, boolean>>): Purpose[] {
  return (['UTILITY', 'MARKETING'] as const).filter((p) => newest[p] === false);
}
