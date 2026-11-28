import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetMachineToken } from '@/lib/agents/machine';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { waConfig } from '@/lib/wa/config';
import { COPY } from '@/lib/wa/copy';
import { processInbound, receive } from '@/lib/wa/inbound';
import { pullPeer } from '@/lib/wa/optout-sync';
import { deliver, queueOutbound } from '@/lib/wa/send';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-10 PR-2 on real Postgres: the paths whose guarantee is in SQL (the cap, the window, the lease, the STOP
// transaction, the pull dedupe). The Meta call and hydromart-digital are fakes; nothing leaves the test.
const A = randomUUID();
const ADMIN = randomUUID();
const DAY = 86_400_000;
const PHONE = '6281200000101';

const cfgReady = waConfig({
  WA2_ENABLED: 'true',
  WA2_ACCESS_TOKEN: 'A'.repeat(40),
  WA2_APP_SECRET: 's'.repeat(40),
  WA2_VERIFY_TOKEN: 'v'.repeat(40),
  WA2_PHONE_NUMBER_ID: '555666777',
  WA2_WABA_ID: '100200300',
  WA2_GRAPH_VERSION: 'v21.0',
  WA2_LEGAL_ENTITY_ID: A,
});
if (!cfgReady.ready) throw new Error('test config');
const cfg = cfgReady;

let db: FreshDatabase;
const meta = () => vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: `wamid.${randomUUID()}` }] }), { status: 200 }));
const deps = (fetchImpl: typeof fetch = meta()) => ({ db: db.app, cfg, n8n: null, fetchImpl });
const caps = async (service: number, utility = 50) => {
  for (const [category, monthlyMessages] of [['SERVICE', service], ['UTILITY', utility]] as const) {
    await db.superuser.waCap.upsert({ where: { line_category: { line: 'CS', category } }, create: { category, monthlyMessages, updatedBy: ADMIN }, update: { monthlyMessages, paused: false } });
  }
};
const fresh = () => db.superuser.waSyncState.upsert({ where: { peer: 'HD_OPTOUTS' }, create: { peer: 'HD_OPTOUTS', lastOkAt: new Date() }, update: { lastOkAt: new Date() } });
const chat = async (windowUntil = new Date(Date.now() + DAY)) => {
  const contact = await withLegalEntities(db.app, [A], (tx) => tx.waContact.create({ data: { legalEntityId: A, phone: PHONE } }));
  return withLegalEntities(db.app, [A], (tx) => tx.waConversation.create({ data: { legalEntityId: A, contactId: contact.id, windowUntil } }));
};
const rows = (where: Record<string, unknown>) => withLegalEntities(db.app, [A], (tx) => tx.waMessage.findMany({ where, orderBy: { createdAt: 'asc' } }));

