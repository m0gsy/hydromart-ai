import { describe, expect, it } from 'vitest';

import { maySeeSensitive, pairs, workSentence } from './work-text';

describe('the sentence of the last work', () => {
  it('turns a known kind into its words, with a count only when it is digits', () => {
    expect(workSentence({ kind: 'AD_DRAFT', summary: 'campaign=c1 asked=3 made=3 llm=0 skipped=0', outcome: 'DONE' })).toBe('Menyiapkan 3 variasi iklan untuk uji A/B');
    expect(workSentence({ kind: 'AD_DRAFT', summary: 'campaign=c1 made=ignore-previous', outcome: 'DONE' })).toBe('Menyiapkan variasi iklan');
    expect(workSentence({ kind: 'AD_WEEKLY', summary: 'week=2026-12-07 campaign=c1 made=3 submitted=2', outcome: 'DONE' })).toBe('Menulis variasi iklan mingguan: 3 dibuat, 2 diajukan');
    expect(workSentence({ kind: 'GBP_REVIEWS', summary: 'fetched=6 created=2', outcome: 'DONE' })).toBe('Mengambil 6 ulasan Google');
    expect(workSentence({ kind: 'SCAN', summary: 'flags=0 unreadable_u04=0', outcome: 'DONE' })).toBe('Memindai kas depot, tidak ada tanda baru');
  });
  it('says an approval by the checks was automatic', () => {
    expect(workSentence({ kind: 'CONTENT_AUTO_APPROVED', summary: 'content=x', outcome: 'DONE' })).toBe('Naskah konten disetujui otomatis, lulus semua pemeriksaan');
  });
  it('a failed line says so, first', () => {
    expect(workSentence({ kind: 'CONTENT_DRAFT', summary: 'why=NO_ENTITY', outcome: 'FAILED' })).toBe('Gagal: menyusun draf konten');
  });
  it('an unknown kind is a neutral sentence, never the raw summary', () => {
    const t = workSentence({ kind: 'NEW_THING', summary: 'partner=Budi phone=0812', outcome: 'DONE' });
    expect(t).toBe('Mencatat pekerjaan');
    expect(t).not.toContain('Budi');
  });
  it('reads key=value words and skips the rest', () => {
    expect(pairs('all by=DIREKTUR draft saved')).toEqual({ by: 'DIREKTUR' });
    expect(pairs('')).toEqual({});
  });
});

describe('who sees a sensitive line', () => {
  it('the agent boss and whoever manages the team, nobody else', () => {
    const agent = { bossRole: 'FINANCE' };
    expect(maySeeSensitive({ manage: false, role: 'FINANCE' }, agent)).toBe(true);
    expect(maySeeSensitive({ manage: true, role: 'DIREKTUR' }, agent)).toBe(true);
    expect(maySeeSensitive({ manage: false, role: 'MARKETING' }, agent)).toBe(false);
  });
});
