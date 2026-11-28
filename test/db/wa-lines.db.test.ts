import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { releaseCap, reserveCap } from '@/lib/wa/cap';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

const A = randomUUID();
const ADMIN = randomUUID();
const MONTH = '2026-11';

let db: FreshDatabase;
const cap = (line: 'CS' | 'SALES', category: 'SERVICE' | 'UTILITY' | 'MARKETING', monthlyMessages: number, over = {}) =>
  db.superuser.waCap.upsert({ where: { line_category: { line, category } }, create: { line, category, monthlyMessages, updatedBy: ADMIN, ...over }, update: { monthlyMessages, ...over } });
const reserve = (category: 'SERVICE' | 'UTILITY' | 'MARKETING', line?: 'SALES') => db.app.$transaction((tx) => reserveCap(tx, MONTH, category, line));
const counter = (line: 'CS' | 'SALES', category: 'SERVICE' | 'UTILITY' | 'MARKETING') =>
  db.superuser.waCostCounter.findUnique({ where: { line_monthKey_category: { line, monthKey: MONTH, category } } });

describeDb('SA-1 WhatsApp lines on real Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$executeRawUnsafe('TRUNCATE wa_contacts, wa_audit, wa_optouts, wa_inbound_events, wa_caps, wa_cost_counters, wa_sync_state, wa_templates CASCADE');
  });

  it('defaults every line column to CS, which is how the existing number-2 rows were backfilled', async () => {
    const rows = await db.superuser.$queryRaw<{ table_name: string; column_default: string; is_nullable: string }[]>`
      SELECT table_name, column_default, is_nullable FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'line' AND table_name IN ('wa_caps', 'wa_cost_counters', 'wa_templates') ORDER BY table_name`;
    expect(rows.map((r) => r.table_name)).toEqual(['wa_caps', 'wa_cost_counters', 'wa_templates']);
    for (const r of rows) {
      expect(r.column_default).toContain("'CS'");
      expect(r.is_nullable).toBe('NO');
    }
    await db.superuser.$executeRawUnsafe(`INSERT INTO wa_caps (category, monthly_messages, updated_by) VALUES ('UTILITY', 5, '${ADMIN}')`);
    expect((await db.superuser.waCap.findFirstOrThrow()).line).toBe('CS');
  });

  it('keeps caps, counters and templates apart per line', async () => {
    await cap('CS', 'UTILITY', 5);
    await cap('SALES', 'UTILITY', 7);
    expect(await db.superuser.waCap.count()).toBe(2);
    await expect(db.superuser.waCap.create({ data: { line: 'CS', category: 'UTILITY', monthlyMessages: 1, updatedBy: ADMIN } })).rejects.toThrow();
    await db.superuser.waTemplate.create({ data: { name: 'shared_name', language: 'id', category: 'UTILITY', bodyParams: 0 } });
    await db.superuser.waTemplate.create({ data: { line: 'SALES', name: 'shared_name', language: 'id', category: 'MARKETING', bodyParams: 0 } });
    await expect(db.superuser.waTemplate.create({ data: { line: 'SALES', name: 'shared_name', language: 'id', category: 'MARKETING', bodyParams: 0 } })).rejects.toThrow();
  });

  it('a SALES MARKETING cap row lets only the SALES line reserve marketing; number 2 stays closed and unchanged', async () => {
    await cap('CS', 'UTILITY', 2);
    await cap('SALES', 'MARKETING', 2);
    expect(await reserve('MARKETING')).toBeNull(); // CS: no MARKETING row, fail closed
    expect(await reserve('MARKETING', 'SALES')).toEqual({ messages: 1 });
    expect(await reserve('UTILITY', 'SALES')).toBeNull(); // SALES has no UTILITY row
    expect(await reserve('UTILITY')).toEqual({ messages: 1 });
    expect((await counter('CS', 'UTILITY'))?.messages).toBe(1);
    expect((await counter('SALES', 'MARKETING'))?.messages).toBe(1);
    expect(await counter('CS', 'MARKETING')).toBeNull();
    await db.app.$transaction((tx) => releaseCap(tx, MONTH, 'MARKETING', 'SALES'));
    expect((await counter('SALES', 'MARKETING'))?.messages).toBe(0);
    expect((await counter('CS', 'UTILITY'))?.messages).toBe(1);
  });

  it('parallel reservations on one line never exceed that line\'s cap, and a paused row is a kill switch for that line only', async () => {
    await cap('SALES', 'MARKETING', 3);
    await cap('CS', 'UTILITY', 3);
    const got = await Promise.all(Array.from({ length: 8 }, () => reserve('MARKETING', 'SALES')));
    expect(got.filter(Boolean)).toHaveLength(3);
    expect((await counter('SALES', 'MARKETING'))?.messages).toBe(3);
    await cap('SALES', 'MARKETING', 10, { paused: true });
    expect(await reserve('MARKETING', 'SALES')).toBeNull();
    expect(await reserve('UTILITY')).toEqual({ messages: 1 });
  });

  it('stores an interactive message, template parameters and a sequence key, and a BUTTON opt-out', async () => {
    const contact = await withLegalEntities(db.app, [A], (tx) => tx.waContact.create({ data: { legalEntityId: A, phone: '6281200000009' } }));
    const conv = await withLegalEntities(db.app, [A], (tx) => tx.waConversation.create({ data: { legalEntityId: A, contactId: contact.id, windowUntil: new Date(Date.now() + 86_400_000) } }));
    const base = { legalEntityId: A, conversationId: conv.id, direction: 'OUT' as const, sender: 'BOT' as const, status: 'QUEUED' as const, monthKey: MONTH };
    await withLegalEntities(db.app, [A], async (tx) => {
      await tx.waMessage.create({ data: { ...base, kind: 'INTERACTIVE', body: '{"type":"buttons"}', category: 'SERVICE' } });
      await tx.waMessage.create({ data: { ...base, kind: 'TEMPLATE', body: '[template:sales_jadwal_konfirmasi]', category: 'UTILITY', params: ['Senin', '10.00'], sequence: 'FOLLOWUP' } });
      await tx.waMessage.create({ data: { ...base, kind: 'TEXT', body: 'halo', category: 'SERVICE' } });
      await tx.waOptout.create({ data: { legalEntityId: A, phone: '6281200000009', purpose: 'MARKETING', granted: false, source: 'BUTTON', sourceRef: 'wamid.B:MARKETING' } });
    });
    const rows = await withLegalEntities(db.app, [A], (tx) => tx.waMessage.findMany({ select: { kind: true, params: true, sequence: true } }));
    const byKind = Object.fromEntries(rows.map((r) => [r.kind, { params: r.params ?? [], sequence: r.sequence }]));
    expect(byKind).toEqual({
      INTERACTIVE: { params: [], sequence: null },
      TEXT: { params: [], sequence: null },
      TEMPLATE: { params: ['Senin', '10.00'], sequence: 'FOLLOWUP' },
    });
    expect(await withLegalEntities(db.app, [A], (tx) => tx.waOptout.count({ where: { source: 'BUTTON' } }))).toBe(1);
  });
});
