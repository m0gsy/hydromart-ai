import { beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const CHAT = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';
const P = '6b6b6b6b-6b6b-4b6b-8b6b-6b6b6b6b6b6b';
const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';

const tx = vi.hoisted(() => ({
  waConversation: { findUnique: vi.fn(), updateMany: vi.fn() },
  waSalesState: { findUnique: vi.fn() },
  prospectPhone: { findFirst: vi.fn() },
  prospect: { findUnique: vi.fn() },
  waAudit: { create: vi.fn() },
  waSequenceCap: { upsert: vi.fn() },
}));
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: unknown, work: (t: typeof tx) => unknown) => work(tx) }));
const crm = vi.hoisted(() => ({ assignPic: vi.fn(), takeFromQueue: vi.fn() }));
vi.mock('@/lib/crm/service', () => crm);
const claim = vi.hoisted(() => vi.fn());
vi.mock('../cs', async (orig) => ({ ...(await orig<typeof import('../cs')>()), claim }));

import { waConfig } from '../config';
import { passChat, setSequenceCap, takeChat } from './inbox';

const cfg = waConfig({ WA3_ENABLED: 'true', WA3_ACCESS_TOKEN: 'A'.repeat(40), WA3_APP_SECRET: 's'.repeat(40), WA3_VERIFY_TOKEN: 'v'.repeat(40), WA3_PHONE_NUMBER_ID: '888999000', WA3_WABA_ID: '300400500', WA3_GRAPH_VERSION: 'v21.0', WA3_LEGAL_ENTITY_ID: ENTITY }, 'SALES');
if (!cfg.ready) throw new Error('config');
const d = { db: {} as never, cfg };
const ctx = { db: {} as never, legalEntityIds: [ENTITY], actor: ME };
const me = { id: ME, name: 'Ani', reply: true, manage: false };

beforeEach(() => {
  vi.clearAllMocks();
  tx.waSalesState.findUnique.mockResolvedValue({ prospectId: P });
  tx.waConversation.updateMany.mockResolvedValue({ count: 1 });
  tx.waConversation.findUnique.mockResolvedValue({ state: 'WITH_CS', assignedTo: ME, assignedName: 'Ani', contact: { phone: '6281200000001' } });
  tx.prospect.findUnique.mockResolvedValue({ picAccountId: OTHER });
  claim.mockResolvedValue({ ok: true, done: 'CLAIMED' });
});

describe('takeChat', () => {
  it('releases the chat back conditionally when the prospect cannot be taken, and says FAILED', async () => {
    crm.takeFromQueue.mockResolvedValue({ ok: false, error: 'FAILED' });
    expect(await takeChat(d, ctx, me, CHAT)).toEqual({ ok: false, error: 'FAILED' });
    expect(tx.waConversation.updateMany).toHaveBeenCalledWith({ where: { id: CHAT, state: 'WITH_CS', assignedTo: ME }, data: { state: 'WAITING_CS', assignedTo: null, assignedName: null } });
  });
  it('releases the chat when the prospect already has another PIC (PIC_OTHER), but keeps it when the PIC is the person', async () => {
    crm.takeFromQueue.mockResolvedValue({ ok: false, error: 'ALREADY_TAKEN' });
    expect(await takeChat(d, ctx, me, CHAT)).toEqual({ ok: false, error: 'PIC_OTHER' });
    expect(tx.waConversation.updateMany).toHaveBeenCalledTimes(1);
    tx.waConversation.updateMany.mockClear();
    tx.prospect.findUnique.mockResolvedValue({ picAccountId: ME });
    expect(await takeChat(d, ctx, me, CHAT)).toEqual({ ok: true, done: 'CLAIMED' });
    expect(tx.waConversation.updateMany).not.toHaveBeenCalled();
  });
  it('touches nothing when the claim itself lost', async () => {
    claim.mockResolvedValue({ ok: false, error: 'TAKEN' });
    expect(await takeChat(d, ctx, me, CHAT)).toEqual({ ok: false, error: 'TAKEN' });
    expect(crm.takeFromQueue).not.toHaveBeenCalled();
    expect(tx.waConversation.updateMany).not.toHaveBeenCalled();
  });
});

describe('passChat', () => {
  it('moves nothing when the chat changed between the read and the pass', async () => {
    tx.waConversation.updateMany.mockResolvedValue({ count: 0 });
    expect(await passChat(d, ctx, me, CHAT, OTHER, 'Rina')).toEqual({ ok: false, error: 'BAD_STATE' });
    expect(crm.assignPic).not.toHaveBeenCalled();
    expect(tx.waAudit.create).not.toHaveBeenCalled();
  });
  it('moves the chat first (conditionally, to WITH_CS for the target) and then the PIC', async () => {
    crm.assignPic.mockResolvedValue({ ok: true });
    expect(await passChat(d, ctx, me, CHAT, OTHER, 'Rina')).toEqual({ ok: true, done: 'PASSED' });
    expect(tx.waConversation.updateMany).toHaveBeenCalledWith({ where: { id: CHAT, state: 'WITH_CS', assignedTo: ME }, data: { state: 'WITH_CS', assignedTo: OTHER, assignedName: 'Rina' } });
    expect(tx.waAudit.create).toHaveBeenCalledTimes(1);
  });
  it('puts the chat back as it was when assignPic fails, and says FAILED', async () => {
    tx.waConversation.findUnique.mockResolvedValue({ state: 'WAITING_CS', assignedTo: null, assignedName: null, contact: { phone: '6281200000001' } });
    crm.assignPic.mockResolvedValue({ ok: false, error: 'FAILED' });
    expect(await passChat(d, ctx, me, CHAT, OTHER, 'Rina')).toEqual({ ok: false, error: 'FAILED' });
    expect(tx.waConversation.updateMany).toHaveBeenLastCalledWith({ where: { id: CHAT, state: 'WITH_CS', assignedTo: OTHER }, data: { state: 'WAITING_CS', assignedTo: null, assignedName: null } });
    expect(tx.waAudit.create).not.toHaveBeenCalled();
  });
});

describe('setSequenceCap', () => {
  const boss = { ...me, manage: true };
  it('saves a whole number, and refuses anything else, an unknown sequence, or a person without settings access', async () => {
    expect(await setSequenceCap(d, boss, 'FOLLOWUP', '120')).toEqual({ ok: true, done: 'CAP_SAVED' });
    expect(tx.waSequenceCap.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ line: 'SALES', sequence: 'FOLLOWUP', monthlyMessages: 120 }) }));
    tx.waSequenceCap.upsert.mockClear();
    for (const bad of ['x', '', '-1', '1.5', '12345678']) expect(await setSequenceCap(d, boss, 'FOLLOWUP', bad)).toEqual({ ok: false, error: 'BAD_INPUT' });
    expect(await setSequenceCap(d, boss, 'NOPE', '5')).toEqual({ ok: false, error: 'BAD_INPUT' });
    expect(await setSequenceCap(d, me, 'FOLLOWUP', '5')).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(tx.waSequenceCap.upsert).not.toHaveBeenCalled();
  });
});
