import { beforeEach, describe, expect, it, vi } from 'vitest';

// AI-27 PR-C: the Sales-only actions (saran isian, balasan DM, ringkasan pengantar) and accepting a suggestion.
const ME = '11111111-1111-4111-8111-111111111111';
const CHAT = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';
const SUG = '6c6c6c6c-6c6c-4c6c-8c6c-6c6c6c6c6c6c';
const PROSPECT = '7d7d7d7d-7d7d-4d7d-8d7d-7d7d7d7d7d7d';
const QUOTE = '8e8e8e8e-8e8e-4e8e-8e8e-8e8e8e8e8e8e';
const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'MARKETING', depotId: null, exp: 0, token: 'jwt' })) }));
vi.mock('@/lib/db', () => ({ prisma: { tag: 'db' } }));
const tx = vi.hoisted(() => ({
  $executeRaw: vi.fn(),
  assistDraft: { create: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  assistAttempt: { count: vi.fn(), create: vi.fn(), update: vi.fn() },
  assistSuggestion: { findFirst: vi.fn(), delete: vi.fn(), count: vi.fn() },
  waSalesState: { findUnique: vi.fn() },
  quote: { findFirst: vi.fn() },
}));
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: string[], work: (t: typeof tx) => unknown) => work(tx) }));
vi.mock('@/lib/crm/access', async (orig) => ({ ...(await orig<typeof import('@/lib/crm/access')>()), crmAccess: vi.fn(async () => ({ kind: 'full', settings: false, legalEntities: [{ id: ENTITY, name: 'PT' }] })) }));
const openThread = vi.hoisted(() => vi.fn());
vi.mock('@/lib/wa/cs', async (orig) => ({ ...(await orig<typeof import('@/lib/wa/cs')>()), openThread: (...a: unknown[]) => openThread(...a) }));
const facts = vi.hoisted(() => vi.fn());
vi.mock('@/lib/wa/sales/inbox', async (orig) => ({ ...(await orig<typeof import('@/lib/wa/sales/inbox')>()), chatFacts: (...a: unknown[]) => facts(...a) }));
vi.mock('./draf-facts', () => ({ liveFacts: vi.fn(async () => []) }));
const run = vi.hoisted(() => vi.fn());
vi.mock('@/lib/assist/run', () => ({ runAssist: (...a: unknown[]) => run(...a) }));
const apply = vi.hoisted(() => vi.fn());
vi.mock('@/lib/crm/service', () => ({ applySuggestedField: (...a: unknown[]) => apply(...a) }));

const actions = await import('./draf-actions');

const LINE = { ACCESS_TOKEN: 'A'.repeat(40), APP_SECRET: 's'.repeat(40), VERIFY_TOKEN: 'v'.repeat(40), PHONE_NUMBER_ID: '888999000', WABA_ID: '300400500', GRAPH_VERSION: 'v21.0' };
const READY: Record<string, string> = {
  ASSIST_ENABLED: 'true',
  ASSIST_NOTICE_OK: 'true',
  SITE_URL: 'https://hydromart.id',
  ...Object.fromEntries(Object.entries(LINE).map(([k, v]) => [`WA3_${k}`, v])),
  WA3_ENABLED: 'true',
  WA3_LEGAL_ENTITY_ID: ENTITY,
};
const message = (over: Record<string, unknown>) => ({ id: 'm1', direction: 'IN', sender: 'CUSTOMER', senderAccount: null, kind: 'TEXT', body: 'Modal saya tiga ratus juta', status: 'RECEIVED', errorCode: null, createdAt: new Date(), ...over });
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ id: CHAT, audience: 'SALES', ...fields })) f.set(k, v);
  return f;
};
const go = async (p: Promise<void>) => (await p.then(() => 'no redirect', (e: Error) => e.message)).replace(/^REDIRECT /, '');
const PATH = `/calon-mitra/wa/${CHAT}`;

beforeEach(() => {
  vi.clearAllMocks();
  for (const [k, v] of Object.entries(READY)) vi.stubEnv(k, v);
  openThread.mockResolvedValue({ profileName: 'Budi', state: 'WITH_CS', assignedTo: ME, messages: [message({})] });
  facts.mockResolvedValue({ prospectId: PROSPECT, prospectName: 'Budi Santoso' });
  tx.assistAttempt.count.mockResolvedValue(0);
  tx.assistAttempt.create.mockResolvedValue({ id: 'attempt-1' });
  run.mockResolvedValue({ ok: true, text: '', citedClaimIds: [], model: 'claude-haiku-5-5', costMicroIdr: 1n, suggestions: [{ field: 'capitalRange', value: 'R250_500M', evidenceMessageId: 'm1' }] });
  apply.mockResolvedValue({ ok: true });
});

