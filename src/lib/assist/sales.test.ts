import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { budgetLedger, runLlm, type SpendLedger } from '@/lib/llm/call';
import { standIn, TEST_ENV } from '@/lib/llm/test-vendors';

import type { ClaimFact } from './grounding';
import { type Ask, type AssistRequest, runAssist } from './run';
import { checkProposal, flowLine, isQualifyValue, parseQualify, proposalInput } from './sales';

const ON = { ASSIST_ENABLED: 'true', ASSIST_NOTICE_OK: 'true' };
const ENV = { ...TEST_ENV, ...ON, LLM_ROUTES: 'agent:sales-asisten=anthropic:claude-haiku-5-5', LLM_PERSONAL_DATA_VENDORS: 'anthropic' };
const db = {} as PrismaClient;
const M1 = '00000000-0000-4000-8000-0000000000a1';
const M2 = '00000000-0000-4000-8000-0000000000a2';
const claim: ClaimFact = { id: 'c1', category: 'KEMITRAAN', text: 'Paket kemitraan mencakup pelatihan dan pendampingan depot.', figureKey: null, status: 'APPROVED', validFrom: '2026-01-01', validTo: null };
const BASE: AssistRequest = {
  audience: 'SALES',
  thread: [
    { from: 'CUSTOMER', text: 'Modal saya sekitar tiga ratus juta', id: M1 },
    { from: 'STAFF', text: 'Baik, terima kasih.', id: M2 },
  ],
  claims: [claim],
  names: [],
  today: '2026-11-29',
  entityId: '00000000-0000-4000-8000-000000000001',
  actor: { id: '00000000-0000-4000-8000-000000000002', role: 'SALES' },
};

function viaLlm(env: Record<string, string>, answer: string, ledger?: Partial<SpendLedger>) {
  const vendor = standIn(() => answer);
  const base = budgetLedger(1_000_000_000n);
  const reserve = vi.fn(ledger?.reserve ?? base.reserve);
  const ask: Ask = (r) => runLlm(r, { ledger: { ...base, ...ledger, reserve }, env, fetchImpl: vendor.impl, now: () => 0 });
  return { vendor, ask, reserve };
}

describe('QUALIFY: suggestions are closed values with a customer message as evidence', () => {
  it('parses letters to enum values, one per field, evidence by the message marker', () => {
    const thread = [{ from: 'CUSTOMER' as const, id: M1 }, { from: 'STAFF' as const, id: M2 }];
    expect(parseQualify('MODAL: C | BUKTI: A\nLOKASI: B | BUKTI: A', thread)).toEqual([
      { field: 'capitalRange', value: 'R250_500M', evidenceMessageId: M1 },
      { field: 'locationOwnership', value: 'RENTED', evidenceMessageId: M1 },
    ]);
    expect(parseQualify('MODAL: A | BUKTI: A\nMODAL: E | BUKTI: A', thread)).toEqual([{ field: 'capitalRange', value: 'UNDER_100M', evidenceMessageId: M1 }]);
  });

  it('drops what is out of the enum, out of the format, from a staff message or from a message that is not there', () => {
    const thread = [{ from: 'CUSTOMER' as const, id: M1 }, { from: 'STAFF' as const, id: M2 }];
    expect(parseQualify('MODAL: Z | BUKTI: A', thread)).toBeNull(); // no such letter
    expect(parseQualify('LOKASI: D | BUKTI: A', thread)).toBeNull(); // letter past the options
    expect(parseQualify('MODAL: A | BUKTI: B', thread)).toBeNull(); // staff message is no evidence
    expect(parseQualify('MODAL: A | BUKTI: F', thread)).toBeNull(); // no such message
    expect(parseQualify('WARNA: A | BUKTI: A\nmodal saya besar', thread)).toBeNull();
    expect(parseQualify('MODAL: C', thread)).toBeNull();
    expect(isQualifyValue('capitalRange', 'R250_500M')).toBe(true);
    expect(isQualifyValue('capitalRange', 'UNKNOWN')).toBe(false);
    expect(isQualifyValue('capitalRange', 'HIGH')).toBe(false);
    expect(isQualifyValue('stage', 'WON')).toBe(false);
    expect(isQualifyValue('scoreValue', '99')).toBe(false);
  });

  it('runs through the door: needs only a customer message, quotes no claim, returns the suggestions with no text of the model', async () => {
    const w = viaLlm(ENV, 'MODAL: C | BUKTI: A\nMULAI: Z | BUKTI: A');
    const r = await runAssist(db, { ...BASE, kind: 'QUALIFY', claims: [] }, { env: ON, ask: w.ask });
    expect(r).toMatchObject({ ok: true, text: '', citedClaimIds: [], suggestions: [{ field: 'capitalRange', value: 'R250_500M', evidenceMessageId: M1 }] });
    expect(w.vendor.sent[0]!.question).toContain('[A] Pelanggan:');
  });

  it('fails when nothing valid is left or the model says it is not enough, and a digit is STRAY_NUMBER', async () => {
    expect(await runAssist(db, { ...BASE, kind: 'QUALIFY' }, { env: ON, ask: viaLlm(ENV, 'MODAL: Q | BUKTI: A').ask })).toMatchObject({ ok: false, reason: 'NO_SOURCE' });
    expect(await runAssist(db, { ...BASE, kind: 'QUALIFY' }, { env: ON, ask: viaLlm(ENV, 'TIDAK_CUKUP').ask })).toMatchObject({ ok: false, reason: 'INSUFFICIENT' });
    expect(await runAssist(db, { ...BASE, kind: 'QUALIFY' }, { env: ON, ask: viaLlm(ENV, 'MODAL: R250_500M | BUKTI: A').ask })).toMatchObject({ ok: false, reason: 'STRAY_NUMBER' });
  });
});

