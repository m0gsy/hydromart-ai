import { describe, expect, it } from 'vitest';

import { buildCard, agoLabel, coolingNote, headSentence, maskPhone, moveOptions, scoreReasons, sourceGroup } from './board';

describe('the words of a card', () => {
  it('groups a lead by the PDF labels, from its attribution first and its source second', () => {
    expect(sourceGroup('LEAD_ADS')).toBe('Iklan');
    expect(sourceGroup('WA_NUMBER_3')).toBe('WhatsApp');
    expect(sourceGroup('REFERRAL')).toBe('Referral (kode mitra)');
    expect(sourceGroup('EVENT')).toBe('Pameran');
    expect(sourceGroup('B2B_RISET')).toBe('Riset B2B (badan usaha)');
    expect(sourceGroup('FORM_WARALABA')).toBe('Lainnya');
    expect(sourceGroup('FORM_WARALABA', { channel: 'FORM', sourceBand: 'AD' })).toBe('Iklan');
    expect(sourceGroup('FORM_WARALABA', { channel: 'FORM', sourceBand: 'REFERRAL', referralCode: { code: 'HM0187' } })).toBe('Referral (kode mitra)');
    expect(sourceGroup('OTHER', { channel: 'WHATSAPP', sourceBand: 'DIRECT' })).toBe('WhatsApp');
  });

  it('writes the score factors as plain phrases, the biggest first, and skips what it does not know', () => {
    const factors = [
      { key: 'modal', input: 'UNKNOWN', points: 0 },
      { key: 'lokasi', input: 'OWNED', points: 20 },
      { key: 'waktu', input: 'M1_3', points: 15 },
      { key: 'sumber', input: 'REFERRAL', points: 10 },
      { key: 'lokasi', input: 'BOGUS', points: 99 },
      { key: 'x', input: 'y', points: 1 },
    ];
    expect(scoreReasons(factors)).toEqual(['lokasi milik sendiri', 'rencana mulai 1 s.d. 3 bulan', 'direferensikan mitra aktif', 'kisaran modal belum diisi']);
    expect(scoreReasons([{ key: 'lokasi', input: 'NONE', points: 4 }])).toEqual(['belum punya lokasi']);
    expect(scoreReasons(null)).toEqual([]);
  });

  it('masks a number to its first four and last four digits', () => {
    expect(maskPhone('+6281308122290')).toBe('0813 •••• 2290');
    expect(maskPhone('+6281308122290')).not.toContain('08122');
    expect(maskPhone('')).toBeNull();
    expect(maskPhone('+62812')).toBeNull();
  });

  it('says how long ago a lead came in', () => {
    const now = new Date('2026-11-18T10:00:00Z');
    expect(agoLabel(new Date('2026-11-18T09:40:00Z'), now)).toBe('baru saja');
    expect(agoLabel(new Date('2026-11-18T08:00:00Z'), now)).toBe('2 jam lalu');
    expect(agoLabel(new Date('2026-11-15T10:00:00Z'), now)).toBe('3 hari lalu');
  });

  it('writes the sentence from the facts it has', () => {
    const base = { newThisMonth: 46, slaLate: 1, since: '2026-11-01', signToday: null, oldest: null };
    expect(headSentence(base)).toBe('46 lead baru sejak 1 Nov.');
    expect(headSentence({ ...base, signToday: 'Bpk. Bambang Sutrisno', oldest: { name: 'Bpk. Agus Pranoto', hours: 5 } })).toBe(
      '46 lead baru sejak 1 Nov. Bpk. Bambang Sutrisno boleh tanda tangan hari ini; Bpk. Agus Pranoto belum dikontak setelah 5 jam.',
    );
  });
});

