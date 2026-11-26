import { describe, expect, it, vi } from 'vitest';
import { buildDraftBody, defaultDepotName, draftBlockers, ownerPhone, readDraft, sendDraft, type DraftSource } from './draft';

const P = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';
const DRAFT = '7d7d7d7d-7d7d-4d7d-8d7d-7d7d7d7d7d7d';
const DEPOT = '8e8e8e8e-8e8e-4e8e-8e8e-8e8e8e8e8e8e';
const ready: DraftSource = {
  stage: 'WON',
  fullName: 'Budi Santoso',
  city: 'Bogor',
  province: 'Jawa Barat',
  agreementSignedOn: '2026-12-20',
  legacyApplicationId: null,
  phones: [
    { e164: '+6281111111111', isPrimary: true, consent: false, withdrawnAt: null },
    { e164: '+6282222222222', isPrimary: false, consent: true, withdrawnAt: null },
  ],
  handovers: [{ status: 'ACTIVE', handedOn: '2026-12-01', versionLabel: 'v1', sha256: 'a'.repeat(64), receiptRef: 'WA-1' }],
  checklist: (['KTP_NPWP', 'LOCATION_PROOF', 'CAPITAL_DEPOSIT', 'FIELD_SURVEY'] as const).map((item) => ({ item, status: 'VERIFIED' as const })),
};

describe('draftBlockers', () => {
  it('is empty when everything is in place', () => expect(draftBlockers(ready)).toEqual([]));
  it.each([
    ['not WON', { stage: 'NEGOTIATION' as const }, 'NOT_WON'],
    ['no agreement date', { agreementSignedOn: null }, 'NO_AGREEMENT_DATE'],
    ['no ACTIVE handover', { handovers: [{ ...ready.handovers[0]!, status: 'SUPERSEDED' }] }, 'NO_PROSPECTUS'],
    ['a checklist item not verified', { checklist: ready.checklist.map((c, i) => (i === 3 ? { ...c, status: 'SUBMITTED' as const } : c)) }, 'CHECKLIST_INCOMPLETE'],
    ['a missing checklist item', { checklist: ready.checklist.slice(0, 3) }, 'CHECKLIST_INCOMPLETE'],
    ['no province', { province: ' ' }, 'NO_PROVINCE'],
    ['no consented number', { phones: [{ e164: '+6281111111111', isPrimary: true, consent: true, withdrawnAt: new Date() }] }, 'NO_CONSENTED_PHONE'],
  ])('names %s', (_n, change, blocker) => expect(draftBlockers({ ...ready, ...change })).toEqual([blocker]));
});

describe('the body of contract section 2', () => {
  it('takes the owner and the prospectus from the record, and the consented number', () => {
    expect(buildDraftBody(P, ready, '  Depot Bogor Kota ')).toEqual({
      prospectId: P,
      legacyApplicationId: null,
      proposedName: 'Depot Bogor Kota',
      city: 'Bogor',
      province: 'Jawa Barat',
      owner: { fullName: 'Budi Santoso', phoneE164: '+6282222222222' },
      prospectusHandedOn: '2026-12-01',
      prospectusSha256: 'a'.repeat(64),
      prospectusVersionLabel: 'v1',
      prospectusReceipt: 'WA-1',
      agreementSignedOn: '2026-12-20',
      checklist: { ktpNpwp: 'VERIFIED', locationProof: 'VERIFIED', capitalDeposit: 'VERIFIED', fieldSurvey: 'VERIFIED' },
    });
  });
  it('prefers the primary number when it is consented, and is null while something is missing', () => {
    const both = { ...ready, phones: ready.phones.map((p) => ({ ...p, consent: true })) };
    expect(ownerPhone(both)).toBe('+6281111111111');
    expect(buildDraftBody(P, { ...ready, province: null }, 'Depot Bogor')).toBeNull();
    expect(buildDraftBody(P, { ...ready, handovers: [] }, 'Depot Bogor')).toBeNull();
  });
  it('proposes "Depot <kota>"', () => expect(defaultDepotName('Bogor')).toBe('Depot Bogor'));
});

const answer = (status: number, body: unknown) => vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
const send = (fetchImpl: unknown) => sendDraft('tok', buildDraftBody(P, ready, 'Depot Bogor')!, { apiUrl: 'https://api.example.test/p', fetchImpl: fetchImpl as typeof fetch });

