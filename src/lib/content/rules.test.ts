import { describe, expect, it } from 'vitest';

import { scan } from '../../../scripts/repo-rules.mjs';
import { breaksContentRules, checksPass, contentChecks, ctaLine, hasBannedPhrase, NO_AI_PEOPLE, numbersFromClaims, revisionNoteOk, TOPIC_CATEGORIES, validOn, withBriefRule, type CitedClaim } from './rules';

const claim = (over: Partial<CitedClaim> = {}): CitedClaim => ({ id: 'c1', text: 'Depot Hydromart buka setiap hari pukul 07.00 sampai 21.00.', status: 'APPROVED', validFrom: '2026-12-01', validTo: '2026-12-31', ...over });

describe('the banned wording', () => {
  it.each(['pasti untung', 'untung pasti', 'dijamin', 'bebas risiko', 'tanpa risiko', 'penghasilan pasti', 'balik modal pasti', 'kaya raya', 'passive income', 'testimoni', 'kesaksian', 'kata pelanggan', 'kata mitra'])('refuses "%s" alone and inside a longer sentence', (phrase) => {
    expect(hasBannedPhrase(phrase)).toBe(true);
    expect(hasBannedPhrase(`Bergabunglah, ${phrase.toUpperCase()} untuk Anda semua.`)).toBe(true);
  });

  it.each(['Garansi mesin satu tahun.', 'Air bersih untuk keluarga.', 'Hubungi tim kemitraan Hydromart.', 'Risiko usaha dijelaskan di prospektus.'])('lets the near miss "%s" pass', (text) => {
    expect(breaksContentRules(text)).toBe(false);
  });

  it('also refuses what the house rules refuse: the wrong wording, a long dash, an emoji', () => {
    const wrong = ['inves', 'tor baru'].join('');
    expect(breaksContentRules(`Cari ${wrong}`)).toBe(true);
    expect(breaksContentRules('Air \u2014 segar')).toBe(true);
    expect(breaksContentRules('Air segar \u{1F4A7}')).toBe(true);
  });

  it.each(['pasti  untung', 'pasti\nuntung', 'pasti\u00a0untung', 'pasti \u00a0\t untung', 'PASTI\r\n  UNTUNG', 'balik\u00a0modal   pasti', 'ｐａｓｔｉ untung'])('refuses the phrase across any whitespace and after NFKC: %j', (text) => {
    expect(breaksContentRules(`Bergabunglah, ${text} untuk semua.`)).toBe(true);
  });

  it('keeps the file itself clean for the repository gate', () => {
    expect(scan('content/rules.ts', ['pasti untung', 'calon mitra'].join(' '))).toEqual([]);
  });
});

describe('numbersFromClaims', () => {
  it('accepts a number that stands in a cited claim, whatever its punctuation or case', () => {
    expect(numbersFromClaims('Buka pukul 07.00, tutup 21.00.', [claim()])).toBe(true);
    expect(numbersFromClaims('BUKA (07.00)!', [claim()])).toBe(true);
  });

  it('refuses a number outside every cited claim, and any number when nothing is cited', () => {
    expect(numbersFromClaims('Buka pukul 08.00.', [claim()])).toBe(false);
    expect(numbersFromClaims('Ada 3 depot.', [])).toBe(false);
    expect(numbersFromClaims('Tanpa angka sama sekali.', [])).toBe(true);
  });

  it('does not take a part of a number for the number', () => {
    expect(numbersFromClaims('Hanya 07', [claim()])).toBe(false);
  });
});

describe('validOn', () => {
  it('holds on both ends of the validity and not outside, and only when approved', () => {
    const c = claim();
    expect(validOn(c, '2026-11-30')).toBe(false);
    expect(validOn(c, '2026-12-01')).toBe(true);
    expect(validOn(c, '2026-12-31')).toBe(true);
    expect(validOn(c, '2027-01-01')).toBe(false);
    expect(validOn(claim({ validTo: null }), '2030-01-01')).toBe(true);
    expect(validOn(claim({ status: 'WITHDRAWN' }), '2026-12-10')).toBe(false);
    expect(validOn(claim({ status: 'DRAFT' }), '2026-12-10')).toBe(false);
  });
});

