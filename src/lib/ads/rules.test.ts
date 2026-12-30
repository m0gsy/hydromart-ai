import { afterEach, describe, expect, it, vi } from 'vitest';

import { NO_AI_PEOPLE } from '@/lib/content/rules';
import { LEADADS_CONSENT_VERSION } from '@/lib/leads/consent-text';

import { RISK_STATEMENT, RISK_STATEMENT_VERSION, adChecks, adChecksPass, adsOn, adVersion, breaksAdRules, destinationUsable, gateLegalOpen, withBriefRule } from './rules';

const claim = (over: Record<string, unknown> = {}) => ({ id: 'c1', text: 'Depot buka setiap hari pukul 07.00.', status: 'APPROVED' as const, validFrom: '2026-12-01', validTo: null, ...over });
const ad = (over: Record<string, unknown> = {}) => ({
  headline: 'Jadi calon mitra',
  primaryText: 'Depot buka setiap hari pukul 07.00. Hubungi tim kemitraan Hydromart.',
  description: '',
  visualBrief: withBriefRule('Foto depot.'),
  planStart: '2026-12-10',
  planEnd: '2026-12-31',
  ...over,
});

describe('adsOn', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('is off when blank and on for true or 1', () => {
    expect(adsOn()).toBe(false);
    vi.stubEnv('ADS_ENABLED', 'TRUE');
    expect(adsOn()).toBe(true);
    vi.stubEnv('ADS_ENABLED', '1');
    expect(adsOn()).toBe(true);
    vi.stubEnv('ADS_ENABLED', 'ya');
    expect(adsOn()).toBe(false);
  });
});

describe('breaksAdRules', () => {
  it.each(['Usaha tanpa modal', 'Cepat kaya dari depot', 'Dijamin laku keras', 'Hanya hari ini', 'Kuota  terbatas', 'Tinggal 3 slot lagi', 'Tinggal slot', 'tanpa modal'])('refuses %s', (t) => {
    expect(breaksAdRules(t)).toBe(true);
  });

  it.each([
    'Buruan daftar', 'Segera daftar', 'Daftar sekarang juga', 'Kesempatan terakhir', 'Jangan sampai ketinggalan', 'Stok terbatas', 'Slot terbatas', 'Kuota terbatas', 'Waktu terbatas', 'Penawaran terbatas',
  ])('refuses the urgency phrase %s', (t) => {
    expect(breaksAdRules(t)).toBe(true);
  });

  it.each(['Garansi terbatas', 'Tim kami akan menghubungi Anda', 'Terbatas untuk calon mitra yang siap', 'Garansi mesin', 'Tanpa antre'])('lets the near miss %s through', (t) => {
    expect(breaksAdRules(t)).toBe(false);
  });

  it.each(['Buka https://hydromart.id/daftar', 'http://x', 'Lihat www.hydromart', 'Chat wa.me/62811', 'Kunjungi hydromart.com', 'cek hydromart.co.id', 'ke depot.link', 'Ikuti @hydromart', '@hydromart'])('refuses the link, domain or handle in %s', (t) => {
    expect(breaksAdRules(t)).toBe(true);
  });

  it.each(['Hydromart Kelola depot', 'Depot buka pukul 07.00.', 'Hubungi kami di Hydromart. Id depot ada di formulir.', 'Surel ke tim, bukan @ saja', 'Harga 5.000 per galon'])('lets the near miss %s through', (t) => {
    expect(breaksAdRules(t)).toBe(false);
  });

  it('refuses what the content rules refuse', () => {
    expect(breaksAdRules('Pasti untung bersama kami')).toBe(true);
    expect(breaksAdRules('Kata mitra kami puas')).toBe(true);
  });

  it.each(['Garansi mesin untuk calon mitra', 'Pelayanan tanpa antre', 'Tinggal di dekat depot', 'Slot jadwal konsultasi tersedia'])('lets the near miss %s through', (t) => {
    expect(breaksAdRules(t)).toBe(false);
  });
});

