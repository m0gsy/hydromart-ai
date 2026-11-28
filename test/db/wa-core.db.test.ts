import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { claimMark, releaseCap, reserveCap } from '@/lib/wa/cap';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

const A = randomUUID();
const B = randomUUID();
const ADMIN = randomUUID();
const MONTH = '2026-11';
const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

let db: FreshDatabase;
const contact = (phone: string, legalEntityId = A) => withLegalEntities(db.app, [legalEntityId], (tx) => tx.waContact.create({ data: { legalEntityId, phone } }));
const conversation = (contactId: string, over = {}) =>
  withLegalEntities(db.app, [A], (tx) => tx.waConversation.create({ data: { legalEntityId: A, contactId, windowUntil: new Date(Date.now() + DAY), ...over } }));
const setCap = (monthlyMessages: number, over = {}) =>
  db.superuser.waCap.upsert({ where: { line_category: { line: 'CS', category: 'UTILITY' } }, create: { category: 'UTILITY', monthlyMessages, updatedBy: ADMIN, ...over }, update: { monthlyMessages, ...over } });
const reserve = () => db.app.$transaction((tx) => reserveCap(tx, MONTH, 'UTILITY'));

describeDb('the AI-10 WhatsApp number 2 schema on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe(
      'TRUNCATE wa_contacts, wa_audit, wa_optouts, wa_inbound_events, wa_caps, wa_cost_counters, wa_sync_state, wa_templates CASCADE',
    );
  });

  describe('isolation and keys', () => {
    it('shows a legal entity only its own rows, and refuses a write into another', async () => {
      const k = await contact('6281200000001');
      const c = await conversation(k.id);
      await withLegalEntities(db.app, [A], (tx) =>
        tx.waMessage.create({ data: { legalEntityId: A, conversationId: c.id, direction: 'IN', sender: 'CUSTOMER', kind: 'TEXT', body: 'halo', status: 'RECEIVED', monthKey: MONTH } }),
      );
      expect(await db.app.waContact.count()).toBe(0); // outside withLegalEntities nothing shows
      expect(await db.app.waMessage.count()).toBe(0);
      expect(await withLegalEntities(db.app, [B], (tx) => tx.waContact.count())).toBe(0);
      expect(await withLegalEntities(db.app, [B], (tx) => tx.waConversation.count())).toBe(0);
      expect(await withLegalEntities(db.app, [A], (tx) => tx.waMessage.count())).toBe(1);
      await expect(withLegalEntities(db.app, [B], (tx) => tx.waContact.create({ data: { legalEntityId: A, phone: '6281200000003' } }))).rejects.toThrow();
    });

    it('refuses a conversation whose contact belongs to another entity', async () => {
      const k = await contact('6281200000004', B);
      await expect(withLegalEntities(db.app, [A], (tx) => tx.waConversation.create({ data: { legalEntityId: A, contactId: k.id, windowUntil: new Date() } }))).rejects.toThrow();
    });

    it('keeps one number once per entity', async () => {
      await contact('6281200000005');
      await expect(contact('6281200000005')).rejects.toThrow();
      await expect(contact('6281200000005', B)).resolves.toBeTruthy();
    });

    it('allows one open conversation per contact, and a new one after it closes', async () => {
      const k = await contact('6281200000006');
      const first = await conversation(k.id);
      await expect(conversation(k.id)).rejects.toThrow();
      await withLegalEntities(db.app, [A], (tx) => tx.waConversation.update({ where: { id: first.id }, data: { state: 'CLOSED', closedAt: new Date(), closeReason: 'RESOLVED' } }));
      await expect(conversation(k.id)).resolves.toBeTruthy();
    });

    it('keeps Meta message ids unique when set, and allows many without one', async () => {
      const k = await contact('6281200000007');
      const c = await conversation(k.id);
      const msg = (metaMessageId: string | null) =>
        withLegalEntities(db.app, [A], (tx) =>
          tx.waMessage.create({ data: { legalEntityId: A, conversationId: c.id, direction: 'OUT', sender: 'BOT', kind: 'TEXT', body: 'x', status: 'QUEUED', monthKey: MONTH, metaMessageId } }),
        );
      await msg('wamid.AAA');
      await expect(msg('wamid.AAA')).rejects.toThrow();
      await msg(null);
      await expect(msg(null)).resolves.toBeTruthy();
    });

    it('dedupes inbound keys on the primary key', async () => {
      const rows = [{ eventKey: 'wamid.1', kind: 'message' }, { eventKey: 'wamid.1', kind: 'message' }, { eventKey: 'wamid.1:read', kind: 'status' }];
      expect((await db.app.waInboundEvent.createMany({ data: rows, skipDuplicates: true })).count).toBe(2);
    });
  });

  describe('append-only records', () => {
    it('lets the app add and read audit rows, never change or delete them', async () => {
      const row = await withLegalEntities(db.app, [A], (tx) => tx.waAudit.create({ data: { legalEntityId: A, actor: ADMIN, action: 'OPEN', detail: { n: 1 } } }));
      await expect(withLegalEntities(db.app, [A], (tx) => tx.waAudit.update({ where: { id: row.id }, data: { action: 'CLOSE' } }))).rejects.toThrow();
      await expect(withLegalEntities(db.app, [A], (tx) => tx.waAudit.delete({ where: { id: row.id } }))).rejects.toThrow();
      expect(await withLegalEntities(db.app, [A], (tx) => tx.waAudit.count())).toBe(1);
    });

    it('lets the app add ledger rows and set pushed_at, nothing else; a replay of one source ref is refused', async () => {
      const add = (data: object) => withLegalEntities(db.app, [A], (tx) => tx.waOptout.create({ data: { legalEntityId: A, phone: '6281200000008', purpose: 'MARKETING', granted: false, source: 'KEYWORD', ...data } }));
      const row = await add({ sourceRef: 'wamid.STOP1' });
      await expect(add({ sourceRef: 'wamid.STOP1' })).rejects.toThrow(); // replay = no-op for the caller to catch
      await add({ sourceRef: null });
      await add({ sourceRef: null });
      await expect(withLegalEntities(db.app, [A], (tx) => tx.waOptout.update({ where: { id: row.id }, data: { pushedAt: new Date() } }))).resolves.toBeTruthy();
      await expect(withLegalEntities(db.app, [A], (tx) => tx.waOptout.update({ where: { id: row.id }, data: { granted: true } }))).rejects.toThrow();
      await expect(withLegalEntities(db.app, [A], (tx) => tx.waOptout.delete({ where: { id: row.id } }))).rejects.toThrow();
      // same ref from another source is a different row
      await expect(add({ source: 'HD_SYNC', sourceRef: 'wamid.STOP1' })).resolves.toBeTruthy();
    });

    it('orders a STOP and a MULAI of one second by seq', async () => {
      const at = new Date();
      const rows = await withLegalEntities(db.app, [A], async (tx) => {
        const stop = await tx.waOptout.create({ data: { legalEntityId: A, phone: '6281200000009', purpose: 'UTILITY', granted: false, source: 'KEYWORD', recordedAt: at } });
        const start = await tx.waOptout.create({ data: { legalEntityId: A, phone: '6281200000009', purpose: 'UTILITY', granted: true, source: 'KEYWORD', recordedAt: at } });
        return [stop, start];
      });
      expect(rows[1]!.seq > rows[0]!.seq).toBe(true);
    });
  });

  describe('the cap', () => {
    it('refuses with no cap row (fail closed) and while paused', async () => {
      expect(await reserve()).toBeNull();
      await setCap(10, { paused: true });
      expect(await reserve()).toBeNull();
      expect(await db.superuser.waCostCounter.count()).toBe(0);
    });

    it('lets 20 parallel callers take exactly 5 of a cap of 5', async () => {
      await setCap(5);
      const results = await Promise.all(Array.from({ length: 20 }, reserve));
      expect(results.filter(Boolean)).toHaveLength(5);
      expect((await db.superuser.waCostCounter.findFirstOrThrow()).messages).toBe(5);
    });

    it('frees one place when a reservation is released, and never goes below zero', async () => {
      await setCap(2);
      await reserve();
      await reserve();
      expect(await reserve()).toBeNull();
      await db.app.$transaction((tx) => releaseCap(tx, MONTH, 'UTILITY'));
      expect(await reserve()).toMatchObject({ messages: 2 });
      for (let i = 0; i < 4; i++) await db.app.$transaction((tx) => releaseCap(tx, MONTH, 'UTILITY'));
      expect((await db.superuser.waCostCounter.findFirstOrThrow()).messages).toBe(0);
    });

    it('keeps the cost within its cap only when a rate is set', async () => {
      await setCap(100, { rateIdr: 100, monthlyCostIdr: 250 });
      const results = await Promise.all(Array.from({ length: 6 }, reserve));
      expect(results.filter(Boolean)).toHaveLength(2);
      expect(Number((await db.superuser.waCostCounter.findFirstOrThrow()).costIdr)).toBe(200);
    });

    it('counts months apart, so a new month starts at zero', async () => {
      await setCap(1);
      await reserve();
      expect(await reserve()).toBeNull();
      expect(await db.app.$transaction((tx) => reserveCap(tx, '2026-12', 'UTILITY'))).toMatchObject({ messages: 1 });
    });

    it('gives the 80 % warning and the stop to exactly one caller each, under parallel crossing', async () => {
      await setCap(5);
      await Promise.all(Array.from({ length: 5 }, reserve));
      const warn = await Promise.all(Array.from({ length: 6 }, () => db.app.$transaction((tx) => claimMark(tx, MONTH, 'UTILITY', 'WARN'))));
      const stop = await Promise.all(Array.from({ length: 6 }, () => db.app.$transaction((tx) => claimMark(tx, MONTH, 'UTILITY', 'STOP'))));
      expect(warn.filter(Boolean)).toHaveLength(1);
      expect(stop.filter(Boolean)).toHaveLength(1);
    });

    it('gives no warning before 80 % is reached', async () => {
      await setCap(10);
      await Promise.all(Array.from({ length: 7 }, reserve));
      expect(await db.app.$transaction((tx) => claimMark(tx, MONTH, 'UTILITY', 'WARN'))).toBe(false);
      await reserve();
      expect(await db.app.$transaction((tx) => claimMark(tx, MONTH, 'UTILITY', 'WARN'))).toBe(true);
      expect(await db.app.$transaction((tx) => claimMark(tx, MONTH, 'UTILITY', 'STOP'))).toBe(false);
    });
  });

  describe('wa_purge_expired', () => {
    const purge = (entity = A) => db.app.$queryRaw<{ n: number }[]>`SELECT wa_purge_expired(${entity}::uuid) AS n`;

    it('nulls old bodies and names, keeps STOP numbers, deletes the rest by the retention rules', async () => {
      const su = db.superuser;
      const mk = async (phone: string, state: 'CLOSED' | 'BOT', closedDaysAgo: number | null, idleDays: number) => {
        const k = await su.waContact.create({ data: { legalEntityId: A, phone, profileName: 'Budi', lastInboundAt: ago(idleDays), createdAt: ago(idleDays) } });
        const c = await su.waConversation.create({
          data: { legalEntityId: A, contactId: k.id, state, windowUntil: ago(idleDays), lastMessageAt: ago(idleDays), closedAt: closedDaysAgo === null ? null : ago(closedDaysAgo) },
        });
        const m = await su.waMessage.create({ data: { legalEntityId: A, conversationId: c.id, direction: 'IN', sender: 'CUSTOMER', kind: 'TEXT', body: 'halo', status: 'RECEIVED', monthKey: MONTH } });
        return { k, c, m };
      };
      const old = await mk('6281200000010', 'CLOSED', 100, 100); // closed 100 days ago: body and name go, contact stays
      const recent = await mk('6281200000011', 'CLOSED', 30, 30); // closed 30 days ago: untouched
      const open = await mk('6281200000012', 'BOT', null, 400); // still open: kept whatever its age
      const stale = await mk('6281200000013', 'CLOSED', 400, 400); // idle 12+ months, no STOP: deleted
      const stopped = await mk('6281200000014', 'CLOSED', 400, 400); // idle 12+ months with a STOP row: kept
      await su.waOptout.create({ data: { legalEntityId: A, phone: '6281200000014', purpose: 'UTILITY', granted: false, source: 'KEYWORD', recordedAt: ago(500) } });

      expect((await purge())[0]!.n).toBeGreaterThan(0);

      expect((await su.waMessage.findUniqueOrThrow({ where: { id: old.m.id } })).body).toBeNull();
      expect((await su.waContact.findUniqueOrThrow({ where: { id: old.k.id } })).profileName).toBeNull();
      expect((await su.waMessage.findUniqueOrThrow({ where: { id: recent.m.id } })).body).toBe('halo');
      expect((await su.waContact.findUniqueOrThrow({ where: { id: recent.k.id } })).profileName).toBe('Budi');
      expect((await su.waMessage.findUniqueOrThrow({ where: { id: open.m.id } })).body).toBe('halo');
      expect(await su.waContact.findUnique({ where: { id: stale.k.id } })).toBeNull();
      expect(await su.waMessage.findUnique({ where: { id: stale.m.id } })).toBeNull(); // went with its contact
      expect(await su.waContact.findUnique({ where: { id: stopped.k.id } })).not.toBeNull();
      expect(await su.waOptout.count({ where: { phone: '6281200000014' } })).toBe(1);
    });

    it('purges audit, inbound keys, counters and old ledger rows, but never a phone whose newest row is a revoke', async () => {
      const su = db.superuser;
      await su.waAudit.createMany({ data: [{ legalEntityId: A, actor: ADMIN, action: 'OPEN', at: ago(800) }, { legalEntityId: A, actor: ADMIN, action: 'OPEN', at: ago(10) }] });
      await su.waInboundEvent.createMany({ data: [{ eventKey: 'old', kind: 'message', receivedAt: ago(31) }, { eventKey: 'new', kind: 'message', receivedAt: ago(1) }] });
      await su.waCostCounter.createMany({ data: [{ monthKey: '2020-01', category: 'UTILITY' }, { monthKey: MONTH, category: 'UTILITY' }] });
      const row = (phone: string, granted: boolean, days: number) => ({ legalEntityId: A, phone, purpose: 'UTILITY' as const, granted, source: 'KEYWORD' as const, recordedAt: ago(days) });
      await su.waOptout.createMany({
        data: [
          row('6281200000020', false, 1500), // revoked then granted again, all over 3 years old: goes
          row('6281200000020', true, 1400),
          row('6281200000021', true, 1500), // newest is a revoke: kept (do-not-contact), and its older grant with it
          row('6281200000021', false, 1400),
          row('6281200000022', true, 100), // young: kept
        ],
      });
      await purge();
      expect(await su.waAudit.count()).toBe(1);
      expect((await su.waInboundEvent.findMany()).map((e) => e.eventKey)).toEqual(['new']);
      expect((await su.waCostCounter.findMany()).map((c) => c.monthKey)).toEqual([MONTH]);
      const left = (await su.waOptout.findMany()).map((o) => o.phone).sort();
      expect(left).toEqual(['6281200000021', '6281200000021', '6281200000022']);
    });

    it('can be executed by the app role only, not by PUBLIC or a role without grants', async () => {
      await db.superuser.$executeRawUnsafe(`DO $t$ BEGIN CREATE ROLE ai_test_nogrant NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $t$`);
      const can = async (role: string) =>
        (await db.superuser.$queryRawUnsafe<{ ok: boolean }[]>(`SELECT has_function_privilege('${role}', 'wa_purge_expired(uuid)', 'EXECUTE') AS ok`))[0]!.ok;
      expect(await can('ai_test_app')).toBe(true);
      expect(await can('public')).toBe(false);
      expect(await can('ai_test_nogrant')).toBe(false);
    });

    it('touches only the entity it is given', async () => {
      const k = await db.superuser.waContact.create({ data: { legalEntityId: B, phone: '6281200000030', profileName: 'Siti', lastInboundAt: ago(500), createdAt: ago(500) } });
      await purge(A);
      expect(await db.superuser.waContact.findUnique({ where: { id: k.id } })).not.toBeNull();
      await purge(B);
      expect(await db.superuser.waContact.findUnique({ where: { id: k.id } })).toBeNull();
    });
  });
});
