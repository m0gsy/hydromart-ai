import { beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const Q = '7c7c7c7c-7c7c-4c7c-8c7c-7c7c7c7c7c7c';
const P = '6b6b6b6b-6b6b-4b6b-8b6b-6b6b6b6b6b6b';
const CHAT = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';
const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';

const tx = vi.hoisted(() => ({
  quote: { findUnique: vi.fn(), update: vi.fn() },
  prospectPhone: { findFirst: vi.fn() },
  waConversation: { findFirst: vi.fn() },
  $queryRaw: vi.fn(),
}));
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: unknown, work: (t: typeof tx) => unknown) => work(tx) }));
const crm = vi.hoisted(() => ({ lockProspect: vi.fn(), history: vi.fn() }));
vi.mock('@/lib/crm/service', () => crm);
const send = vi.hoisted(() => ({ queueOutbound: vi.fn(), deliver: vi.fn() }));
vi.mock('../send', () => send);
const optout = vi.hoisted(() => ({ ledgerOf: vi.fn() }));
vi.mock('../optout-sync', () => optout);
const gate = vi.hoisted(() => ({ automatedHistory: vi.fn(), lockLine: vi.fn() }));
vi.mock('./gate', async (orig) => ({ ...(await orig<typeof import('./gate')>()), ...gate }));

import { waConfig } from '../config';
import { quoteWaOff, sendQuoteWa } from './docs';

const cfg = waConfig({ WA3_ENABLED: 'true', WA3_ACCESS_TOKEN: 'A'.repeat(40), WA3_APP_SECRET: 's'.repeat(40), WA3_VERIFY_TOKEN: 'v'.repeat(40), WA3_PHONE_NUMBER_ID: '888999000', WA3_WABA_ID: '300400500', WA3_GRAPH_VERSION: 'v21.0', WA3_LEGAL_ENTITY_ID: ENTITY }, 'SALES');
if (!cfg.ready) throw new Error('config');
const deps = { db: {} as never, cfg };
const env = { QUOTES_ENABLED: 'true', QUOTE_WA_ENABLED: 'true', WA3_ENABLED: 'true', DOC_LINKS_MODE: 'on', DOC_LINK_SECRET: 'k'.repeat(40), AI_WEB_URL: 'https://ai.example.test' };
// Wednesday 2 Dec 2026, 10:00 WIB: inside the sending hours.
const noon = new Date('2026-12-02T03:00:00Z');
const ctx = (now = noon) => ({ db: {} as never, legalEntityIds: [ENTITY], actor: ME, now });

const chat = (windowUntil: Date, extra = {}) => ({ id: CHAT, windowUntil, contact: { id: 'c1' }, salesState: { automationPaused: false, consentDataAt: noon, ...extra } });
const open = new Date(noon.getTime() + 5.5 * 3_600_000);
const closed = new Date(noon.getTime() - 5.5 * 3_600_000);
const quoteRow = (row: Record<string, unknown>) => async (a: { select: Record<string, boolean> }) =>
  a.select.prospectId ? { prospectId: P } : { status: 'SENT', linkVersion: 1, validUntil: '2026-12-10', snapshotSha256: 'a'.repeat(64), ...row };

beforeEach(() => {
  vi.clearAllMocks();
  crm.lockProspect.mockResolvedValue({ id: P, legalEntityId: ENTITY, stage: 'PRESENTATION' });
  tx.quote.findUnique.mockImplementation(quoteRow({}));
  tx.prospectPhone.findFirst.mockResolvedValue({ e164: '+6281200000001' });
  tx.waConversation.findFirst.mockResolvedValue(chat(closed));
  optout.ledgerOf.mockResolvedValue({ UTILITY: true, MARKETING: true });
  gate.automatedHistory.mockResolvedValue({ sentAt: [], unansweredTemplates: 0 });
  send.queueOutbound.mockResolvedValue({ ok: true, messageId: 'm1' });
  send.deliver.mockResolvedValue('SENT');
});

describe('quoteWaOff', () => {
  it('needs QUOTE_WA_ENABLED, QUOTES_ENABLED, WA3_ENABLED and a ready link mode', () => {
    expect(quoteWaOff(env)).toBeNull();
    for (const k of ['QUOTES_ENABLED', 'QUOTE_WA_ENABLED', 'WA3_ENABLED', 'DOC_LINKS_MODE', 'DOC_LINK_SECRET']) expect(quoteWaOff({ ...env, [k]: '' })).toBe('WA_OFF');
  });
});