describe('adChecks', () => {
  it('passes a clean ad whose numbers come from the cited claim', () => {
    expect(adChecksPass(adChecks(ad(), [claim()], true))).toBe(true);
  });

  it('fails the claims check with no claim, a withdrawn claim, a claim ending before the last planned day, or more than 3', () => {
    expect(adChecks(ad(), [], true).claims).toBe(false);
    expect(adChecks(ad(), [claim({ status: 'WITHDRAWN' })], true).claims).toBe(false);
    expect(adChecks(ad(), [claim({ validTo: '2026-12-30' })], true).claims).toBe(false);
    expect(adChecks(ad(), [claim({ validFrom: '2026-12-11' })], true).claims).toBe(false);
    expect(adChecks(ad(), [claim({ validTo: '2026-12-31' })], true).claims).toBe(true);
    expect(adChecks(ad(), [claim(), claim({ id: 'c2' }), claim({ id: 'c3' }), claim({ id: 'c4' })], true).claims).toBe(false);
  });

  it('fails the numbers check on a digit no cited claim holds, in the headline too', () => {
    expect(adChecks(ad({ primaryText: 'Buka pukul 08.00.' }), [claim()], true).numbers).toBe(false);
    expect(adChecks(ad({ headline: 'Rp5 juta sebulan' }), [claim()], true).numbers).toBe(false);
  });

  it('holds the limits at exactly 40, 500 and 30 characters', () => {
    expect(adChecks(ad({ headline: 'a'.repeat(40) }), [claim()], true).limits).toBe(true);
    expect(adChecks(ad({ headline: 'a'.repeat(41) }), [claim()], true).limits).toBe(false);
    expect(adChecks(ad({ primaryText: 'a'.repeat(500) }), [claim()], true).limits).toBe(true);
    expect(adChecks(ad({ primaryText: 'a'.repeat(501) }), [claim()], true).limits).toBe(false);
    expect(adChecks(ad({ description: 'a'.repeat(30) }), [claim()], true).limits).toBe(true);
    expect(adChecks(ad({ description: 'a'.repeat(31) }), [claim()], true).limits).toBe(false);
    expect(adChecks(ad({ headline: '' }), [claim()], true).limits).toBe(false);
  });

  it('needs the fixed no-AI-people line at the end of the brief, and a usable destination', () => {
    expect(adChecks(ad({ visualBrief: 'Foto depot.' }), [claim()], true).brief).toBe(false);
    expect(adChecks(ad({ visualBrief: NO_AI_PEOPLE }), [claim()], true).brief).toBe(true);
    expect(adChecks(ad(), [claim()], false).destination).toBe(false);
  });

  it('does not read the fixed brief line as a banned testimonial', () => {
    expect(adChecks(ad(), [claim()], true).wording).toBe(true);
    expect(adChecks(ad({ description: 'Tanpa modal' }), [claim()], true).wording).toBe(false);
  });
});

describe('adVersion', () => {
  const v = { ...ad(), cta: 'DAFTAR', destination: 'FORMULIR', metaFormId: null, status: 'PENDING', submittedAt: new Date('2026-12-01T03:00:00Z') };
  it('changes with the words and with the state of a cited claim', () => {
    const base = adVersion(v, [claim()]);
    expect(adVersion({ ...v }, [claim()])).toBe(base);
    expect(adVersion({ ...v, headline: 'Lain' }, [claim()])).not.toBe(base);
    expect(adVersion(v, [claim({ status: 'WITHDRAWN' })])).not.toBe(base);
  });
});

