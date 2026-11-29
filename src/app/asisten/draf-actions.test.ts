import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const CHAT = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';
const DRAFT = '7b7b7b7b-7b7b-4b7b-8b7b-7b7b7b7b7b7b';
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
const tx = vi.hoisted(() => ({ $executeRaw: vi.fn(), assistDraft: { create: vi.fn(), updateMany: vi.fn() }, assistAttempt: { count: vi.fn(), create: vi.fn(), update: vi.fn() } }));
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: string[], work: (t: typeof tx) => unknown) => work(tx) }));
const crm = vi.hoisted(() => vi.fn());
vi.mock('@/lib/crm/access', async (orig) => ({ ...(await orig<typeof import('@/lib/crm/access')>()), crmAccess: (...a: unknown[]) => crm(...a) }));
const cs = vi.hoisted(() => vi.fn());
vi.mock('@/lib/wa/access', async (orig) => ({ ...(await orig<typeof import('@/lib/wa/access')>()), csAccess: (...a: unknown[]) => cs(...a) }));
const openThread = vi.hoisted(() => vi.fn());
vi.mock('@/lib/wa/cs', async (orig) => ({ ...(await orig<typeof import('@/lib/wa/cs')>()), openThread: (...a: unknown[]) => openThread(...a) }));
vi.mock('@/lib/wa/sales/inbox', async (orig) => ({ ...(await orig<typeof import('@/lib/wa/sales/inbox')>()), chatFacts: vi.fn(async () => ({ prospectName: 'Budi Santoso' })) }));
vi.mock('./draf-facts', () => ({ liveFacts: vi.fn(async () => [{ id: 'c1' }]) }));
const run = vi.hoisted(() => vi.fn());
vi.mock('@/lib/assist/run', () => ({ runAssist: (...a: unknown[]) => run(...a) }));

const actions = await import('./draf-actions');

const LINE = { ACCESS_TOKEN: 'A'.repeat(40), APP_SECRET: 's'.repeat(40), VERIFY_TOKEN: 'v'.repeat(40), PHONE_NUMBER_ID: '888999000', WABA_ID: '300400500', GRAPH_VERSION: 'v21.0' };
const READY: Record<string, string> = {
  ASSIST_ENABLED: 'true',
  ASSIST_NOTICE_OK: 'true',
  SITE_URL: 'https://hydromart.id',
  ...Object.fromEntries(Object.entries(LINE).flatMap(([k, v]) => [[`WA2_${k}`, v], [`WA3_${k}`, v]])),
  WA2_ENABLED: 'true',
  WA3_ENABLED: 'true',
  WA2_LEGAL_ENTITY_ID: '9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a',
  WA3_LEGAL_ENTITY_ID: ENTITY,
};
const full = { kind: 'full', settings: false, legalEntities: [{ id: ENTITY, name: 'PT' }] };
const message = (over: Record<string, unknown>) => ({ id: 'm', direction: 'IN', sender: 'CUSTOMER', senderAccount: null, kind: 'TEXT', body: 'Halo', status: 'RECEIVED', errorCode: null, createdAt: new Date(), ...over });
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const go = async (p: Promise<void>) => (await p.then(() => 'no redirect', (e: Error) => e.message)).replace(/^REDIRECT /, '');
const sales = (over: Record<string, string> = {}) => form({ id: CHAT, audience: 'SALES', kind: 'FAQ', ...over });

beforeEach(() => {
  vi.clearAllMocks();
  for (const [k, v] of Object.entries(READY)) vi.stubEnv(k, v);
  crm.mockResolvedValue(full);
  cs.mockResolvedValue({ kind: 'ok', read: true, reply: true, manage: false, accountId: ME, role: 'CUSTOMER_SERVICE', name: 'Rina CS' });
  openThread.mockResolvedValue({ profileName: 'Budi', state: 'WITH_CS', assignedTo: ME, messages: [message({})] });
  tx.assistAttempt.count.mockResolvedValue(0);
  tx.assistAttempt.create.mockResolvedValue({ id: 'attempt-1' });
  run.mockResolvedValue({ ok: true, text: 'Halo [NAMA].', citedClaimIds: ['c1'], model: 'claude-haiku-5-5', costMicroIdr: 1n });
});

