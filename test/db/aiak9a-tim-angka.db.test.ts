import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';

import type { PrismaClient } from '@/generated/prisma/client';
import { snapshotDay } from '@/lib/agents/angka';
import { loadDecisions, yesterdayNormal } from '@/lib/agents/angka-load';
import { approveTarget, rejectTarget } from '@/lib/agents/control';
import { logWork } from '@/lib/agents/spend';
import { writeDailyStatus } from '@/lib/agents/status-daily';
import { addDays, wibDate } from '@/lib/read/format';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-AK9a on real Postgres, as the app's role: the work log keeps the shape of its sources, a weekly target is approved or rejected
// (never both, a rejection with its note), the decisions the approval rate counts are read from the real tables, and the daily
// status snapshot is written once per agent and day. CI is the proof.
const ME = randomUUID();
const OTHER = randomUUID();
const direksi = { read: true, manage: true, stop: true, role: 'DIREKTUR' };
const who = { sub: ME, role: 'DIREKTUR' };
const MONDAY = '2026-11-02';

describeDb('AI-AK9a: the Tim AI numbers on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      for (const table of ['weekly_targets', 'agent_work_logs', 'agent_status_daily', 'content_items', 'llm_spend']) await tx.$executeRawUnsafe(`DELETE FROM ${table}`);
    });
  });

  const target = (week = MONDAY, agentId = 'konten') => app.weeklyTarget.create({ data: { agentId, weekStart: week, proposal: { runs: 5, lastWeekRuns: 4 } } });

  it('keeps the sources of a work log line to at most 10 short labels and refs, the reference both or neither, and refuses the rest in the database', async () => {
    await logWork(app, { agentId: 'konten', kind: 'CONTENT_DRAFT', summary: 'n=1', outcome: 'DONE', sources: [{ label: 'Prospektus versi 3', ref: 'prospectus:3' }], ref: { type: 'CONTENT', id: randomUUID() }, sensitive: true });
    const row = (await app.agentWorkLog.findMany())[0]!;
    expect(row.sources).toEqual([{ label: 'Prospektus versi 3', ref: 'prospectus:3' }]);
    expect(row.sensitive).toBe(true);
    expect(row.refType).toBe('CONTENT');
    const raw = (sources: string, extra = '') => app.$executeRawUnsafe(`INSERT INTO agent_work_logs (id, agent_id, kind, summary, outcome, sources${extra ? ', ref_type' : ''}) VALUES (gen_random_uuid(), 'konten', 'X_Y', 'n=1', 'DONE', '${sources}'::jsonb${extra})`);
    await expect(raw('[{"label":"a","ref":"b"}]')).resolves.toBe(1);
    for (const bad of ['{"label":"a","ref":"b"}', '[{"label":"a"}]', '[{"label":"a","ref":"b","x":"c"}]', '[{"label":"a b <","ref":"b"}]', '[{"label":1,"ref":"b"}]', '["text"]', '[1]']) {
      await expect(raw(bad), bad).rejects.toThrow();
    }
    await expect(raw(JSON.stringify(Array.from({ length: 11 }, () => ({ label: 'a', ref: 'b' }))))).rejects.toThrow();
    await expect(raw('[]', ", 'CONTENT'")).rejects.toThrow(); // a type without an id
    await expect(app.agentWorkLog.updateMany({ data: { sensitive: false } })).rejects.toThrow(); // append only still holds
  });

  it('rejects a proposed target with a note, once, and never lets it be approved afterwards (or the reverse)', async () => {
    const t = await target();
    expect(await rejectTarget(app, who, direksi, t.id, 'angka terlalu tinggi')).toEqual({ ok: true, done: 'TARGET_REJECTED' });
    const row = (await app.weeklyTarget.findUnique({ where: { id: t.id } }))!;
    expect([row.rejectedBy, row.rejectedNote, row.approvedAt]).toEqual([ME, 'angka terlalu tinggi', null]);
    expect(row.rejectedAt).toBeInstanceOf(Date);
    expect(await rejectTarget(app, who, direksi, t.id, 'sekali lagi')).toEqual({ ok: false, error: 'ALREADY_DONE' });
    expect(await approveTarget(app, who, direksi, t.id)).toEqual({ ok: false, error: 'ALREADY_DONE' });
    const t2 = await target('2026-11-09');
    expect(await approveTarget(app, who, direksi, t2.id)).toEqual({ ok: true, done: 'TARGET_APPROVED' });
    expect(await rejectTarget(app, who, direksi, t2.id, 'terlambat')).toEqual({ ok: false, error: 'ALREADY_DONE' });
  });

  it('rejects a target in force by itself, which loses approved_at as the check constraint asks', async () => {
    const t = await target();
    await app.weeklyTarget.update({ where: { id: t.id }, data: { approvedAt: new Date() } });
    expect(await rejectTarget(app, who, direksi, t.id, 'angka terlalu tinggi')).toEqual({ ok: true, done: 'TARGET_REJECTED' });
    const row = (await app.weeklyTarget.findUnique({ where: { id: t.id } }))!;
    expect([row.approvedAt, row.approvedBy, row.rejectedBy]).toEqual([null, null, ME]);
  });

  it('holds the exclusivity and the note in the database, whatever writes', async () => {
    const t = await target();
    await expect(app.weeklyTarget.update({ where: { id: t.id }, data: { rejectedAt: new Date(), rejectedBy: ME } })).rejects.toThrow(); // no note
    await expect(app.weeklyTarget.update({ where: { id: t.id }, data: { rejectedAt: new Date(), rejectedBy: ME, rejectedNote: '' } })).rejects.toThrow();
    await expect(app.weeklyTarget.update({ where: { id: t.id }, data: { rejectedAt: new Date(), rejectedBy: ME, rejectedNote: 'x'.repeat(301) } })).rejects.toThrow();
    await expect(app.weeklyTarget.update({ where: { id: t.id }, data: { approvedAt: new Date(), approvedBy: ME, rejectedAt: new Date(), rejectedBy: ME, rejectedNote: 'both' } })).rejects.toThrow();
    await app.weeklyTarget.update({ where: { id: t.id }, data: { approvedAt: new Date(), approvedBy: OTHER } });
    await expect(app.weeklyTarget.update({ where: { id: t.id }, data: { rejectedAt: new Date(), rejectedBy: ME, rejectedNote: 'late' } })).rejects.toThrow();
  });

  it('reads the decisions of the real tables: agent posts, and targets approved or rejected, by their WIB day', async () => {
    const day = addDays(wibDate(Date.now()), -3);
    const at = new Date(`${day}T10:00:00+07:00`);
    await db.superuser.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SET LOCAL session_replication_role = replica');
      const base = { scheduledOn: addDays(day, 5), channel: 'INSTAGRAM', topic: 'LAYANAN_DEPOT', body: 'Buka pukul 07.00.', author: 'AGENT_TEMPLATE', decidedBy: ME, decidedAt: at };
      await tx.contentItem.create({ data: { ...base, title: 'a', status: 'APPROVED' } as never });
      await tx.contentItem.create({ data: { ...base, title: 'b', status: 'REJECTED', rejectNote: 'angka lama' } as never });
      await tx.contentItem.create({ data: { ...base, title: 'c', status: 'REVISI', revisionNote: 'ganti angka' } as never });
      await tx.contentItem.create({ data: { ...base, title: 'd', status: 'APPROVED', author: 'PERSON', createdBy: OTHER } as never }); // a person's own post is not the agent's
    });
    const t1 = await target(MONDAY, 'iklan');
    await app.weeklyTarget.update({ where: { id: t1.id }, data: { approvedAt: at, approvedBy: ME } });
    const t2 = await target('2026-11-09', 'iklan');
    await app.weeklyTarget.update({ where: { id: t2.id }, data: { rejectedAt: at, rejectedBy: ME, rejectedNote: 'terlalu tinggi' } });
    const t3 = await target('2026-11-16', 'iklan');
    await app.weeklyTarget.update({ where: { id: t3.id }, data: { approvedAt: at } }); // in force by itself: nobody's decision
    const rows = await loadDecisions(app, new Date());
    const by = (agent: string) => rows.filter((r) => r.agentId === agent).map((r) => r.result).sort();
    expect(by('konten')).toEqual(['approved', 'rejected', 'revisi']);
    expect(by('iklan')).toEqual(['approved', 'rejected']);
    expect(rows.every((r) => wibDate(r.at) === day)).toBe(true);
  });

  it('writes the daily snapshot once per agent and day, and counts "Kemarin" from it', async () => {
    const now = new Date();
    const day = snapshotDay(now);
    expect(await yesterdayNormal(app, now)).toBeNull();
    const first = await writeDailyStatus(app, day, now);
    expect(first.written).toBe(await app.agent.count());
    expect(await writeDailyStatus(app, day, now)).toEqual({ day, written: 0 }); // the first write wins
    const rows = await app.agentStatusDaily.findMany({ where: { date: day } });
    expect(rows).toHaveLength(first.written);
    const y = await yesterdayNormal(app, now);
    expect(y?.of).toBe(rows.filter((r) => r.status !== 'BELUM_DIBANGUN').length);
    await expect(app.agentStatusDaily.create({ data: { date: day, agentId: 'konten', status: 'BERJALAN' } })).rejects.toThrow(); // one row per day and agent
    await expect(app.agentStatusDaily.create({ data: { date: '2026-11-1', agentId: 'konten', status: 'BERJALAN' } })).rejects.toThrow();
    await expect(app.agentStatusDaily.create({ data: { date: '2026-11-01', agentId: 'konten', status: 'ANEH' } })).rejects.toThrow();
    await expect(app.agentStatusDaily.create({ data: { date: '2026-11-01', agentId: 'konten', status: 'MATI', approved: -1 } })).rejects.toThrow();
  });
});
