import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { type AnswerTrailEntry, recordAnswer } from '@/lib/answer-trail';
import { pingDatabase } from '@/lib/db';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import {
  isSwitchedOff,
  releaseLlmSpend,
  releaseStaleLlmSpend,
  reserveLlmSpend,
  setKillSwitch,
  settleLlmSpend,
} from '@/lib/llm-guard';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

const ACTOR = randomUUID();
const NOW = new Date('2026-12-15T05:00:00Z');
const RP = 1_000_000n; // one rupiah in micro-rupiah

const trail = (legalEntityIds: string[]): AnswerTrailEntry => ({
  legalEntityIds,
  actorId: ACTOR,
  actorRole: 'HEAD_OFFICE',
  metricKeys: ['orders.completed'],
  outcome: 'ANSWERED',
});

describeDb('the AI-4 data layer on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;

  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => db?.drop());

  // The health check's own question, asked of the real roles.
  it('finds row level security holding for the app role, and not for the owner', async () => {
    await expect(pingDatabase(app)).resolves.toEqual({ rowSecurityBypassed: false });
    // The owner can switch the policy off, so a server connecting as it is not isolated.
    await expect(pingDatabase(db.owner)).resolves.toEqual({ rowSecurityBypassed: true });
    await expect(pingDatabase(db.superuser)).resolves.toEqual({ rowSecurityBypassed: true });
  });

  // Records stay records (the migration's REVOKE): the app adds, never rewrites or deletes.
  it('lets the app role add to the records but never rewrite, delete or reach migrations', async () => {
    const id = await recordAnswer(app, trail([randomUUID()]));
    await expect(app.answerTrail.updateMany({ where: { id }, data: { latencyMs: 1 } })).rejects.toThrow(
      /permission denied/,
    );
    await expect(app.answerTrail.deleteMany({ where: { id } })).rejects.toThrow(/permission denied/);
    await setKillSwitch(app, { scope: 'ask', engaged: false, reason: 'awal', changedBy: ACTOR });
    await expect(app.killSwitchEvent.deleteMany()).rejects.toThrow(/permission denied/);
    await expect(app.$queryRawUnsafe('SELECT count(*) FROM _prisma_migrations')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('gives the app role no way to switch the policy off', async () => {
    await expect(app.$executeRawUnsafe('ALTER TABLE answer_trail DISABLE ROW LEVEL SECURITY')).rejects.toThrow(
      /owner/,
    );
    await expect(app.$executeRawUnsafe('DROP POLICY answer_trail_by_legal_entity ON answer_trail')).rejects.toThrow(
      /owner/,
    );
  });

  describe('the answer trail, per legal entity', () => {
    it('shows a row only to a scope holding every legal entity it touched', async () => {
      const [a, b] = [randomUUID(), randomUUID()];
      await recordAnswer(app, trail([a]));
      await recordAnswer(app, trail([b]));
      await recordAnswer(app, trail([a, b]));
      const seen = (ids: string[]) => withLegalEntities(app, ids, (tx) => tx.answerTrail.count());
      expect(await seen([a])).toBe(1);
      expect(await seen([b])).toBe(1);
      expect(await seen([a, b])).toBe(3);
      expect(await seen([randomUUID()])).toBe(0);
      expect(await seen([])).toBe(0);
    });

    it('shows nothing outside a scope, even to the role that owns the table', async () => {
      await recordAnswer(app, trail([randomUUID()]));
      expect(await app.answerTrail.count()).toBe(0);
    });

    it('refuses a row for a legal entity outside the scope', async () => {
      const [a, b] = [randomUUID(), randomUUID()];
      await expect(
        withLegalEntities(app, [a], (tx) => tx.answerTrail.create({ data: trail([b]) })),
      ).rejects.toThrow(/row-level security/);
    });

    // The app may not update the trail at all; the owner may, and FORCE still holds it here.
    it('lets not even the owner move a row it can see to a legal entity it cannot', async () => {
      const [a, b] = [randomUUID(), randomUUID()];
      const id = await recordAnswer(app, trail([a]));
      await expect(
        withLegalEntities(db.owner, [a], (tx) =>
          tx.answerTrail.update({ where: { id }, data: { legalEntityIds: [b] } }),
        ),
      ).rejects.toThrow(/row-level security/);
    });

    // The app cannot update or delete the trail at all; the owner (a retention job, later)
    // can, and FORCE holds it to the scope as well.
    it('lets even the owner update and delete only the rows its scope can see', async () => {
      const [a, b] = [randomUUID(), randomUUID()];
      await recordAnswer(app, trail([a]));
      await recordAnswer(app, trail([b]));
      const touched = await withLegalEntities(db.owner, [a], async (tx) => ({
        updated: (await tx.answerTrail.updateMany({ data: { latencyMs: 1 } })).count,
        deleted: (await tx.answerTrail.deleteMany({})).count,
      }));
      expect(touched).toEqual({ updated: 1, deleted: 1 });
      expect(await withLegalEntities(app, [b], (tx) => tx.answerTrail.count({ where: { latencyMs: null } }))).toBe(1);
    });

    it('refuses a row naming no legal entity: it would be visible to every scope', async () => {
      await expect(
        withLegalEntities(app, [randomUUID()], (tx) => tx.answerTrail.create({ data: trail([]) })),
      ).rejects.toThrow(/answer_trail_lists/);
    });
  });

  it('seeds the global LLM cap at Rp2.500.000 a month, alarm at 80% (owner, 7 Dec 2026)', async () => {
    const row = await app.spendCap.findUnique({ where: { scope: 'llm' } });
    expect([row?.monthlyCapMicroIdr, row?.warnAtPercent]).toEqual([2_500_000n * RP, 80]);
  });

  describe('LLM spend against the monthly cap', () => {
    beforeEach(async () => {
      await app.llmSpend.deleteMany();
      await app.spendCap.deleteMany();
      await app.killSwitch.deleteMany();
      // The history is append-only for the app; the owner clears it between tests.
      await db.owner.$executeRawUnsafe('TRUNCATE kill_switch_events');
    });

    const cap = (rupiah: bigint, warnAtPercent = 80) =>
      app.spendCap.create({
        data: { scope: 'llm', monthlyCapMicroIdr: rupiah * RP, warnAtPercent, changedBy: ACTOR },
      });
    const reserve = (rupiah: bigint, purpose = 'ask') =>
      reserveLlmSpend(app, { purpose, estimateMicroIdr: rupiah * RP, now: NOW });

    it('refuses every call while no cap is set', async () => {
      await expect(reserve(1n)).resolves.toEqual({ ok: false, refusal: 'NO_CAP' });
      expect(await app.llmSpend.count()).toBe(0);
    });

    it('twenty calls at once against room for five: exactly five go through', async () => {
      await cap(5n);
      const results = await Promise.all(Array.from({ length: 20 }, () => reserve(1n)));
      expect(results.filter((r) => r.ok)).toHaveLength(5);
      expect(results.filter((r) => !r.ok && r.refusal === 'CAPPED')).toHaveLength(15);
      expect(await app.llmSpend.count({ where: { status: 'RESERVED' } })).toBe(5);
    });

    it('a released reservation gives its room back; a settled one counts what it cost', async () => {
      await cap(3n);
      const first = await reserve(2n);
      if (!first.ok) throw new Error('expected room');
      await expect(reserve(2n)).resolves.toMatchObject({ refusal: 'CAPPED' });
      expect(await releaseLlmSpend(app, first.id)).toBe(true);
      const second = await reserve(2n);
      if (!second.ok) throw new Error('expected room after the release');
      // It cost less than reserved: what is left follows the bill, not the estimate.
      expect(await settleLlmSpend(app, second.id, 1n * RP)).toBe(true);
      await expect(reserve(2n)).resolves.toMatchObject({ ok: true, usedPercent: 100 });
    });

    // Review H1: a settle landing between two separate sums dropped its row out of both. The
    // guarantee is that the spend is read in one statement; this checks the property it buys,
    // round after round, with settles below the estimate landing among new reservations.
    it('never lets the cap be overrun while settles land among reservations', async () => {
      await cap(10n);
      const counted = async () => {
        const [row] = await app.$queryRaw<{ total: string }[]>`
          SELECT COALESCE(SUM(CASE WHEN status = 'SETTLED' THEN actual_micro_idr ELSE reserved_micro_idr END), 0)::text AS total
          FROM llm_spend WHERE status IN ('SETTLED', 'RESERVED')`;
        return BigInt(row?.total ?? '0');
      };
      for (let round = 0; round < 25; round += 1) {
        const open = await app.llmSpend.findMany({ where: { status: 'RESERVED' }, select: { id: true } });
        await Promise.all([
          ...open.map((r) => settleLlmSpend(app, r.id, 1n * RP)),
          ...Array.from({ length: 4 }, () => reserve(2n)),
        ]);
        expect(await counted()).toBeLessThanOrEqual(10n * RP);
      }
    });

    it('gives back reservations whose call died before it settled', async () => {
      await cap(2n);
      const slow = await reserve(1n);
      await reserve(1n);
      await expect(reserve(1n)).resolves.toMatchObject({ refusal: 'CAPPED' });
      expect(await releaseStaleLlmSpend(app, new Date(Date.now() - 3_600_000))).toBe(0);
      expect(await releaseStaleLlmSpend(app, new Date(Date.now() + 60_000))).toBe(2);
      await expect(reserve(1n)).resolves.toMatchObject({ ok: true });
      // A call slower than the sweep still costs what it cost: its settle is counted, and the
      // cap still holds for new calls.
      if (!slow.ok) throw new Error('expected room');
      expect(await settleLlmSpend(app, slow.id, 1n * RP)).toBe(true);
      await expect(reserve(1n)).resolves.toMatchObject({ refusal: 'CAPPED' });
    });

    it('keeps a release by the caller final: a settle after it counts nothing', async () => {
      await cap(2n);
      const r = await reserve(1n);
      if (!r.ok) throw new Error('expected room');
      expect(await releaseLlmSpend(app, r.id)).toBe(true);
      expect(await settleLlmSpend(app, r.id, 1n * RP)).toBe(false);
      await expect(reserve(2n)).resolves.toMatchObject({ ok: true, usedPercent: 100 });
    });

    it('closes a reservation once: a second settle or release finds nothing to close', async () => {
      await cap(3n);
      const r = await reserve(1n);
      if (!r.ok) throw new Error('expected room');
      expect(await settleLlmSpend(app, r.id, 1n)).toBe(true);
      expect(await settleLlmSpend(app, r.id, 1n)).toBe(false);
      expect(await releaseLlmSpend(app, r.id)).toBe(false);
    });

    it('says when a call reaches the warn share', async () => {
      await cap(10n, 50);
      await expect(reserve(4n)).resolves.toMatchObject({ ok: true, warn: false, usedPercent: 40 });
      await expect(reserve(1n)).resolves.toMatchObject({ ok: true, warn: true, usedPercent: 50 });
    });

    it('counts a month by WIB, so last month does not use this month up', async () => {
      await cap(1n);
      await reserveLlmSpend(app, {
        purpose: 'ask',
        estimateMicroIdr: RP,
        now: new Date('2026-11-30T16:59:00Z'), // 23.59 WIB on 30 November
      });
      await expect(reserve(1n)).resolves.toMatchObject({ ok: true });
    });

    it('stops at a kill switch: all of it, or only its own purpose', async () => {
      await cap(100n);
      await setKillSwitch(app, { scope: 'agent:konten', engaged: true, reason: 'uji', changedBy: ACTOR });
      await expect(reserve(1n, 'agent:konten')).resolves.toEqual({ ok: false, refusal: 'SWITCHED_OFF' });
      await expect(reserve(1n, 'ask')).resolves.toMatchObject({ ok: true });
      expect(await isSwitchedOff(app, 'agent:konten')).toBe(true);

      await setKillSwitch(app, { scope: 'all', engaged: true, reason: 'hentikan semua', changedBy: ACTOR });
      await expect(reserve(1n, 'ask')).resolves.toEqual({ ok: false, refusal: 'SWITCHED_OFF' });
      expect(await isSwitchedOff(app, 'ask')).toBe(true);

      await setKillSwitch(app, { scope: 'all', engaged: false, reason: 'lanjut', changedBy: ACTOR });
      await expect(reserve(1n, 'ask')).resolves.toMatchObject({ ok: true });
      expect(await isSwitchedOff(app, 'agent:konten')).toBe(true);

      // Every flip is kept, not only the last one.
      const events = await app.killSwitchEvent.findMany({ orderBy: { changedAt: 'asc' } });
      expect(events.map((e) => [e.scope, e.engaged, e.reason])).toEqual([
        ['agent:konten', true, 'uji'],
        ['all', true, 'hentikan semua'],
        ['all', false, 'lanjut'],
      ]);
      await expect(
        setKillSwitch(app, { scope: 'all', engaged: true, reason: ' ', changedBy: ACTOR }),
      ).rejects.toThrow(/reason/);
    });

    it('refuses a reservation the database could not hold true', async () => {
      await cap(5n);
      await expect(reserveLlmSpend(app, { purpose: 'ask', estimateMicroIdr: 0n })).rejects.toThrow(/positive/);
      await expect(reserveLlmSpend(app, { purpose: 'chat bebas', estimateMicroIdr: RP })).rejects.toThrow(
        /purpose/,
      );
      await expect(
        app.llmSpend.create({ data: { scope: 'llm', purpose: 'ask', month: '2026-13', reservedMicroIdr: RP } }),
      ).rejects.toThrow(/llm_spend_amounts/);
    });
  });
});