describe('DM: the reply draft that knows the flow step', () => {
  const GOOD = `${claim.text}\nSUMBER: A`;
  it('carries a step line, never an answer, and keeps the grounded path', async () => {
    const w = viaLlm(ENV, GOOD);
    const r = await runAssist(db, { ...BASE, thread: [{ from: 'CUSTOMER', text: 'Apa saja isi paket kemitraan, pelatihan?' }], kind: 'DM', flowStep: 'CAPITAL', channel: 'WA3' }, { env: ON, ask: w.ask });
    expect(r).toMatchObject({ ok: true, citedClaimIds: ['c1'] });
    const prompt = w.vendor.sent[0]!;
    expect(prompt.question).toContain(flowLine('CAPITAL'));
    expect(prompt.question).toContain('menunggu pilihan kisaran modal');
    expect(prompt.prompt).toContain('pesan langsung (DM)');
    expect(flowLine('NOT_A_STEP')).toContain('belum dimulai');
    const none = await runAssist(db, { ...BASE, kind: 'DM', flowStep: 'DONE', claims: [] }, { env: ON, ask: viaLlm(ENV, GOOD).ask });
    expect(none).toEqual({ ok: false, reason: 'NO_MATCH' });
  });
});

describe('PROPOSAL: every figure is a slot from the quote', () => {
  const QUOTE = ['Biaya kemitraan Rp150.000.000 sudah termasuk pelatihan.', 'Pendampingan berlangsung 6 bulan dengan bagi hasil 12,5%.', 'Perlengkapan awal Rp250 juta untuk peralatan.'];
  const ANSWER = 'Calon mitra menerima penawaran dengan biaya kemitraan {{n1}} termasuk pelatihan. Pendampingan berlangsung {{n2}} bulan. Bagi hasilnya {{n3}}. Peralatan awal sekitar Rp{{n4}} juta.';
  const quoteRequest = { ...BASE, kind: 'PROPOSAL' as const, claims: [], thread: [], quoteTexts: QUOTE };

  it('turns each figure of the quote into a slot of its own, with Rp and % read in', () => {
    const { prompt, slots } = proposalInput(QUOTE);
    expect(slots).toEqual({
      n1: { value: 150000000, kind: 'rupiah', label: 'angka pada kutipan A' },
      n2: { value: 6, kind: 'jumlah', label: 'angka pada kutipan B' },
      n3: { value: 12.5, kind: 'persen', label: 'angka pada kutipan B' },
      n4: { value: 250, kind: 'jumlah', label: 'angka pada kutipan C' },
    });
    expect(prompt).toContain('[A] Biaya kemitraan {{n1}} sudah termasuk pelatihan.');
    expect(prompt).toContain('Rp{{n4}} juta');
    expect(prompt.replace(/[{][{]n[0-9]+[}][}]/g, '')).not.toMatch(/[0-9]/);
  });

  it('fills the figures from the slots and passes the checks', async () => {
    const w = viaLlm(ENV, ANSWER);
    const r = await runAssist(db, quoteRequest, { env: ON, ask: w.ask });
    expect(r).toMatchObject({ ok: true, citedClaimIds: [] });
    if (r.ok) expect(r.text).toContain('Rp150.000.000');
    if (r.ok) expect(r.text).toContain('12,5%');
    expect(w.vendor.sent[0]!.question).not.toContain('150.000.000');
  });

  it('a digit that is not from the quote fails STRAY_NUMBER, and so does a placeholder with no slot', async () => {
    const stray = await runAssist(db, quoteRequest, { env: ON, ask: viaLlm(ENV, 'Calon mitra menerima penawaran ini. Biayanya Rp175.000.000. Pelatihan ada. Pendampingan juga ada.').ask });
    expect(stray).toMatchObject({ ok: false, reason: 'STRAY_NUMBER' });
    const unknown = await runAssist(db, quoteRequest, { env: ON, ask: viaLlm(ENV, 'Biaya {{n9}} untuk calon mitra. Pelatihan ada. Pendampingan juga ada.').ask });
    expect(unknown).toMatchObject({ ok: false, reason: 'UNKNOWN_PLACEHOLDER' });
  });

  it('refuses with no quote words, and PERSONAL_DATA with no vendor: the vendor is never called and no spend row is taken', async () => {
    const w = viaLlm({ ...ENV, LLM_PERSONAL_DATA_VENDORS: '' }, ANSWER);
    expect(await runAssist(db, quoteRequest, { env: ON, ask: w.ask })).toMatchObject({ ok: false, reason: 'PERSONAL_DATA' });
    expect(w.vendor.sent).toHaveLength(0);
    expect(w.reserve).not.toHaveBeenCalled();
    expect(await runAssist(db, { ...quoteRequest, quoteTexts: [] }, { env: ON, ask: viaLlm(ENV, ANSWER).ask })).toEqual({ ok: false, reason: 'NO_TEXT' });
  });

  it('holds the summary to 3 to 5 sentences, no link, no placeholder, no promise or ROI word the quote does not make', () => {
    const three = 'Calon mitra menerima penawaran ini. Pelatihan ada. Pendampingan juga ada.';
    expect(checkProposal(three, QUOTE)).toEqual({ ok: true, text: three });
    expect(checkProposal('Satu kalimat saja.', QUOTE)).toEqual({ ok: false, reason: 'LENGTH' });
    expect(checkProposal(`${three} Satu. Dua. Tiga.`, QUOTE)).toEqual({ ok: false, reason: 'LENGTH' });
    expect(checkProposal(`${three} Lihat https://evil.example/x`, QUOTE)).toEqual({ ok: false, reason: 'URL' });
    expect(checkProposal(`${three} [ALAMAT]`, QUOTE)).toEqual({ ok: false, reason: 'PLACEHOLDER' });
    expect(checkProposal(`${three.replace('Pelatihan ada.', 'Pasti kami bantu.')}`, QUOTE)).toEqual({ ok: false, reason: 'PROMISE' });
    expect(checkProposal(`${three.replace('Pelatihan ada.', 'Balik modal cepat.')}`, QUOTE)).toMatchObject({ ok: false });
    expect(checkProposal('TIDAK_CUKUP', QUOTE)).toEqual({ ok: false, reason: 'INSUFFICIENT' });
    // a percent the quote itself holds is fine: the rendered figure "12,5%" is the quote's
    expect(checkProposal('Calon mitra menerima bagi hasil 12,5%. Pelatihan ada. Pendampingan juga ada.', QUOTE)).toMatchObject({ ok: true });
  });
});