describe('the 14 days after the prospectus', () => {
  it('says when signing may start, and says "hari ini" on the day itself (PDF page 14)', () => {
    expect(coolingNote('2026-11-12', '2026-11-18')).toEqual({ lead: 'Prospektus diserahkan 12 Nov.', rule: 'Boleh tanda tangan mulai 26 Nov', ready: false });
    expect(coolingNote('2026-11-04', '2026-11-18')).toEqual({ lead: 'Prospektus diserahkan 4 Nov.', rule: 'Boleh tanda tangan mulai hari ini, 18 Nov', ready: true });
    expect(coolingNote('2026-11-01', '2026-11-18')).toEqual({ lead: 'Prospektus diserahkan 1 Nov.', rule: 'Boleh tanda tangan sejak 15 Nov', ready: true });
    // one day before the end is still waiting
    expect(coolingNote('2026-11-05', '2026-11-18').ready).toBe(false);
  });
});

describe('"Pindah ke..." follows checkStageMove', () => {
  const get = (opts: ReturnType<typeof moveOptions>, to: string) => opts.find((o) => o.to === to);

  it('locks Closing with its date until 14 days after the prospectus, and asks the date after that', () => {
    const early = moveOptions('PRESENTATION', '2026-11-12', '2026-11-18');
    expect(get(early, 'WON')?.locked).toContain('26 November 2026');
    expect(get(early, 'NEGOTIATION')).toMatchObject({ locked: null, needs: [] });
    const due = moveOptions('PRESENTATION', '2026-11-04', '2026-11-18');
    expect(get(due, 'WON')).toMatchObject({ locked: null, needs: ['agreementSignedOn'] });
  });

  it('asks a note for a step back and a reason for Kalah, and offers neither Onboarding nor the same stage', () => {
    const opts = moveOptions('CONSULTATION', null, '2026-11-18');
    expect(get(opts, 'NEW')?.needs).toEqual(['note']);
    expect(get(opts, 'LOST')?.needs).toEqual(['lostReason']);
    expect(get(opts, 'QUALIFIED')?.needs).toEqual(['note']);
    expect(get(opts, 'ONBOARDING')).toBeUndefined();
    expect(get(opts, 'CONSULTATION')).toBeUndefined();
    // Closing and Negosiasi are not reachable from Konsultasi; Presentasi needs a recorded prospectus.
    expect(get(opts, 'WON')).toBeUndefined();
    expect(get(opts, 'NEGOTIATION')).toBeUndefined();
    expect(get(opts, 'PRESENTATION')?.locked).toContain('Prospektus belum diserahkan');
  });

  it('offers nothing from a closed stage', () => {
    expect(moveOptions('WON', '2026-11-01', '2026-11-18')).toEqual([]);
    expect(moveOptions('LOST', null, '2026-11-18')).toEqual([]);
  });
});

describe('a B2B_RISET card (AI-AK8b)', () => {
  it('has no phone, says the contact is public data, and asks to verify first', () => {
    const now = new Date('2026-12-09T03:00:00Z');
    const r = {
      id: 'x', fullName: 'CV Tirta', city: 'Cikarang', stage: 'NEW', source: 'B2B_RISET', picAccountId: '11111111-1111-4111-8111-111111111111', scoreValue: null, scoreLabel: null, scoreLabelOverride: null, scoreFactors: [],
      nextFollowUpAt: null, createdAt: new Date('2026-12-08T03:00:00Z'), wonAt: null, agreementSignedOn: null, legacyApplicationId: null, formConsentAt: null,
      phones: [{ e164: '+6281308122290', isPrimary: true }], followUps: [], handovers: [], attributions: [], invoices: [], suggestions: [], _count: { followUps: 0 },
    } as unknown as Parameters<typeof buildCard>[0];
    const c = buildCard(r, { now, picName: () => 'Sinta', duplicate: null });
    expect(c.phone).toBeNull();
    expect(c.publicContact).toBe(true);
    expect(c.group).toBe('Riset B2B (badan usaha)');
    expect(c.next).toBe('Verifikasi kontak dari data publik sebelum dihubungi');
  });
});