describe('sendQuoteWa', () => {
  it('sends the MARKETING template outside the window: link and last day as the two parameters, counted by the gate (sequence QUOTE)', async () => {
    expect(await sendQuoteWa(deps, ctx(), Q, env)).toEqual({ ok: true, via: 'TEMPLATE', messageId: 'm1' });
    const [, out, outer] = send.queueOutbound.mock.calls[0]!;
    expect(out).toMatchObject({ conversationId: CHAT, kind: 'TEMPLATE', template: 'sales_penawaran', sequence: 'QUOTE', sender: 'CS', senderAccount: ME });
    expect(out.params[0]).toMatch(new RegExp(`^https://ai\\.example\\.test/dok/p/${Q}\\.`));
    expect(out.params[1]).toBe('Kamis, 10 Desember 2026');
    expect(outer).toBe(tx);
    expect(tx.quote.update).toHaveBeenCalledWith({ where: { id: Q }, data: { sentVia: 'WHATSAPP' } });
    expect(crm.history).toHaveBeenCalledWith(tx, expect.anything(), 'QUOTE', ME, { note: `${Q.slice(0, 8)} WA diantrekan ${'a'.repeat(12)}` }, noon);
    expect(send.deliver).toHaveBeenCalledWith(expect.anything(), 'm1');
  });
  it('sends plain text with the link inside the 24 hour window, and needs no Boleh there', async () => {
    tx.waConversation.findFirst.mockResolvedValue(chat(open));
    optout.ledgerOf.mockResolvedValue({});
    expect(await sendQuoteWa(deps, ctx(), Q, env)).toMatchObject({ ok: true, via: 'TEXT' });
    expect(send.queueOutbound.mock.calls[0]![1]).toMatchObject({ kind: 'TEXT', text: expect.stringContaining('/dok/p/') });
  });
  it('refuses a template without the MARKETING Boleh', async () => {
    optout.ledgerOf.mockResolvedValue({ UTILITY: true });
    expect(await sendQuoteWa(deps, ctx(), Q, env)).toEqual({ ok: false, error: 'WA_NO_OPTIN' });
    expect(send.queueOutbound).not.toHaveBeenCalled();
  });
  it('refuses after STOP, for a closed stage and without the data consent', async () => {
    optout.ledgerOf.mockResolvedValue({ MARKETING: false });
    expect(await sendQuoteWa(deps, ctx(), Q, env)).toEqual({ ok: false, error: 'WA_STOP' });
    optout.ledgerOf.mockResolvedValue({ MARKETING: true });
    crm.lockProspect.mockResolvedValue({ id: P, legalEntityId: ENTITY, stage: 'LOST' });
    expect(await sendQuoteWa(deps, ctx(), Q, env)).toEqual({ ok: false, error: 'WA_STOP' });
    crm.lockProspect.mockResolvedValue({ id: P, legalEntityId: ENTITY, stage: 'PRESENTATION' });
    tx.waConversation.findFirst.mockResolvedValue(chat(closed, { consentDataAt: null }));
    expect(await sendQuoteWa(deps, ctx(), Q, env)).toEqual({ ok: false, error: 'WA_NO_OPTIN' });
    expect(send.queueOutbound).not.toHaveBeenCalled();
  });
  it('refuses a quote that is not SENT, or past its last day', async () => {
    for (const row of [{ status: 'DRAFT' }, { status: 'ACCEPTED' }, { status: 'WITHDRAWN' }, { validUntil: '2026-12-01' }]) {
      tx.quote.findUnique.mockImplementation(quoteRow(row));
      expect(await sendQuoteWa(deps, ctx(), Q, env)).toEqual({ ok: false, error: 'WRONG_STATE' });
    }
    expect(send.queueOutbound).not.toHaveBeenCalled();
  });
  it('refuses with the links or the WhatsApp switch off, without touching the database', async () => {
    expect(await sendQuoteWa(deps, ctx(), Q, { ...env, DOC_LINKS_MODE: '' })).toEqual({ ok: false, error: 'WA_OFF' });
    expect(await sendQuoteWa(deps, ctx(), Q, { ...env, QUOTE_WA_ENABLED: '' })).toEqual({ ok: false, error: 'WA_OFF' });
    expect(tx.quote.findUnique).not.toHaveBeenCalled();
  });
  it('waits outside the sending hours and says when (Sunday -> Monday 08:00 WIB; 21:00 -> next 08:00)', async () => {
    expect(await sendQuoteWa(deps, ctx(new Date('2026-12-06T04:00:00Z')), Q, env)).toEqual({ ok: false, error: 'WA_WAIT', until: new Date('2026-12-07T01:00:00Z') });
    expect(await sendQuoteWa(deps, ctx(new Date('2026-12-02T14:00:00Z')), Q, env)).toEqual({ ok: false, error: 'WA_WAIT', until: new Date('2026-12-03T01:00:00Z') });
    expect(send.queueOutbound).not.toHaveBeenCalled();
  });
  it('waits for the 1 per 24 hours limit', async () => {
    const last = new Date(noon.getTime() - 3_600_000);
    gate.automatedHistory.mockResolvedValue({ sentAt: [last], unansweredTemplates: 0 });
    expect(await sendQuoteWa(deps, ctx(), Q, env)).toEqual({ ok: false, error: 'WA_WAIT', until: new Date(last.getTime() + 24 * 3_600_000) });
  });
  it('refuses when there is no chat, no consented number, or the queue says no (cap, template not approved)', async () => {
    tx.waConversation.findFirst.mockResolvedValue(null);
    expect(await sendQuoteWa(deps, ctx(), Q, env)).toEqual({ ok: false, error: 'WA_NO_CHAT' });
    tx.prospectPhone.findFirst.mockResolvedValue(null);
    expect(await sendQuoteWa(deps, ctx(), Q, env)).toEqual({ ok: false, error: 'WA_NO_CHAT' });
    tx.prospectPhone.findFirst.mockResolvedValue({ e164: '+6281200000001' });
    tx.waConversation.findFirst.mockResolvedValue(chat(closed));
    send.queueOutbound.mockResolvedValue({ ok: false, refusal: 'CAP' });
    expect(await sendQuoteWa(deps, ctx(), Q, env)).toEqual({ ok: false, error: 'WA_REFUSED' });
    send.queueOutbound.mockResolvedValue({ ok: false, refusal: 'TEMPLATE_NOT_APPROVED' });
    expect(await sendQuoteWa(deps, ctx(), Q, env)).toEqual({ ok: false, error: 'WA_REFUSED' });
    expect(tx.quote.update).not.toHaveBeenCalled();
    expect(crm.history).not.toHaveBeenCalled();
    expect(send.deliver).not.toHaveBeenCalled();
  });
});
