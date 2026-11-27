import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { recordAnswer } from '@/lib/answer-trail';
import { assistantCapState, assistantUsage } from '@/lib/assistants/spend';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { reserveLlmSpend, setKillSwitch } from '@/lib/llm-guard';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-21: the role assistants' own caps, the new answer_trail columns and the usage view, on real Postgres.
const ACTOR = randomUUID();
const RP = 1_000_000n;
const estimate = 5n * RP;

describeDb('AI-21: the role assistants, on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;

  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await app.llmSpend.deleteMany();
    await app.spendCap.deleteMany();
    await app.killSwitch.deleteMany();
    await app.spendCap.create({ data: { scope: 'llm', monthlyCapMicroIdr: 10_000n * RP, changedBy: ACTOR } });
  });

  it('seeds the three caps at Rp300.000, all positive', async () => {
    const caps = await app.assistantSpendCap.findMany({ orderBy: { assistantId: 'asc' } });
    expect(caps.map((c) => [c.assistantId, c.monthlyCapMicroIdr])).toEqual([
      ['keuangan', 300_000n * RP],
      ['sdm', 300_000n * RP],
      ['supervisor', 300_000n * RP],
    ]);
    await expect(db.owner.$executeRaw`UPDATE assistant_spend_caps SET monthly_cap_micro_idr = 0 WHERE assistant_id = 'sdm'`).rejects.toThrow();
  });

  it('fails closed: an assistant with no cap row is refused, while the global cap has room', async () => {
    expect(await reserveLlmSpend(app, { purpose: 'assistant:ghost', estimateMicroIdr: estimate })).toEqual({ ok: false, refusal: 'CAPPED_ASSISTANT' });
    expect(await reserveLlmSpend(app, { purpose: 'assistant:sdm', estimateMicroIdr: estimate })).toMatchObject({ ok: true });
  });

  it("counts an assistant's own spend against its own cap only, never another assistant's nor the agent team's", async () => {
    await app.assistantSpendCap.update({ where: { assistantId: 'keuangan' }, data: { monthlyCapMicroIdr: 8n * RP } });
    await app.spendCap.create({ data: { scope: 'agent-team', monthlyCapMicroIdr: 1n * RP, changedBy: ACTOR } });
    expect(await reserveLlmSpend(app, { purpose: 'assistant:keuangan', estimateMicroIdr: estimate })).toMatchObject({ ok: true });
    // 5 + 5 passes the Rp8 cap of Keuangan.
    expect(await reserveLlmSpend(app, { purpose: 'assistant:keuangan', estimateMicroIdr: estimate })).toEqual({ ok: false, refusal: 'CAPPED_ASSISTANT' });
    // Another assistant is not touched by it, and the team cap of Rp1 (agents only) does not bind.
    expect(await reserveLlmSpend(app, { purpose: 'assistant:sdm', estimateMicroIdr: estimate })).toMatchObject({ ok: true });
    const state = await assistantCapState(app, 'keuangan');
    expect(state).toMatchObject({ capIdr: 8, spentIdr: 5, capped: false });
  });

  it('the global cap still binds an assistant, and a kill switch stops only that assistant', async () => {
    await app.spendCap.update({ where: { scope: 'llm' }, data: { monthlyCapMicroIdr: 6n * RP } });
    expect(await reserveLlmSpend(app, { purpose: 'assistant:sdm', estimateMicroIdr: estimate })).toMatchObject({ ok: true });
    expect(await reserveLlmSpend(app, { purpose: 'assistant:supervisor', estimateMicroIdr: estimate })).toEqual({ ok: false, refusal: 'CAPPED' });
    await app.spendCap.update({ where: { scope: 'llm' }, data: { monthlyCapMicroIdr: 10_000n * RP } });
    await setKillSwitch(app, { scope: 'assistant:keuangan', engaged: true, reason: 'uji', changedBy: ACTOR });
    expect(await reserveLlmSpend(app, { purpose: 'assistant:keuangan', estimateMicroIdr: estimate })).toEqual({ ok: false, refusal: 'SWITCHED_OFF' });
    expect(await reserveLlmSpend(app, { purpose: 'assistant:sdm', estimateMicroIdr: estimate })).toMatchObject({ ok: true });
  });

  describe('answer_trail', () => {
    const entity = randomUUID();
    const other = randomUUID();
    const entry = { legalEntityIds: [entity], actorId: ACTOR, actorRole: 'FINANCE', metricKeys: ['u04'], outcome: 'ANSWERED' as const, assistant: 'keuangan', intent: 'cash-cod', model: 'claude-haiku-5-5', costMicroIdr: 3_300_000n };
    const rows = (ids: string[]) => withLegalEntities(app, ids, (tx) => tx.answerTrail.findMany({ where: { assistant: { not: null } } }));

    it('takes the assistant and the intent, shows them only inside the legal entity, and counts per assistant and account', async () => {
      await recordAnswer(app, entry);
      expect(await rows([entity])).toMatchObject([{ assistant: 'keuangan', intent: 'cash-cod', metricKeys: ['u04'] }]);
      expect(await rows([other])).toEqual([]);
      const usage = await assistantUsage(app, [entity]);
      expect(usage.find((u) => u.id === 'keuangan')).toMatchObject({ answers: 1, users: [{ actorId: ACTOR, role: 'FINANCE', answers: 1, costIdr: 3 }] });
      expect(usage.find((u) => u.id === 'sdm')).toMatchObject({ answers: 0, users: [] });
      expect(await assistantUsage(app, [other])).toMatchObject([{ answers: 0 }, { answers: 0 }, { answers: 0 }]);
    });

    it('refuses a question where the intent goes, at the database too', async () => {
      await expect(withLegalEntities(app, [entity], (tx) => tx.answerTrail.create({ data: { ...entry, intent: 'berapa selisih kas Galaxy?' } }))).rejects.toThrow();
      await expect(withLegalEntities(app, [entity], (tx) => tx.answerTrail.create({ data: { ...entry, assistant: 'Keuangan' } }))).rejects.toThrow();
    });

    it('stays append only for the app', async () => {
      await recordAnswer(app, entry);
      await expect(withLegalEntities(app, [entity], (tx) => tx.answerTrail.updateMany({ data: { intent: 'x' } }))).rejects.toThrow();
      await expect(withLegalEntities(app, [entity], (tx) => tx.answerTrail.deleteMany())).rejects.toThrow();
    });
  });
});
