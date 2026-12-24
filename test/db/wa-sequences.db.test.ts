import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createIntake } from '@/lib/leads/intake';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { waConfig } from '@/lib/wa/config';
import { queueOutbound } from '@/lib/wa/send';
import { pauseRuns, runSequences, stopRuns } from '@/lib/wa/sales/sequences';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// SA-5 on real Postgres: the guarantees that live in SQL (RLS of the runs, one ACTIVE run per chat and sequence,
// the lease so two ticks never send twice, the per-sequence cap under the advisory lock, STOP / Sales-reply / Closing
// stops, the sending hours). Meta is a fake. Times: the tick runs on an injected clock (Wed 2 Dec 2026, 10:00 WIB);
// messages take the database clock for created_at, which only ever lands later than the injected clock or far before the 30 days.
const A = randomUUID();
const B = randomUUID();
const ADMIN = randomUUID();
const WED = new Date('2026-12-02T03:00:00Z'); // 10:00 WIB
const HOUR = 3_600_000;
const ENV = { SALES_SEQUENCES_ENABLED: 'true' };

const base = { ACCESS_TOKEN: 'A'.repeat(40), APP_SECRET: 's'.repeat(40), VERIFY_TOKEN: 'v'.repeat(40), PHONE_NUMBER_ID: '555666777', WABA_ID: '100200300', GRAPH_VERSION: 'v21.0' };
const sales = waConfig({ WA3_ENABLED: 'true', ...Object.fromEntries(Object.entries(base).map(([k, v]) => [`WA3_${k}`, v])), WA3_LEGAL_ENTITY_ID: A, WA2_LEGAL_ENTITY_ID: B }, 'SALES');
if (!sales.ready) throw new Error('test config');

let db: FreshDatabase;
let n = 0;
const meta = () => vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: `wamid.${randomUUID()}` }] }), { status: 200 }));
const deps = (now: Date, fetchImpl: typeof fetch = meta()) => ({ db: db.app, cfg: sales, now: () => now, fetchImpl });
const scoped = <T>(work: Parameters<typeof withLegalEntities<T>>[2]) => withLegalEntities(db.app, [A], work);

/** A calon mitra who wrote 25 hours before WED (window closed, so a template is what goes) and said Lanjut and Boleh. */
const lead = async (phone: string, over: { boleh?: boolean; stage?: 'NEW' | 'WON' } = {}) => {
  const heard = new Date(WED.getTime() - 25 * HOUR);
  const contact = await scoped((tx) => tx.waContact.create({ data: { legalEntityId: A, phone, lastInboundAt: heard }, select: { id: true } }));
  const conversation = await scoped((tx) =>
    tx.waConversation.create({ data: { legalEntityId: A, contactId: contact.id, state: 'WAITING_CS', handoffAt: heard, windowUntil: new Date(heard.getTime() + 24 * HOUR) }, select: { id: true } }),
  );
  const r = await createIntake(
    db.app,
    A,
    { fullName: 'Budi Santoso', phone: `+${phone}`, city: 'Bekasi', province: 'Jawa Barat', capitalRange: 'UNKNOWN', locationOwnership: 'UNKNOWN', startPlan: 'UNDECIDED', src: null },
    heard,
    { source: 'WA_NUMBER_3', consent: null, formConsentVersion: '2026-11-28', formConsentAt: heard, createNote: 'WhatsApp nomor 3', repeatNote: 'chat WhatsApp nomor 3' },
  );
  await db.superuser.prospect.update({ where: { id: r.prospectId! }, data: { createdAt: heard, ...(over.stage ? { stage: over.stage } : {}) } });
  await scoped((tx) => tx.waSalesState.create({ data: { conversationId: conversation.id, legalEntityId: A, step: 'DONE', consentDataAt: heard, prospectId: r.prospectId } }));
  if (over.boleh !== false) await scoped((tx) => tx.waOptout.create({ data: { legalEntityId: A, phone, purpose: 'MARKETING', granted: true, source: 'BUTTON', sourceRef: `t${++n}`, pushedAt: heard } }));
  return { conversationId: conversation.id, prospectId: r.prospectId!, phone };
};
const caps = async (sequenceCap = 5, marketingCap = 50) => {
  await db.superuser.waCap.upsert({ where: { line_category: { line: 'SALES', category: 'MARKETING' } }, create: { line: 'SALES', category: 'MARKETING', monthlyMessages: marketingCap, updatedBy: ADMIN }, update: { monthlyMessages: marketingCap, paused: false } });
  await db.superuser.waSequenceCap.upsert({ where: { line_sequence: { line: 'SALES', sequence: 'FOLLOWUP' } }, create: { line: 'SALES', sequence: 'FOLLOWUP', monthlyMessages: sequenceCap, updatedBy: ADMIN }, update: { monthlyMessages: sequenceCap, paused: false } });
};
const runs = () => db.superuser.waSequenceRun.findMany({ orderBy: { startedAt: 'asc' } });
const out = () => db.superuser.waMessage.findMany({ where: { direction: 'OUT' }, orderBy: { createdAt: 'asc' } });

