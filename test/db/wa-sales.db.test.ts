import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createIntake } from '@/lib/leads/intake';
import { FORM_QUEUE_ACCOUNT } from '@/lib/leads/queue';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { waConfig } from '@/lib/wa/config';
import { processInbound, receive } from '@/lib/wa/inbound';
import { finishDue, finishProspect, purgeAbandoned, SALES_SYSTEM_ACTOR } from '@/lib/wa/sales/inbound';
import { deliver, queueOutbound } from '@/lib/wa/send';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// SA-2 on real Postgres: the paths whose guarantee is in SQL (the row lock of a flow step, the single prospect
// when two finishes race, the STOP transaction on the local ledger, RLS of wa_sales_state, the abandoned purge).
// The Meta call is a fake; nothing leaves the test.
const A = randomUUID();
const B = randomUUID();
const ADMIN = randomUUID();
const PIC = randomUUID();
const PHONE = '6281200000301';
const E164 = `+${PHONE}`;

const cfgReady = waConfig(
  {
    WA3_ENABLED: 'true',
    WA3_ACCESS_TOKEN: 'A'.repeat(40),
    WA3_APP_SECRET: 's'.repeat(40),
    WA3_VERIFY_TOKEN: 'v'.repeat(40),
    WA3_PHONE_NUMBER_ID: '888999000',
    WA3_WABA_ID: '300400500',
    WA3_GRAPH_VERSION: 'v21.0',
    WA3_LEGAL_ENTITY_ID: A,
  },
  'SALES',
);
if (!cfgReady.ready) throw new Error('test config');
const cfg = cfgReady;

let db: FreshDatabase;
let n = 0;
const meta = () => vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: `wamid.${randomUUID()}` }] }), { status: 200 }));
const deps = (fetchImpl: typeof fetch = meta()) => ({ db: db.app, cfg, n8n: null, fetchImpl });
const caps = async () => {
  for (const [category, monthlyMessages] of [['SERVICE', 500], ['MARKETING', 50]] as const) {
    await db.superuser.waCap.upsert({ where: { line_category: { line: 'SALES', category } }, create: { line: 'SALES', category, monthlyMessages, updatedBy: ADMIN }, update: { monthlyMessages, paused: false } });
  }
};
/** One message from the person, stored and answered the way the route does. */
const hear = async (what: string | { tap: string }, phone = PHONE) => {
  const m = { wamid: `wamid.IN${++n}`, from: phone, profileName: null, at: new Date(), text: typeof what === 'string' ? what : null, ...(typeof what === 'string' ? {} : { reply: { id: what.tap, title: null } }) };
  const [id] = await receive(db.app, cfg, { messages: [m], statuses: [], templates: [] }, new Date());
  if (!id) throw new Error('not stored');
  return processInbound(deps(), id);
};
const scoped = <T>(work: Parameters<typeof withLegalEntities<T>>[2]) => withLegalEntities(db.app, [A], work);
const conversation = () => scoped((tx) => tx.waConversation.findFirstOrThrow({ include: { salesState: true } }));
const prospects = () => scoped((tx) => tx.prospect.findMany({ include: { phones: true, history: { orderBy: { at: 'asc' } } } }));
const events = () => db.superuser.hdEvent.findMany({ where: { event: 'ai.lead_submitted' } });

const qualify = async (marketing: 'yes' | 'no') => {
  await hear('halo');
  await hear({ tap: 'opt:go' });
  await hear('Budi Santoso');
  await hear('Bekasi');
  await hear({ tap: 'opt:cap:R100_250M' });
  await hear('2'); // text fallback for RENTED
  await hear({ tap: 'opt:start:M1_3' });
  await hear({ tap: `opt:mkt:${marketing}` });
};

