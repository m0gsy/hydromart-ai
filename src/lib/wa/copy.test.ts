import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CANNED, capReached, capWarning, COPY, depotNone } from './copy';
import { WA2_TEMPLATES } from './templates';

describe('the copy the owner reads', () => {
  it('is exactly this (a change here is a change to what customers read)', () => {
    expect({ COPY, CANNED, depotNone: depotNone(['Bekasi', 'Depok']), capWarning: capWarning('UTILITY', 80, 8, 10), capReached: capReached('UTILITY'), WA2_TEMPLATES }).toMatchSnapshot();
  });
  it('has no emoji and no price talk (check:rules guards the wording)', () => {
    const all = JSON.stringify([COPY, CANNED, WA2_TEMPLATES]);
    expect(all).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(all).not.toMatch(/gratis|diskon|Rp ?\d/i);
  });
  it('offers the template the exact words Meta must approve', () => {
    expect(WA2_TEMPLATES.cs_lanjutan).toMatchObject({ category: 'UTILITY', bodyParams: 0, language: 'id' });
    expect(WA2_TEMPLATES.cs_lanjutan.text).toContain('Balas STOP');
  });
});

// Number 2 sends no marketing (decision D3): the category does not exist in the sendable enum, and no source builds it.
describe('no marketing from number 2', () => {
  const dir = join(process.cwd(), 'src/lib/wa');
  const sources = readdirSync(dir).filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f));
  it('has files to look at', () => expect(sources).toEqual(expect.arrayContaining(['menu.ts', 'cap.ts', 'verify.ts'])));
  it.each(sources)('%s never names the MARKETING message category outside the STOP ledger and the template guard', (file) => {
    const text = readFileSync(join(dir, file), 'utf8');
    const uses = text.split('\n').filter((l) => /MARKETING/.test(l) && !/^\s*(\/\/|\*|\/\*)/.test(l));
    // allowed: the ledger purpose (keywords, optouts, and the code that syncs that ledger with HD: optout-sync, hd)
    expect(['keywords.ts', 'optouts.ts', 'optout-sync.ts', 'hd.ts'].includes(file) ? [] : uses).toEqual([]);
  });
});