describeDb('SA-5: the automatic sequences of number 3 on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE wa_contacts, wa_optouts, wa_caps, wa_cost_counters, wa_templates, wa_sequence_caps, prospects, crm_legal_entities, hd_events CASCADE');
    await db.superuser.waTemplate.create({ data: { line: 'SALES', name: 'sales_ringan', language: 'id', category: 'MARKETING', bodyParams: 0, status: 'APPROVED' } });
  });

  it('is off without SALES_SEQUENCES_ENABLED, and without a cap row for the sequence (fail closed): nothing starts, nothing is sent', async () => {
    await lead('6281200000501');
    await caps();
    expect(await runSequences(deps(WED), {})).toEqual({ started: 0, ended: 0, sent: 0, waited: 0 });
    await db.superuser.waSequenceCap.deleteMany();
    expect((await runSequences(deps(WED), ENV)).started).toBe(0);
    expect(await runs()).toHaveLength(0);
    expect(await out()).toHaveLength(0);
  });

  it('starts FOLLOWUP for a chat the person began, sends the template once, schedules day 3, and not twice in 24 hours', async () => {
    const lead1 = await lead('6281200000502');
    await caps();
    const fetchImpl = meta();
    const result = await runSequences(deps(WED, fetchImpl), ENV);
    expect(result).toMatchObject({ started: 1, sent: 1 });
    const [run] = await runs();
    expect(run).toMatchObject({ conversationId: lead1.conversationId, sequence: 'FOLLOWUP', step: 1, state: 'ACTIVE' });
    expect(run!.nextDueAt).toEqual(new Date(run!.anchorAt.getTime() + 3 * 24 * HOUR));
    const [message] = await out();
    expect(message).toMatchObject({ kind: 'TEMPLATE', sequence: 'FOLLOWUP', category: 'MARKETING', status: 'SENT' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    // The same tick again, and a tick an hour later: the run is not due and the 24-hour limit holds.
    expect((await runSequences(deps(WED, fetchImpl), ENV)).sent).toBe(0);
    expect((await runSequences(deps(new Date(WED.getTime() + HOUR), fetchImpl), ENV)).sent).toBe(0);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('two ticks at once send once (the lease)', async () => {
    await lead('6281200000503');
    await caps();
    const fetchImpl = meta();
    await Promise.all([runSequences(deps(WED, fetchImpl), ENV), runSequences(deps(WED, fetchImpl), ENV)]);
    expect(await out()).toHaveLength(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('never exceeds the sequence cap, however many chats are due', async () => {
    for (let i = 0; i < 4; i++) await lead(`628120000060${i}`);
    await caps(2);
    const fetchImpl = meta();
    await runSequences(deps(WED, fetchImpl), ENV);
    await runSequences(deps(new Date(WED.getTime() + 30_000), fetchImpl), ENV);
    expect(await out()).toHaveLength(2);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('has one ACTIVE run per chat and sequence in the database, and RLS hides the runs from another entity and from no scope', async () => {
    const l = await lead('6281200000504');
    const data = { legalEntityId: A, conversationId: l.conversationId, sequence: 'FOLLOWUP' as const, anchorAt: WED, nextDueAt: WED };
    await db.superuser.waSequenceRun.create({ data });
    await expect(db.superuser.waSequenceRun.create({ data })).rejects.toThrow();
    await db.superuser.waSequenceRun.updateMany({ data: { state: 'DONE' } });
    await db.superuser.waSequenceRun.create({ data }); // an ended run does not block a new one
    expect(await withLegalEntities(db.app, [B], (tx) => tx.waSequenceRun.count())).toBe(0);
    expect(await db.app.waSequenceRun.count()).toBe(0);
    expect(await scoped((tx) => tx.waSequenceRun.count())).toBe(2);
  });

  it('STOP, a Sales reply (72 hours) and Closing each hold the message back', async () => {
    const stopper = await lead('6281200000505');
    const talked = await lead('6281200000506');
    const closed = await lead('6281200000507', { stage: 'WON' });
    await caps();
    await scoped(async (tx) => {
      await tx.waSequenceRun.createMany({ data: [stopper, talked, closed].map((l) => ({ legalEntityId: A, conversationId: l.conversationId, prospectId: l.prospectId, sequence: 'FOLLOWUP' as const, anchorAt: WED, nextDueAt: WED })) });
      await stopRuns(tx, stopper.conversationId, 'STOP', WED);
      await pauseRuns(tx, talked.conversationId, WED);
    });
    const fetchImpl = meta();
    // Wed 11:00 WIB, an hour on: nothing leaves (the paused chat is not taken, the other two have ended).
    expect((await runSequences(deps(new Date(WED.getTime() + HOUR), fetchImpl), ENV)).sent).toBe(0);
    expect(await out()).toHaveLength(0);
    const states = Object.fromEntries((await runs()).map((r) => [r.conversationId, r]));
    expect(states[stopper.conversationId]).toMatchObject({ state: 'STOPPED', stopReason: 'STOP' });
    expect(states[closed.conversationId]).toMatchObject({ state: 'STOPPED', stopReason: 'CLOSED' });
    expect(states[talked.conversationId]!.pausedUntil).toEqual(new Date(WED.getTime() + 72 * HOUR));
    // 73 hours after the reply (Sat 11:00 WIB, inside the hours): the paused chat is the only one left, and it goes.
    const later = new Date(WED.getTime() + 73 * HOUR); // Sat 11:00 WIB
    expect((await runSequences(deps(later, fetchImpl), ENV)).sent).toBe(1);
    expect((await out()).map((m) => m.conversationId)).toEqual([talked.conversationId]);
  });

  it('ends a run when the calon mitra withdrew the phone\'s consent', async () => {
    const l = await lead('6281200000508');
    await caps();
    await db.superuser.prospectPhone.updateMany({ where: { prospectId: l.prospectId }, data: { withdrawnAt: WED } });
    await scoped((tx) => tx.waSequenceRun.create({ data: { legalEntityId: A, conversationId: l.conversationId, prospectId: l.prospectId, sequence: 'FOLLOWUP', anchorAt: WED, nextDueAt: WED } }));
    await runSequences(deps(WED), ENV);
    expect((await runs())[0]).toMatchObject({ state: 'STOPPED', stopReason: 'CONSENT_WITHDRAWN' });
    expect(await out()).toHaveLength(0);
  });

  it('a marketing template needs the Boleh in the ledger: without it the run stops NO_OPTIN and nothing is sent', async () => {
    await lead('6281200000509', { boleh: false });
    await caps();
    await runSequences(deps(WED), ENV);
    expect((await runs())[0]).toMatchObject({ state: 'STOPPED', stopReason: 'NO_OPTIN' });
    expect(await out()).toHaveLength(0);
  });

  it('the Sales automation pause (wa_sales_state.automation_paused) keeps the run from being taken', async () => {
    const l = await lead('6281200000510');
    await caps();
    await scoped(async (tx) => {
      await tx.waSequenceRun.create({ data: { legalEntityId: A, conversationId: l.conversationId, prospectId: l.prospectId, sequence: 'FOLLOWUP', anchorAt: WED, nextDueAt: WED } });
      await tx.waSalesState.update({ where: { conversationId: l.conversationId }, data: { automationPaused: true } });
    });
    expect((await runSequences(deps(WED), ENV)).sent).toBe(0);
    expect(await out()).toHaveLength(0);
  });
});

describeDb('SA-5 review fixes on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE wa_contacts, wa_optouts, wa_caps, wa_cost_counters, wa_templates, wa_sequence_caps, prospects, crm_legal_entities, hd_events CASCADE');
    await db.superuser.waTemplate.create({ data: { line: 'SALES', name: 'sales_ringan', language: 'id', category: 'MARKETING', bodyParams: 0, status: 'APPROVED' } });
  });

  it('queueing in the caller\'s transaction rolls back with it: a failure after queueing leaves no message and no step', async () => {
    const l = await lead('6281200000701');
    await caps();
    const run = await scoped((tx) => tx.waSequenceRun.create({ data: { legalEntityId: A, conversationId: l.conversationId, prospectId: l.prospectId, sequence: 'FOLLOWUP', anchorAt: WED, nextDueAt: WED } }));
    await expect(
      scoped(async (tx) => {
        const q = await queueOutbound(deps(WED), { conversationId: l.conversationId, sender: 'SYSTEM', sequence: 'FOLLOWUP', kind: 'TEMPLATE', template: 'sales_ringan' }, tx);
        expect(q.ok).toBe(true);
        await tx.waSequenceRun.update({ where: { id: run.id }, data: { step: 1 } });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await out()).toHaveLength(0);
    expect((await runs())[0]!.step).toBe(0);
  });

  it('a Sales reply pauses a run that started after it, for 72 hours from the reply', async () => {
    const l = await lead('6281200000702');
    await caps();
    const replied = new Date(WED.getTime() - HOUR);
    await scoped((tx) => tx.waMessage.create({ data: { legalEntityId: A, conversationId: l.conversationId, direction: 'OUT', sender: 'CS', senderAccount: ADMIN, kind: 'TEXT', body: 'Halo', status: 'SENT', category: 'SERVICE', monthKey: '2026-12', sentAt: replied, createdAt: replied } }));
    await scoped((tx) => tx.waSequenceRun.create({ data: { legalEntityId: A, conversationId: l.conversationId, prospectId: l.prospectId, sequence: 'REENGAGE', anchorAt: WED, nextDueAt: WED } }));
    expect((await runSequences(deps(WED), ENV)).sent).toBe(0);
    const [run] = await runs();
    expect(run!.nextDueAt).toEqual(new Date(replied.getTime() + 72 * HOUR));
    expect((await out()).filter((m) => m.sender !== 'CS')).toHaveLength(0);
  });

  it('a tick that finds the step already sent (due time moved on) sends nothing', async () => {
    const l = await lead('6281200000703');
    await caps();
    await scoped((tx) => tx.waSequenceRun.create({ data: { legalEntityId: A, conversationId: l.conversationId, prospectId: l.prospectId, sequence: 'FOLLOWUP', anchorAt: WED, nextDueAt: new Date(WED.getTime() + 3 * HOUR), leasedUntil: null } }));
    expect((await runSequences(deps(WED), ENV)).sent).toBe(0);
  });

  // 24 Dec 2026: quiet chats close by themselves, so a calon mitra who comes back writes in a new chat; REENGAGE stays once per prospect.
  it('starts REENGAGE once per prospect, not again for the new chat of a calon mitra who came back', async () => {
    const l = await lead('6281200000704');
    await db.superuser.waSequenceCap.create({ data: { line: 'SALES', sequence: 'REENGAGE', monthlyMessages: 5, updatedBy: ADMIN } });
    const reengage = async () => (await runs()).filter((r) => r.sequence === 'REENGAGE');
    const later = new Date(WED.getTime() + 31 * 24 * HOUR);
    await runSequences(deps(later), ENV);
    expect(await reengage()).toHaveLength(1);
    // The first chat was closed; the person wrote again in a new chat, which then went quiet for 31 days too.
    await db.superuser.waConversation.update({ where: { id: l.conversationId }, data: { state: 'CLOSED', closedAt: later } });
    const { contactId } = await db.superuser.waConversation.findUniqueOrThrow({ where: { id: l.conversationId }, select: { contactId: true } });
    const heard = new Date(later.getTime() + HOUR);
    const again = await scoped((tx) => tx.waConversation.create({ data: { legalEntityId: A, contactId, state: 'WAITING_CS', handoffAt: heard, windowUntil: new Date(heard.getTime() + 24 * HOUR) }, select: { id: true } }));
    await scoped((tx) => tx.waSalesState.create({ data: { conversationId: again.id, legalEntityId: A, step: 'DONE', consentDataAt: heard, prospectId: l.prospectId } }));
    await runSequences(deps(new Date(heard.getTime() + 31 * 24 * HOUR)), ENV);
    expect(await reengage()).toHaveLength(1);
  });

  it('starts REENGAGE on only the newest of two quiet chats of one prospect that qualify in the same tick', async () => {
    const l = await lead('6281200000705');
    await db.superuser.waSequenceCap.create({ data: { line: 'SALES', sequence: 'REENGAGE', monthlyMessages: 5, updatedBy: ADMIN } });
    await db.superuser.waConversation.update({ where: { id: l.conversationId }, data: { state: 'CLOSED', closedAt: WED } });
    const { contactId } = await db.superuser.waConversation.findUniqueOrThrow({ where: { id: l.conversationId }, select: { contactId: true } });
    const heard = new Date(WED.getTime() + 2 * HOUR);
    const again = await scoped((tx) => tx.waConversation.create({ data: { legalEntityId: A, contactId, state: 'WAITING_CS', handoffAt: heard, windowUntil: new Date(heard.getTime() + 24 * HOUR) }, select: { id: true } }));
    await scoped((tx) => tx.waSalesState.create({ data: { conversationId: again.id, legalEntityId: A, step: 'DONE', consentDataAt: heard, prospectId: l.prospectId } }));
    await runSequences(deps(new Date(heard.getTime() + 31 * 24 * HOUR)), ENV);
    const started = (await runs()).filter((r) => r.sequence === 'REENGAGE');
    expect(started.map((r) => r.conversationId)).toEqual([again.id]);
  });
});