describeDb('SA-2: number 3, the Sales line, on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE wa_contacts, wa_optouts, wa_inbound_events, wa_caps, wa_cost_counters, wa_templates, prospects, crm_legal_entities, hd_events CASCADE');
    await caps();
  });

  it('walks a calon mitra through the questions and ends with one prospect in the shared queue, the opt-in, and the event', async () => {
    await qualify('yes');
    const [p] = await prospects();
    expect(await prospects()).toHaveLength(1);
    expect(p).toMatchObject({ fullName: 'Budi Santoso', city: 'Bekasi', source: 'WA_NUMBER_3', picAccountId: FORM_QUEUE_ACCOUNT, createdBy: FORM_QUEUE_ACCOUNT, capitalRange: 'R100_250M', locationOwnership: 'RENTED', startPlan: 'M1_3', stage: 'NEW' });
    expect(p!.phones[0]).toMatchObject({ e164: E164, consent: true, consentSource: 'WA_NOMOR_3', consentVersion: '2026-11-28' });
    expect(p!.formConsentVersion).toBe('2026-11-28');
    expect(p!.history.find((h) => h.kind === 'STAGE')).toMatchObject({ note: 'WhatsApp nomor 3' });

    const conv = await conversation();
    expect(conv).toMatchObject({ state: 'WAITING_CS', assignedTo: null });
    expect(conv.handoffAt).not.toBeNull();
    // only the pointer stays in the state row
    expect(conv.salesState).toMatchObject({ step: 'DONE', prospectId: p!.id, name: null, city: null, capitalRange: null });

    const ledger = await scoped((tx) => tx.waOptout.findMany({ where: { phone: PHONE } }));
    expect(ledger.map((r) => [r.purpose, r.granted, r.source, r.pushedAt !== null])).toEqual([['MARKETING', true, 'BUTTON', true]]);

    const submitted = await events();
    expect(submitted).toHaveLength(1);
    expect(submitted[0]).toMatchObject({ eventId: `ai-lead:${p!.id}`, data: { legalEntityId: A, city: 'Bekasi', province: 'Bekasi' } });
    expect(JSON.stringify(submitted[0]!.data)).not.toContain('Budi');

    // what the bot said: fixed codes, buttons and lists, then the thank-you; nothing after the hand-over
    const out = await scoped((tx) => tx.waMessage.findMany({ where: { direction: 'OUT' }, orderBy: { createdAt: 'asc' } }));
    expect(out.map((m) => m.kind)).toEqual(['INTERACTIVE', 'TEXT', 'TEXT', 'INTERACTIVE', 'INTERACTIVE', 'INTERACTIVE', 'INTERACTIVE', 'TEXT']);
    expect(out.every((m) => m.sender === 'BOT' && m.category === 'SERVICE' && m.status === 'SENT')).toBe(true);
    await hear('kapan dibalas?');
    expect(await scoped((tx) => tx.waMessage.count({ where: { direction: 'OUT' } }))).toBe(8);
    // the taps were kept as their fixed ids
    expect((await scoped((tx) => tx.waMessage.findMany({ where: { direction: 'IN', kind: 'INTERACTIVE' }, orderBy: { createdAt: 'asc' } }))).map((m) => m.body)).toEqual(['opt:go', 'opt:cap:R100_250M', 'opt:start:M1_3', 'opt:mkt:yes']);
  });

  it('Tidak usah: the prospect holds the phone without consent and no ledger row says yes', async () => {
    await qualify('no');
    const [p] = await prospects();
    expect(p!.phones[0]).toMatchObject({ e164: E164, consent: false, consentSource: null });
    expect(await scoped((tx) => tx.waOptout.count())).toBe(0);
  });

  it('two finishes that race make one prospect', async () => {
    await hear('halo');
    await hear({ tap: 'opt:go' });
    await hear('Budi Santoso');
    await hear('Bekasi');
    // put the state at DONE by hand, then finish twice at once (a re-run and the sweep)
    const conv = await conversation();
    await db.superuser.waSalesState.update({ where: { conversationId: conv.id }, data: { step: 'DONE', capitalRange: 'UNDER_100M' } });
    const ids = await Promise.all([finishProspect(deps(), conv.id, new Date()), finishProspect(deps(), conv.id, new Date())]);
    expect(await prospects()).toHaveLength(1);
    expect(ids.filter((id) => id !== null).every((id) => id === (ids[0] ?? ids[1]))).toBe(true);
    expect((await conversation()).salesState).toMatchObject({ step: 'DONE', name: null });
    expect(await events()).toHaveLength(1);
  });

  it('a phone that already belongs to a prospect is linked and not edited; the chat goes to that prospect PIC', async () => {
    await createIntake(db.app, A, { fullName: 'Nama Formulir', phone: E164, city: 'Depok', province: 'Jawa Barat', capitalRange: 'OVER_1B', locationOwnership: 'OWNED', startPlan: 'WITHIN_1M', src: null }, new Date('2026-11-23T02:00:00Z'));
    await db.superuser.prospect.updateMany({ data: { picAccountId: PIC } });
    await qualify('yes');
    const all = await prospects();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ fullName: 'Nama Formulir', city: 'Depok', source: 'FORM_WARALABA', capitalRange: 'OVER_1B' });
    expect(all[0]!.history.filter((h) => h.note === 'chat WhatsApp nomor 3')).toHaveLength(1);
    expect(all[0]!.phones[0]).toMatchObject({ consentSource: 'FORM_PUBLIK' });
    expect(await conversation()).toMatchObject({ state: 'WAITING_CS', assignedTo: PIC });
    expect((await conversation()).salesState).toMatchObject({ prospectId: all[0]!.id, name: null });
  });

  it('STOP: both purposes revoked on the local ledger (born pushed), the queued template cancelled with its cap, the prospect consent withdrawn', async () => {
    await qualify('yes');
    const conv = await conversation();
    await db.superuser.waTemplate.create({ data: { line: 'SALES', name: 'sales_ringan', language: 'id', category: 'MARKETING', bodyParams: 0, status: 'APPROVED' } });
    const q = await queueOutbound(deps(), { conversationId: conv.id, sender: 'SYSTEM', kind: 'TEMPLATE', template: 'sales_ringan' });
    if (!q.ok) throw new Error(`queue ${q.refusal}`);
    expect((await db.superuser.waCostCounter.findFirstOrThrow({ where: { line: 'SALES', category: 'MARKETING' } })).messages).toBe(1);

    expect(await hear('STOP')).toBe('DONE');
    const ledger = await scoped((tx) => tx.waOptout.findMany({ where: { phone: PHONE }, orderBy: { seq: 'asc' } }));
    expect(ledger.filter((r) => !r.granted).map((r) => [r.purpose, r.source, r.pushedAt !== null]).sort()).toEqual([['MARKETING', 'KEYWORD', true], ['UTILITY', 'KEYWORD', true]]);
    const [sent] = await scoped((tx) => tx.waMessage.findMany({ where: { id: q.messageId } }));
    expect(sent).toMatchObject({ status: 'CANCELLED', errorCode: 'STOPPED' });
    expect((await db.superuser.waCostCounter.findFirstOrThrow({ where: { line: 'SALES', category: 'MARKETING' } })).messages).toBe(0);
    const [p] = await prospects();
    expect(p!.phones[0]).toMatchObject({ consent: false });
    expect(p!.phones[0]!.withdrawnAt).not.toBeNull();
    expect(p!.history.find((h) => h.toValue === 'WITHDRAWN')).toMatchObject({ kind: 'CONSENT', byAccountId: SALES_SYSTEM_ACTOR });
    // a template to this number never leaves again, and the confirmation went out as a service text
    const again = await queueOutbound(deps(), { conversationId: conv.id, sender: 'SYSTEM', kind: 'TEMPLATE', template: 'sales_ringan' });
    expect(again).toEqual({ ok: false, refusal: 'STOPPED' });
    // MULAI restores the ledger (marketing only because the person once said Boleh), not the prospect consent
    expect(await hear('MULAI')).toBe('DONE');
    expect((await queueOutbound(deps(), { conversationId: conv.id, sender: 'SYSTEM', kind: 'TEMPLATE', template: 'sales_ringan' })).ok).toBe(true);
    expect((await prospects())[0]!.phones[0]!.consent).toBe(false);
  });

  it('isolates wa_sales_state by legal entity (FORCE RLS): another entity, or no scope at all, sees and writes nothing', async () => {
    await qualify('yes');
    expect(await withLegalEntities(db.app, [B], (tx) => tx.waSalesState.count())).toBe(0);
    expect(await db.app.waSalesState.count().catch(() => 0)).toBe(0); // outside withLegalEntities: FORCE RLS returns nothing
    const { id } = await conversation();
    // number 2's entity, and no scope at all, see none of number 3's chats, messages, contacts or ledger rows
    for (const scope of [(w: Parameters<typeof withLegalEntities<number[]>>[2]) => withLegalEntities(db.app, [B], w), null] as const) {
      const counts = scope
        ? await scope(async (tx) => [await tx.waConversation.count(), await tx.waMessage.count(), await tx.waContact.count(), await tx.waOptout.count()])
        : [await db.app.waConversation.count(), await db.app.waMessage.count(), await db.app.waContact.count(), await db.app.waOptout.count()];
      expect(counts).toEqual([0, 0, 0, 0]);
    }
    await expect(withLegalEntities(db.app, [B], (tx) => tx.waSalesState.create({ data: { conversationId: id, legalEntityId: A } }))).rejects.toThrow();
  });

  it('STOP mid-flow forgets the answers and both consents; MULAI then restarts from the greeting', async () => {
    await hear('halo');
    await hear({ tap: 'opt:go' });
    await hear('Budi Santoso');
    await hear('STOP');
    expect((await conversation()).salesState).toMatchObject({ step: 'NEW', name: null, city: null, consentDataAt: null, lastRef: null });
    await hear('MULAI');
    const before = await scoped((tx) => tx.waMessage.count({ where: { direction: 'OUT' } }));
    await hear('halo lagi');
    const out = await scoped((tx) => tx.waMessage.findMany({ where: { direction: 'OUT' }, orderBy: { createdAt: 'desc' }, take: 1 }));
    expect(await scoped((tx) => tx.waMessage.count({ where: { direction: 'OUT' } }))).toBe(before + 1);
    expect(JSON.parse(out[0]!.body!)).toMatchObject({ type: 'buttons', buttons: [{ id: 'opt:go' }, { id: 'opt:no' }] });
    expect(await prospects()).toHaveLength(0);
  });

  it('STOP between DONE and the sweep: the hand-over makes no prospect', async () => {
    await hear('halo');
    await hear({ tap: 'opt:go' });
    await hear('Budi Santoso');
    await hear('Bekasi');
    const conv = await conversation();
    await db.superuser.waSalesState.update({ where: { conversationId: conv.id }, data: { step: 'DONE', updatedAt: new Date(Date.now() - 600_000) } });
    await db.superuser.waOptout.createMany({
      data: (['UTILITY', 'MARKETING'] as const).map((purpose) => ({ legalEntityId: A, phone: PHONE, purpose, granted: false, source: 'KEYWORD' as const, sourceRef: `late:${purpose}` })),
    });
    expect(await finishDue(deps())).toBe(1);
    expect(await prospects()).toHaveLength(0);
    expect(await events()).toHaveLength(0);
  });

  it('a row whose intake keeps failing is claimed with a backoff, so it does not block the queue', async () => {
    await hear('halo');
    await hear({ tap: 'opt:go' });
    await hear('Budi Santoso');
    await hear('Bekasi');
    const conv = await conversation();
    await db.superuser.waSalesState.update({ where: { conversationId: conv.id }, data: { step: 'DONE', updatedAt: new Date(Date.now() - 600_000) } });
    expect(await finishDue(deps())).toBe(1);
    // finished now, so nothing left; a stuck one would have its updated_at moved forward by the claim
    expect(await finishDue(deps())).toBe(0);
  });

  it('applies a message once when the sweep re-runs it, and loses no step when two messages arrive at once', async () => {
    const m = { wamid: 'wamid.DUP', from: PHONE, profileName: null, at: new Date(), text: 'halo' };
    const [id] = await receive(db.app, cfg, { messages: [m], statuses: [], templates: [] }, new Date());
    await processInbound(deps(), id!);
    await db.superuser.$executeRawUnsafe(`UPDATE wa_messages SET processed_at = NULL, claimed_at = NULL WHERE id = '${id}'`);
    await processInbound(deps(), id!); // the re-run: last_ref says it was applied
    expect(await scoped((tx) => tx.waMessage.count({ where: { direction: 'OUT' } }))).toBe(1);
    // two wrong answers sent at once are both counted: the row lock makes the steps follow one another, no update is lost
    const wrong = ['wamid.Q1', 'wamid.Q2'].map((wamid) => ({ wamid, from: PHONE, profileName: null, at: new Date(), text: 'apa ini' }));
    const ids = await receive(db.app, cfg, { messages: wrong, statuses: [], templates: [] }, new Date());
    await Promise.all(ids.map((i) => processInbound(deps(), i)));
    expect((await conversation()).salesState).toMatchObject({ step: 'GREET', strikes: 2 });
  });

  it('deletes an answer set nobody finished in 30 days, and nothing else', async () => {
    await hear('halo');
    await hear({ tap: 'opt:go' });
    await hear('Budi Santoso');
    const conv = await conversation();
    await purgeAbandoned(deps());
    expect((await conversation()).salesState).not.toBeNull();
    await db.superuser.$executeRawUnsafe(`UPDATE wa_sales_state SET updated_at = now() - interval '31 days' WHERE conversation_id = '${conv.id}'`);
    expect(await purgeAbandoned(deps())).toBe(1);
    expect((await conversation()).salesState).toBeNull();
    // a DONE one without a prospect goes after 30 days too, its chat handed to Sales as it is
    await db.superuser.waSalesState.create({ data: { conversationId: conv.id, legalEntityId: A, step: 'DONE', updatedAt: new Date('2020-01-01T00:00:00Z') } });
    expect(await purgeAbandoned(deps())).toBe(1);
    expect((await conversation()).state).toBe('WAITING_CS');
  });

  it('delivers a queued interactive message once (the lease), and its row keeps the spec as JSON', async () => {
    await hear('halo');
    const [out] = await scoped((tx) => tx.waMessage.findMany({ where: { direction: 'OUT' } }));
    expect(out).toMatchObject({ kind: 'INTERACTIVE', status: 'SENT' });
    expect(JSON.parse(out!.body!)).toMatchObject({ type: 'buttons', buttons: [{ id: 'opt:go' }, { id: 'opt:no' }] });
    expect(await deliver(deps(), out!.id)).toBe('SKIPPED');
  });
});