describe('saran isian (QUALIFY)', () => {
  it('stores the suggestions as closed values with a fixed line of labels, never the model text', async () => {
    expect(await go(actions.assistAction(form({ kind: 'QUALIFY' })))).toBe(`${PATH}?ai=DONE`);
    expect(run.mock.calls[0]![1]).toMatchObject({ kind: 'QUALIFY', audience: 'SALES' });
    const data = tx.assistDraft.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ kind: 'QUALIFY', channel: 'WA3', body: 'Kisaran modal: Rp250 juta sampai Rp500 juta' });
    expect(data.suggestions.create).toEqual([{ legalEntityId: ENTITY, field: 'capitalRange', value: 'R250_500M', evidenceMessageId: 'm1' }]);
  });
  it('drops a value the Prisma enum does not take, and stores nothing when none is left', async () => {
    run.mockResolvedValue({ ok: true, text: '', citedClaimIds: [], model: 'm', costMicroIdr: 1n, suggestions: [{ field: 'capitalRange', value: 'RICH', evidenceMessageId: null }, { field: 'stage', value: 'WON', evidenceMessageId: null }] });
    expect(await go(actions.assistAction(form({ kind: 'QUALIFY' })))).toBe(`${PATH}?ai=NO_SOURCE`);
    expect(tx.assistDraft.create).not.toHaveBeenCalled();
    expect(tx.assistAttempt.update).toHaveBeenCalledWith({ where: { id: 'attempt-1' }, data: { outcome: 'NO_SOURCE' } });
  });
  it('needs a prospect for the chat, and takes no slot and calls no door without one', async () => {
    facts.mockResolvedValue({ prospectId: null, prospectName: null });
    expect(await go(actions.assistAction(form({ kind: 'QUALIFY' })))).toBe(`${PATH}?ai=NO_PROSPECT`);
    expect(tx.assistAttempt.create).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
  it('keeps the same limits and the holder-or-manager rule', async () => {
    tx.assistAttempt.count.mockResolvedValueOnce(30).mockResolvedValueOnce(0);
    expect(await go(actions.assistAction(form({ kind: 'QUALIFY' })))).toBe(`${PATH}?ai=LIMIT_PERSON`);
    openThread.mockResolvedValue({ profileName: 'Budi', state: 'WITH_CS', assignedTo: 'someone-else', messages: [message({})] });
    expect(await go(actions.assistAction(form({ kind: 'QUALIFY' })))).toBe(`${PATH}?ai=NOT_ALLOWED`);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('accepting a suggestion', () => {
  const found = { field: 'capitalRange', value: 'R250_500M', draftId: 'd1' };
  it('writes the one field as the person through the prospect path, then takes the suggestion away', async () => {
    tx.assistSuggestion.findFirst.mockResolvedValue(found);
    tx.assistSuggestion.count.mockResolvedValue(0);
    expect(await go(actions.acceptSuggestionAction(form({ suggestion: SUG })))).toBe(`${PATH}?ai=DONE`);
    expect(apply).toHaveBeenCalledWith({ db: { tag: 'db' }, legalEntityIds: [ENTITY], actor: ME }, PROSPECT, found);
    expect(tx.assistSuggestion.findFirst.mock.calls[0]![0].where).toMatchObject({ id: SUG, draft: { conversationId: CHAT, requestedBy: ME, discardedAt: null, kind: 'QUALIFY' } });
    expect(tx.assistSuggestion.delete).toHaveBeenCalledWith({ where: { id: SUG } });
    expect(tx.assistDraft.deleteMany).toHaveBeenCalledWith({ where: { id: 'd1' } });
  });
  it('never writes a value outside the suggestable set, a missing suggestion, or for someone who may not ask', async () => {
    tx.assistSuggestion.findFirst.mockResolvedValue({ field: 'capitalRange', value: 'UNKNOWN', draftId: 'd1' });
    expect(await go(actions.acceptSuggestionAction(form({ suggestion: SUG })))).toBe(`${PATH}?ai=NOT_FOUND`);
    tx.assistSuggestion.findFirst.mockResolvedValue({ field: 'scoreValue', value: '99', draftId: 'd1' });
    expect(await go(actions.acceptSuggestionAction(form({ suggestion: SUG })))).toBe(`${PATH}?ai=NOT_FOUND`);
    tx.assistSuggestion.findFirst.mockResolvedValue(null);
    expect(await go(actions.acceptSuggestionAction(form({ suggestion: SUG })))).toBe(`${PATH}?ai=NOT_FOUND`);
    expect(await go(actions.acceptSuggestionAction(form({ suggestion: 'x' })))).toBe(`${PATH}?ai=NOT_FOUND`);
    openThread.mockResolvedValue({ profileName: 'Budi', state: 'WITH_CS', assignedTo: 'someone-else', messages: [] });
    expect(await go(actions.acceptSuggestionAction(form({ suggestion: SUG })))).toBe(`${PATH}?ai=NOT_ALLOWED`);
    expect(apply).not.toHaveBeenCalled();
  });
  it('keeps the suggestion when the prospect is closed, and says so', async () => {
    tx.assistSuggestion.findFirst.mockResolvedValue(found);
    apply.mockResolvedValue({ ok: false, error: 'PROSPECT_CLOSED' });
    expect(await go(actions.acceptSuggestionAction(form({ suggestion: SUG })))).toBe(`${PATH}?ai=PROSPECT_CLOSED`);
    expect(tx.assistSuggestion.delete).not.toHaveBeenCalled();
  });
});

describe('balasan DM and ringkasan pengantar', () => {
  it('DM hands the door the flow step and the channel, and is stored as a REPLY', async () => {
    tx.waSalesState.findUnique.mockResolvedValue({ step: 'LOCATION' });
    run.mockResolvedValue({ ok: true, text: 'Halo [NAMA].', citedClaimIds: ['c1'], model: 'm', costMicroIdr: 1n });
    expect(await go(actions.assistAction(form({ kind: 'DM' })))).toBe(`${PATH}?ai=DONE`);
    expect(run.mock.calls[0]![1]).toMatchObject({ kind: 'DM', flowStep: 'LOCATION', channel: 'WA3' });
    expect(tx.assistDraft.create.mock.calls[0]![0].data).toMatchObject({ kind: 'REPLY', channel: 'WA3', body: 'Halo [NAMA].' });
  });
  it('PROPOSAL hands the door the claim words of the newest SENT quote only, and stores the draft against that quote', async () => {
    tx.quote.findFirst.mockResolvedValue({ id: QUOTE, snapshot: [{ type: 'HEADING', text: 'Judul' }, { type: 'CLAIM', text: 'Biaya Rp150.000.000.' }, { type: 'FIGURE', text: 'Bagi hasil 12,5%.' }, { type: 'CLAIM' }] });
    run.mockResolvedValue({ ok: true, text: 'Ringkasan.', citedClaimIds: [], model: 'm', costMicroIdr: 1n });
    expect(await go(actions.assistAction(form({ kind: 'PROPOSAL' })))).toBe(`${PATH}?ai=DONE`);
    expect(tx.quote.findFirst.mock.calls[0]![0].where).toEqual({ prospectId: PROSPECT, status: 'SENT' });
    expect(run.mock.calls[0]![1]).toMatchObject({ kind: 'PROPOSAL', quoteTexts: ['Biaya Rp150.000.000.', 'Bagi hasil 12,5%.'] });
    expect(tx.assistDraft.create.mock.calls[0]![0].data).toMatchObject({ kind: 'PROPOSAL', quoteId: QUOTE, body: 'Ringkasan.' });
  });
  it('PROPOSAL says there is no quote before any slot is taken', async () => {
    tx.quote.findFirst.mockResolvedValue(null);
    expect(await go(actions.assistAction(form({ kind: 'PROPOSAL' })))).toBe(`${PATH}?ai=NO_QUOTE`);
    facts.mockResolvedValue({ prospectId: null, prospectName: null });
    expect(await go(actions.assistAction(form({ kind: 'PROPOSAL' })))).toBe(`${PATH}?ai=NO_PROSPECT`);
    expect(tx.assistAttempt.create).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
});