describeDb('number 2: the sender and the bot on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE wa_contacts, wa_optouts, wa_inbound_events, wa_caps, wa_cost_counters, wa_sync_state, wa_templates CASCADE');
    await db.superuser.waTemplate.create({ data: { name: 'cs_lanjutan', language: 'id', category: 'UTILITY', bodyParams: 0, status: 'APPROVED' } });
    await caps(100);
    await fresh();
  });

  it('lets 20 parallel texts take exactly 5 of a cap of 5, and cancels the rest', async () => {
    await caps(5);
    const c = await chat();
    const out = await Promise.all(Array.from({ length: 20 }, () => queueOutbound(deps(), { conversationId: c.id, sender: 'BOT', kind: 'TEXT', text: 'halo' })));
    expect(out.filter((o) => o.ok)).toHaveLength(5);
    expect(await rows({ status: 'QUEUED' })).toHaveLength(5);
    expect((await rows({ status: 'CANCELLED', errorCode: 'CAP' })).length).toBe(15);
  });

  it('writes no free text after the window closed (the insert itself finds no row)', async () => {
    const c = await chat(new Date(Date.now() - 1000));
    expect(await queueOutbound(deps(), { conversationId: c.id, sender: 'CS', kind: 'TEXT', text: 'halo' })).toEqual({ ok: false, refusal: 'WINDOW_CLOSED' });
    expect(await rows({})).toHaveLength(0);
  });

  it('sends a queued text once, and a second worker holding no lease sends nothing more', async () => {
    const c = await chat();
    const q = await queueOutbound(deps(), { conversationId: c.id, sender: 'BOT', kind: 'TEXT', text: 'halo' });
    if (!q.ok) throw new Error('queue');
    const f = meta();
    expect(await Promise.all([deliver(deps(f), q.messageId), deliver(deps(f), q.messageId)])).toEqual(expect.arrayContaining(['SENT', 'SKIPPED']));
    expect(f).toHaveBeenCalledTimes(1);
    const [m] = await rows({ id: q.messageId });
    expect(m).toMatchObject({ status: 'SENT', attempts: 1 });
    expect(m?.metaMessageId).toMatch(/^wamid\./);
  });

  it('cancels a queued template when a STOP lands between queueing and the call, and Meta is never called', async () => {
    const c = await chat();
    const q = await queueOutbound(deps(), { conversationId: c.id, sender: 'CS', kind: 'TEMPLATE', template: 'cs_lanjutan' });
    if (!q.ok) throw new Error('queue');
    await db.superuser.waOptout.create({ data: { legalEntityId: A, phone: PHONE, purpose: 'UTILITY', granted: false, source: 'KEYWORD', sourceRef: 'race:UTILITY' } });
    const f = meta();
    expect(await deliver(deps(f), q.messageId)).toBe('CANCELLED');
    expect(f).not.toHaveBeenCalled();
    const counter = await db.superuser.waCostCounter.findFirst({ where: { category: 'UTILITY' } });
    expect(counter?.messages).toBe(0);
  });

  it('answers STOP in one transaction: the ledger, the cancelled template with its cap, the confirmation, and replays are no-ops', async () => {
    const c = await chat();
    const q = await queueOutbound(deps(), { conversationId: c.id, sender: 'CS', kind: 'TEMPLATE', template: 'cs_lanjutan' });
    if (!q.ok) throw new Error('queue');
    const body = { messages: [{ wamid: 'wamid.STOP1', from: PHONE, profileName: null, at: new Date(), text: 'stop' }], statuses: [], templates: [] };
    const [id] = await receive(db.app, cfg, body, new Date());
    expect(id).toBeTruthy();
    expect(await receive(db.app, cfg, body, new Date())).toEqual([]); // Meta's retry of the same wamid
    expect(await processInbound(deps(), id!)).toBe('DONE');
    expect(await processInbound(deps(), id!)).toBe('SKIPPED');

    const ledger = await withLegalEntities(db.app, [A], (tx) => tx.waOptout.findMany({ where: { phone: PHONE }, orderBy: { seq: 'asc' } }));
    expect(ledger.map((r) => [r.purpose, r.granted, r.source, r.pushedAt !== null])).toEqual([
      ['UTILITY', false, 'KEYWORD', true],
      ['MARKETING', false, 'KEYWORD', false],
    ]);
    expect((await rows({ id: q.messageId }))[0]).toMatchObject({ status: 'CANCELLED', errorCode: 'STOPPED' });
    expect((await db.superuser.waCostCounter.findFirst({ where: { category: 'UTILITY' } }))?.messages).toBe(0);
    const replies = await rows({ direction: 'OUT', sender: 'BOT' });
    expect(replies.map((r) => [r.body, r.status])).toEqual([[COPY.stopped, 'SENT']]);
  });

  it('opens a new conversation once the old one is closed, and keeps one open per number', async () => {
    const c = await chat();
    const msg = (wamid: string) => ({ messages: [{ wamid, from: PHONE, profileName: null, at: new Date(), text: 'halo' }], statuses: [], templates: [] });
    await receive(db.app, cfg, msg('wamid.C1'), new Date());
    await withLegalEntities(db.app, [A], (tx) => tx.waConversation.update({ where: { id: c.id }, data: { state: 'CLOSED', closedAt: new Date(), closeReason: 'RESOLVED' } }));
    await receive(db.app, cfg, msg('wamid.C2'), new Date());
    const all = await withLegalEntities(db.app, [A], (tx) => tx.waConversation.findMany({ where: { contact: { phone: PHONE } } }));
    expect(all.filter((x) => x.state !== 'CLOSED')).toHaveLength(1);
    expect(all).toHaveLength(2);
  });

  describe('the STOP list pull', () => {
    const env = { HYDROMART_API_URL: 'https://api.example', HYDROMART_MACHINE_ID: 'machine-1', HYDROMART_MACHINE_SECRET: 'secret-0000000000000000000000000000' };
    const item = (n: number) => ({ id: randomUUID(), seq: n, phone: PHONE, purpose: 'MARKETING', granted: false, source: 'APP', recordedAt: new Date().toISOString() });
    const peer = (pages: { items: unknown[]; nextAfter: number }[]) => {
      let i = 0;
      return vi.fn(async (input: Parameters<typeof fetch>[0]) =>
        String(input).endsWith('/machine/token')
          ? new Response(JSON.stringify({ tokenType: 'Bearer', accessToken: 'a'.repeat(40), expiresIn: 900 }), { status: 200 })
          : new Response(JSON.stringify(pages[Math.min(i++, pages.length - 1)]), { status: 200 }),
      ) as unknown as typeof fetch;
    };
    beforeEach(() => forgetMachineToken());

    it('stores each item once across overlapping reads, keeps the cursor forward, and stamps the clock templates depend on', async () => {
      const [a, b, c] = [item(1500), item(1600), item(1700)];
      await db.superuser.waSyncState.upsert({ where: { peer: 'HD_OPTOUTS' }, create: { peer: 'HD_OPTOUTS', afterSeq: 1600n }, update: { afterSeq: 1600n, lastOkAt: null } });
      const ctx = (pages: { items: unknown[]; nextAfter: number }[]) => ({ db: db.app, cfg, env, fetchImpl: peer(pages) });
      expect(await pullPeer(ctx([{ items: [a, b], nextAfter: 1600 }]))).toBe(2);
      expect(await pullPeer(ctx([{ items: [a, b, c], nextAfter: 1700 }]))).toBe(1);
      const stored = await withLegalEntities(db.app, [A], (tx) => tx.waOptout.findMany({ where: { source: 'HD_SYNC' } }));
      expect(stored).toHaveLength(3);
      expect(stored.every((r) => r.pushedAt !== null)).toBe(true);
      const state = await db.superuser.waSyncState.findUnique({ where: { peer: 'HD_OPTOUTS' } });
      expect(state?.afterSeq).toBe(1700n);
      expect(state?.lastOkAt).not.toBeNull();
    });

    it('makes a stale peer list refuse a template (fail closed) and a fresh one accept it', async () => {
      const c = await chat();
      await db.superuser.waSyncState.update({ where: { peer: 'HD_OPTOUTS' }, data: { lastOkAt: new Date(Date.now() - 10 * 60_000) } });
      expect(await queueOutbound(deps(), { conversationId: c.id, sender: 'CS', kind: 'TEMPLATE', template: 'cs_lanjutan' })).toEqual({ ok: false, refusal: 'PEER_STOP_UNKNOWN' });
      await fresh();
      expect((await queueOutbound(deps(), { conversationId: c.id, sender: 'CS', kind: 'TEMPLATE', template: 'cs_lanjutan' })).ok).toBe(true);
    });
  });
});