describe('sendDraft', () => {
  it('posts once with the person token and the prospect id as the suggestion id, keeping a path prefix', async () => {
    const f = answer(201, { draftId: DRAFT, status: 'DRAFT', createdAt: '2026-12-21T00:00:00Z' });
    expect(await send(f)).toEqual({ kind: 'sent', draftId: DRAFT });
    const [url, init] = f.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.href).toBe('https://api.example.test/p/depot/api/v1/ai/drafts/depots/from-crm');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer tok');
    expect(headers['x-ai-suggestion-id']).toBe(P);
    expect(JSON.parse(init.body as string).owner.phoneE164).toBe('+6282222222222');
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('treats a replay (200) as sent', async () => expect(await send(answer(200, { draftId: DRAFT, status: 'DRAFT' }))).toEqual({ kind: 'sent', draftId: DRAFT }));
  it('reads the refusals of the contract, wherever the code sits', async () => {
    expect(await send(answer(422, { code: 'CHECKLIST_INCOMPLETE', items: ['fieldSurvey'] }))).toEqual({ kind: 'checklist-incomplete' });
    expect(await send(answer(422, { error: 'COOLING_OFF_NOT_MET', earliestOn: '2027-01-14' }))).toEqual({ kind: 'cooling-off', earliestOn: '2027-01-14' });
    expect(await send(answer(422, { message: 'COOLING_OFF_NOT_MET', earliestOn: 'soon' }))).toEqual({ kind: 'cooling-off', earliestOn: null });
    expect(await send(answer(409, { code: 'DRAFT_CONFLICT' }))).toEqual({ kind: 'conflict' });
    expect(await send(answer(409, { code: 'ALREADY_ONBOARDED', depotId: DEPOT, depotCode: 'HM-014' }))).toEqual({ kind: 'already-onboarded', depotId: DEPOT, depotCode: 'HM-014' });
    expect(await send(answer(409, { error: { code: 'ALREADY_ONBOARDED' }, depotId: 'x', depotCode: 'bad code' }))).toEqual({ kind: 'already-onboarded', depotId: null, depotCode: null });
    expect(await send(answer(400, {}))).toEqual({ kind: 'invalid' });
    expect(await send(answer(422, { code: 'SOMETHING_ELSE' }))).toEqual({ kind: 'invalid' });
    expect(await send(answer(403, {}))).toEqual({ kind: 'forbidden' });
  });
  it('says busy for 503 DRAFT_BUSY, other server errors, a body it does not know, a network error and a timeout, without retrying', async () => {
    expect(await send(answer(503, { code: 'DRAFT_BUSY' }))).toEqual({ kind: 'busy' });
    expect(await send(answer(500, {}))).toEqual({ kind: 'busy' });
    expect(await send(answer(201, { draftId: 'x' }))).toEqual({ kind: 'busy' });
    expect(await send(answer(409, 'not json'))).toEqual({ kind: 'busy' });
    const down = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    expect(await send(down)).toEqual({ kind: 'busy' });
    expect(down).toHaveBeenCalledTimes(1);
    const slow = (_u: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));
    expect(await sendDraft('t', buildDraftBody(P, ready, 'Depot Bogor')!, { apiUrl: 'https://api.example.test', fetchImpl: slow as never, timeoutMs: 10 })).toEqual({ kind: 'busy' });
    expect(await sendDraft('t', buildDraftBody(P, ready, 'Depot Bogor')!, { apiUrl: '' })).toEqual({ kind: 'busy' });
  });
});

describe('readDraft', () => {
  const read = (fetchImpl: unknown) => readDraft('tok', P, { apiUrl: 'https://api.example.test', fetchImpl: fetchImpl as typeof fetch });
  it('reads the status of the draft for the prospect', async () => {
    const f = answer(200, { draftId: DRAFT, status: 'REJECTED', decisionNote: 'nama sudah dipakai', depotId: null, depotCode: null, updatedAt: '2026-12-22T00:00:00Z' });
    expect(await read(f)).toEqual({ kind: 'ok', draft: { draftId: DRAFT, status: 'REJECTED', decisionNote: 'nama sudah dipakai', depotId: null, depotCode: null } });
    expect((f.mock.calls[0] as unknown as [URL])[0].pathname).toBe(`/depot/api/v1/ai/drafts/depots/from-crm/${P}`);
  });
  it('reads an activated draft with its depot', async () => {
    expect(await read(answer(200, { draftId: DRAFT, status: 'ACTIVATED', decisionNote: null, depotId: DEPOT, depotCode: 'HM-014' }))).toMatchObject({ kind: 'ok', draft: { status: 'ACTIVATED', depotCode: 'HM-014', depotId: DEPOT } });
  });
  it('says none for a 404 and fails soft on everything else', async () => {
    expect(await read(answer(404, {}))).toEqual({ kind: 'none' });
    for (const f of [answer(500, {}), answer(403, {}), answer(200, 'junk'), answer(200, { draftId: DRAFT, status: 'WEIRD' }), answer(200, { status: 'DRAFT' })]) expect(await read(f)).toEqual({ kind: 'unavailable' });
    expect(await read(vi.fn(async () => { throw new TypeError('x'); }))).toEqual({ kind: 'unavailable' });
    expect(await readDraft('t', 'not-a-uuid', { apiUrl: 'https://api.example.test' })).toEqual({ kind: 'unavailable' });
  });
});