describe('the file of actions', () => {
  it('exports only async functions: SWC refuses anything else in a use server file', () => {
    const source = readFileSync(new URL('./draf-actions.ts', import.meta.url), 'utf8');
    const exported = source.split(String.fromCharCode(10)).filter((l) => l.startsWith('export '));
    expect(exported).toHaveLength(4);
    expect(exported.filter((l) => !/^export async function /.test(l))).toEqual([]);
  });
});

describe('the gate', () => {
  it('is a 404 unless both assist switches are set, before anyone is asked about', async () => {
    for (const name of ['ASSIST_ENABLED', 'ASSIST_NOTICE_OK']) {
      vi.stubEnv(name, '');
      for (const act of [actions.assistAction, actions.useDraftAction, actions.discardDraftAction]) await expect(act(sales({ draft: DRAFT }))).rejects.toThrow('NOT_FOUND');
      vi.stubEnv(name, 'true');
    }
    expect(crm).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
  it('is a 404 while the line is off, and refuses anyone without the line access', async () => {
    vi.stubEnv('WA3_ENABLED', '');
    await expect(actions.assistAction(sales())).rejects.toThrow('NOT_FOUND');
    vi.stubEnv('WA3_ENABLED', 'true');
    crm.mockResolvedValue({ kind: 'aggregate', legalEntities: full.legalEntities });
    expect(await go(actions.assistAction(sales()))).toBe(`/calon-mitra/wa/${CHAT}?ai=NOT_ALLOWED`);
    cs.mockResolvedValue({ kind: 'ok', read: true, reply: false, manage: false, accountId: ME, role: 'CUSTOMER_SERVICE', name: 'x' });
    expect(await go(actions.assistAction(form({ id: CHAT, audience: 'CS', kind: 'FAQ' })))).toBe(`/cs/${CHAT}?ai=NOT_ALLOWED`);
    expect(run).not.toHaveBeenCalled();
  });
  it('refuses a Sales person on an entity they do not hold, and a bad id, without a read', async () => {
    crm.mockResolvedValue({ ...full, legalEntities: [{ id: '4a2e3d5c-9c8b-4e71-8f32-6d5c4b3a2918', name: 'PT Operator' }] });
    expect(await go(actions.assistAction(sales()))).toBe(`/calon-mitra/wa/${CHAT}?ai=NOT_ALLOWED`);
    crm.mockResolvedValue(full);
    expect(await go(actions.assistAction(sales({ id: 'zzz' })))).toBe('/calon-mitra/wa?ai=NOT_FOUND');
    expect(openThread).not.toHaveBeenCalled();
  });
});

describe('a draft request', () => {
  it('needs openThread for that conversation: a chat of the other line is not found and nothing leaves', async () => {
    openThread.mockResolvedValue(null);
    expect(await go(actions.assistAction(sales()))).toBe(`/calon-mitra/wa/${CHAT}?ai=NOT_FOUND`);
    expect(await go(actions.assistAction(form({ id: CHAT, audience: 'CS', kind: 'SUMMARY' })))).toBe(`/cs/${CHAT}?ai=NOT_FOUND`);
    expect(run).not.toHaveBeenCalled();
    expect(openThread.mock.calls[0]![0]).toMatchObject({ cfg: { legalEntityId: ENTITY } });
    expect(openThread.mock.calls[1]![0]).toMatchObject({ cfg: { legalEntityId: READY.WA2_LEGAL_ENTITY_ID } });
  });
  it('refuses an unknown kind, and a Sales-only draft on the CS line', async () => {
    expect(await go(actions.assistAction(sales({ kind: 'NOPE' })))).toBe(`/calon-mitra/wa/${CHAT}?ai=BAD_INPUT`);
    for (const kind of ['REPLY', 'QUALIFY', 'DM', 'PROPOSAL']) expect(await go(actions.assistAction(form({ id: CHAT, audience: 'CS', kind })))).toBe(`/cs/${CHAT}?ai=BAD_INPUT`);
    expect(run).not.toHaveBeenCalled();
  });
  it('stops at 30 drafts per person per hour and at one per conversation per 20 seconds, before any call', async () => {
    tx.assistAttempt.count.mockResolvedValueOnce(30).mockResolvedValueOnce(0);
    expect(await go(actions.assistAction(sales()))).toBe(`/calon-mitra/wa/${CHAT}?ai=LIMIT_PERSON`);
    tx.assistAttempt.count.mockResolvedValueOnce(29).mockResolvedValueOnce(1);
    expect(await go(actions.assistAction(sales()))).toBe(`/calon-mitra/wa/${CHAT}?ai=LIMIT_CHAT`);
    expect(run).not.toHaveBeenCalled();
    const [byPerson, byChat] = tx.assistAttempt.count.mock.calls.slice(-2).map((c) => c[0].where);
    expect(byPerson).toMatchObject({ requestedBy: ME });
    expect(byChat).toMatchObject({ conversationId: CHAT });
  });
  it('hands the door only text of this chat with the names to hide, stores the draft with its placeholders and sends nothing', async () => {
    openThread.mockResolvedValue({
      profileName: 'Budi',
      state: 'WITH_CS',
      assignedTo: ME,
      messages: [message({ body: 'Halo' }), message({ sender: 'SYSTEM', body: 'sistem' }), message({ kind: 'UNSUPPORTED', body: null }), message({ kind: 'INTERACTIVE', body: null }), message({ sender: 'CS', direction: 'OUT', body: 'Selamat siang' })],
    });
    expect(await go(actions.assistAction(sales({ kind: 'REPLY' })))).toBe(`/calon-mitra/wa/${CHAT}?ai=DONE`);
    const req = run.mock.calls[0]![1];
    expect(req).toMatchObject({ audience: 'SALES', kind: 'REPLY', entityId: ENTITY, actor: { id: ME, role: 'SALES' }, siteHosts: ['hydromart.id'] });
    expect(req.thread).toEqual([{ from: 'CUSTOMER', text: 'Halo', id: 'm' }, { from: 'STAFF', text: 'Selamat siang', id: 'm' }]);
    expect(req.names).toEqual(['Budi', 'Budi Santoso', expect.stringMatching(/^Sales /)]);
    expect(tx.assistDraft.create.mock.calls[0]![0].data).toMatchObject({ legalEntityId: ENTITY, conversationId: CHAT, kind: 'REPLY', channel: 'WA3', body: 'Halo [NAMA].', citedClaimIds: ['c1'], requestedBy: ME });
  });
  it('files a CS draft on number 2 as the signed-in CS person', async () => {
    expect(await go(actions.assistAction(form({ id: CHAT, audience: 'CS', kind: 'FAQ' })))).toBe(`/cs/${CHAT}?ai=DONE`);
    expect(run.mock.calls[0]![1]).toMatchObject({ audience: 'CS', actor: { id: ME, role: 'CUSTOMER_SERVICE' } });
    expect(tx.assistDraft.create.mock.calls[0]![0].data).toMatchObject({ channel: 'WA2', kind: 'FAQ' });
  });
  it('records every attempt before the call under the person lock, and settles it with the outcome, failed ones included', async () => {
    run.mockResolvedValueOnce({ ok: false, reason: 'NUMBER' });
    await go(actions.assistAction(sales()));
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.assistAttempt.create.mock.calls[0]![0].data).toEqual({ legalEntityId: ENTITY, conversationId: CHAT, requestedBy: ME, kind: 'FAQ' });
    expect(tx.assistAttempt.update).toHaveBeenCalledWith({ where: { id: 'attempt-1' }, data: { outcome: 'NUMBER' } });
    run.mockRejectedValueOnce(new Error('boom'));
    await go(actions.assistAction(sales()));
    expect(tx.assistAttempt.update).toHaveBeenLastCalledWith({ where: { id: 'attempt-1' }, data: { outcome: 'ERROR' } });
    await go(actions.assistAction(sales()));
    expect(tx.assistAttempt.update).toHaveBeenLastCalledWith({ where: { id: 'attempt-1' }, data: { outcome: 'DONE' } });
  });
  it('sends the text of a chat only for the person holding it or a manager of the line', async () => {
    openThread.mockResolvedValue({ profileName: 'Budi', state: 'WITH_CS', assignedTo: 'someone-else', messages: [message({})] });
    expect(await go(actions.assistAction(sales()))).toBe(`/calon-mitra/wa/${CHAT}?ai=NOT_ALLOWED`);
    expect(await go(actions.assistAction(form({ id: CHAT, audience: 'CS', kind: 'FAQ' })))).toBe(`/cs/${CHAT}?ai=NOT_ALLOWED`);
    expect(run).not.toHaveBeenCalled();
    expect(tx.assistAttempt.create).not.toHaveBeenCalled();
    cs.mockResolvedValue({ kind: 'ok', read: true, reply: true, manage: true, accountId: ME, role: 'HEAD_OFFICE', name: 'Kepala' });
    expect(await go(actions.assistAction(form({ id: CHAT, audience: 'CS', kind: 'FAQ' })))).toBe(`/cs/${CHAT}?ai=DONE`);
    crm.mockResolvedValue({ ...full, settings: true });
    expect(await go(actions.assistAction(sales()))).toBe(`/calon-mitra/wa/${CHAT}?ai=DONE`);
  });
  it('stores nothing when the door refuses: no claim match, no data permission, a failed check', async () => {
    for (const reason of ['NO_MATCH', 'PERSONAL_DATA', 'NUMBER', 'CAPPED_AGENT']) {
      run.mockResolvedValueOnce({ ok: false, reason });
      expect(await go(actions.assistAction(sales()))).toBe(`/calon-mitra/wa/${CHAT}?ai=${reason}`);
    }
    expect(tx.assistDraft.create).not.toHaveBeenCalled();
  });
});

describe('Pakai and Buang', () => {
  it('Pakai marks only the own live FAQ or REPLY draft of this chat used, and sends the person back with it', async () => {
    tx.assistDraft.updateMany.mockResolvedValue({ count: 1 });
    expect(await go(actions.useDraftAction(sales({ draft: DRAFT })))).toBe(`/calon-mitra/wa/${CHAT}?isi=${DRAFT}`);
    expect(tx.assistDraft.updateMany.mock.calls[0]![0].where).toEqual({ id: DRAFT, conversationId: CHAT, requestedBy: ME, discardedAt: null, kind: { in: ['FAQ', 'REPLY', 'PROPOSAL'] } });
    tx.assistDraft.updateMany.mockResolvedValue({ count: 0 });
    expect(await go(actions.useDraftAction(sales({ draft: DRAFT })))).toBe(`/calon-mitra/wa/${CHAT}?ai=NOT_FOUND`);
    expect(await go(actions.useDraftAction(sales({ draft: 'x' })))).toBe(`/calon-mitra/wa/${CHAT}?ai=NOT_FOUND`);
  });
  it('Buang hides the own draft and nothing else', async () => {
    tx.assistDraft.updateMany.mockResolvedValue({ count: 1 });
    expect(await go(actions.discardDraftAction(form({ id: CHAT, audience: 'CS', draft: DRAFT })))).toBe(`/cs/${CHAT}`);
    expect(tx.assistDraft.updateMany.mock.calls[0]![0]).toMatchObject({ where: { id: DRAFT, conversationId: CHAT, requestedBy: ME, discardedAt: null }, data: { discardedAt: expect.any(Date) } });
  });
});