describe('the visual brief and the call to action', () => {
  it('always ends with the line that bans AI people, depots and testimonials, once', () => {
    expect(withBriefRule('Foto depot.').endsWith(NO_AI_PEOPLE)).toBe(true);
    expect(withBriefRule(withBriefRule('Foto depot.'))).toBe(withBriefRule('Foto depot.'));
    expect(withBriefRule('')).toBe(NO_AI_PEOPLE);
  });

  it('points to the lead form only while it is open, and holds no digit and no forbidden wording', () => {
    expect(ctaLine(true)).toContain('/daftar-mitra');
    expect(ctaLine(false)).toBe('Hubungi tim kemitraan Hydromart.');
    for (const open of [true, false]) {
      expect(ctaLine(open)).not.toMatch(/\d/);
      expect(breaksContentRules(ctaLine(open))).toBe(false);
      expect(scan('cta.txt', ctaLine(open))).toEqual([]);
    }
    expect(ctaLine(true)).toContain('calon mitra');
  });
});

describe('contentChecks', () => {
  const item = { title: 'Jam buka', body: 'Buka pukul 07.00.', scheduledOn: '2026-12-10', topic: 'LAYANAN_DEPOT' };

  it('passes a post that cites a valid claim and keeps to its numbers', () => {
    expect(contentChecks(item, [claim()])).toEqual({ claims: true, wording: true, numbers: true });
    expect(checksPass(contentChecks(item, [claim()]))).toBe(true);
  });

  it('fails the claims check for no claim, a withdrawn claim or one that expired before the day', () => {
    expect(contentChecks(item, []).claims).toBe(false);
    expect(contentChecks(item, [claim({ status: 'WITHDRAWN' })]).claims).toBe(false);
    expect(contentChecks({ ...item, scheduledOn: '2027-02-01' }, [claim()]).claims).toBe(false);
  });

  it('lets a news post with no number cite nothing, and no other topic', () => {
    expect(contentChecks({ ...item, topic: 'KABAR_HYDROMART', body: 'Depot baru dibuka.' }, []).claims).toBe(true);
    expect(contentChecks({ ...item, topic: 'KABAR_HYDROMART', body: 'Depot ke-5 dibuka.' }, []).claims).toBe(false);
    expect(contentChecks({ ...item, topic: 'EDUKASI_AIR', body: 'Air itu penting.' }, []).claims).toBe(false);
  });

  it('reads the visual brief as words too, without the fixed line that names the testimonials it bans', () => {
    const rule = ' ' + NO_AI_PEOPLE;
    expect(contentChecks({ ...item, visualBrief: 'Foto depot.' + rule }, [claim()])).toEqual({ claims: true, wording: true, numbers: true });
    expect(contentChecks({ ...item, visualBrief: 'Foto, pasti  untung.' + rule }, [claim()]).wording).toBe(false);
    expect(contentChecks({ ...item, visualBrief: 'Foto 99 galon.' + rule }, [claim()]).numbers).toBe(false);
    expect(contentChecks({ ...item, visualBrief: 'Foto 07.00.' + rule }, [claim()]).numbers).toBe(true);
  });

  it('fails the wording and the number checks on their own', () => {
    expect(contentChecks({ ...item, body: 'Pasti untung 07.00.' }, [claim()])).toMatchObject({ wording: false, numbers: true });
    expect(contentChecks({ ...item, title: 'Hanya 99 hari' }, [claim()])).toMatchObject({ wording: true, numbers: false });
  });
});

describe('the topics', () => {
  it('know the categories they draw from', () => {
    expect(Object.keys(TOPIC_CATEGORIES).sort()).toEqual(['EDUKASI_AIR', 'KABAR_HYDROMART', 'LAYANAN_DEPOT', 'PROSES_KEMITRAAN']);
  });
});

describe('the revision note (AK-7a)', () => {
  it('is 1 to 500 characters of plain words', () => {
    expect(revisionNoteOk('Tambahkan sumber angka.')).toBe(true);
    expect(revisionNoteOk('a'.repeat(500))).toBe(true);
    expect(revisionNoteOk('')).toBe(false);
    expect(revisionNoteOk('a'.repeat(501))).toBe(false);
  });
  it.each(['Ini dijamin laku', 'Cek https://contoh.id', 'Tulis ke wa@contoh', 'Telepon 081234567890', 'Telepon 0812 3456 789', 'Telepon 0812-3456-789', 'Telepon 0812.3456.789'])('refuses banned wording, a link, a handle or a long number: %s', (note) => {
    expect(revisionNoteOk(note)).toBe(false);
  });
});