describe('destinationUsable', () => {
  it('needs the lead form entity for FORMULIR', () => {
    expect(destinationUsable('FORMULIR', null, {})).toBe(false);
    expect(destinationUsable('FORMULIR', null, { LEAD_FORM_LEGAL_ENTITY_ID: '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807' })).toBe(true);
  });

  it('needs number 3 for WHATSAPP and a registered, confirmed form for FORMULIR_META', () => {
    expect(destinationUsable('WHATSAPP', null, {})).toBe(false);
    expect(destinationUsable('FORMULIR_META', '12345', {})).toBe(false);
    expect(destinationUsable('SOMETHING', null, {})).toBe(false);
  });

  it('accepts a Meta form only at the confirmed consent version', () => {
    const env = {
      META_LEADS_ENABLED: 'true',
      META_LEADS_APP_SECRET: 'a'.repeat(32),
      META_LEADS_VERIFY_TOKEN: 'b'.repeat(32),
      META_LEADS_PAGE_ID: '123456',
      META_LEADS_PAGE_TOKEN: 'c'.repeat(30),
      META_LEADS_GRAPH_VERSION: 'v21.0',
      LEAD_FORM_LEGAL_ENTITY_ID: '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807',
    };
    expect(destinationUsable('FORMULIR_META', '12345', { ...env, META_LEADS_FORM_IDS: `12345=${LEADADS_CONSENT_VERSION}` })).toBe(true);
    expect(destinationUsable('FORMULIR_META', '12345', { ...env, META_LEADS_FORM_IDS: '12345=2020-01-01' })).toBe(false);
    expect(destinationUsable('FORMULIR_META', '99999', { ...env, META_LEADS_FORM_IDS: `12345=${LEADADS_CONSENT_VERSION}` })).toBe(false);
    expect(destinationUsable('FORMULIR_META', null, { ...env, META_LEADS_FORM_IDS: `12345=${LEADADS_CONSENT_VERSION}` })).toBe(false);
  });
});

describe('owner risk accepted', () => {
  it('pins the statement and counts as the legal half only under the current version', () => {
    expect(RISK_STATEMENT_VERSION).toBe('2026-12-30');
    expect(RISK_STATEMENT).toMatch(/^Saya, pemilik HYDROMART, menerima risiko hukum/);
    // The words name what the acceptance now covers and what it never covers (claim_ad_cleared).
    expect(RISK_STATEMENT).toContain('klaim di dalam iklan yang belum ditinjau pengacara');
    expect(RISK_STATEMENT).toContain('Klaim keuntungan atau hasil usaha, dan klaim yang berupa asumsi HQ, tetap harus lolos tinjauan pengacara');
    expect(gateLegalOpen({ legalReviewId: null, riskAcceptedBy: 'u', riskStatementVersion: '2026-12-30' }, null, '2026-12-10')).toBe(true);
    expect(gateLegalOpen({ legalReviewId: null, riskAcceptedBy: 'u', riskStatementVersion: '2026-11-01' }, null, '2026-12-10')).toBe(false);
    expect(gateLegalOpen({ legalReviewId: null, riskAcceptedBy: null, riskStatementVersion: null }, null, '2026-12-10')).toBe(false);
    // An expired opinion does not matter while the risk is accepted; an old risk version leaves the opinion to decide.
    expect(gateLegalOpen({ legalReviewId: 'r', riskAcceptedBy: 'u', riskStatementVersion: '2026-12-30' }, '2026-12-09', '2026-12-10')).toBe(true);
    expect(gateLegalOpen({ legalReviewId: 'r', riskAcceptedBy: 'u', riskStatementVersion: 'old' }, '2026-12-09', '2026-12-10')).toBe(false);
  });
});

describe('gateLegalOpen', () => {
  it('is open with a recorded opinion that has no end or has not ended', () => {
    expect(gateLegalOpen({ legalReviewId: null }, null, '2026-12-10')).toBe(false);
    expect(gateLegalOpen({ legalReviewId: 'r' }, null, '2026-12-10')).toBe(true);
    expect(gateLegalOpen({ legalReviewId: 'r' }, '2026-12-10', '2026-12-10')).toBe(true);
    expect(gateLegalOpen({ legalReviewId: 'r' }, '2026-12-09', '2026-12-10')).toBe(false);
  });
});
