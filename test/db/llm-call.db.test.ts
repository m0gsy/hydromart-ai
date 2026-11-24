import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { setKillSwitch } from '@/lib/llm-guard';
import { askLlm, budgetLedger, type LlmRequest, type TrailContext } from '@/lib/llm/call';
import { standIn, TEST_ENV } from '@/lib/llm/test-vendors';
import { describeDb, type FreshDatabase, freshDatabase } from './fresh-db';

// AI-8: every LLM call through llm-guard and the answer trail, on real Postgres as the app's role.
const ACTOR = randomUUID();
const RP = 1_000_000n;
const ENV = { ...TEST_ENV, LLM_ROUTES: 'ask=anthropic:claude-haiku-5-5' };
const request: LlmRequest = {
  purpose: 'ask',
  system: 'Jawab singkat.',
  messages: [{ role: 'user', content: 'Berapa omzet bulan ini?' }],
  maxOutputTokens: 500,
  personalData: false,
  numbers: { omzet: { value: 45_200_000, kind: 'rupiah', label: 'omzet bulan ini' } },
};

describeDb('AI-8: an LLM call through the guard and the trail, on real Postgres', () => {
  let db: FreshDatabase;
  let app: PrismaClient;
  // A legal entity of its own per test: the trail is append-only for the app, so each test reads
  // only the rows it wrote.
  let trail: TrailContext;
  const trails = () =>
    withLegalEntities(app, trail.legalEntityIds, (tx) => tx.answerTrail.findMany({ orderBy: { createdAt: 'asc' } }));
  const cap = (rupiah: bigint) =>
    app.spendCap.create({ data: { scope: 'llm', monthlyCapMicroIdr: rupiah * RP, changedBy: ACTOR } });

  beforeAll(async () => {
    db = await freshDatabase();
    app = db.app;
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await app.llmSpend.deleteMany();
    await app.spendCap.deleteMany();
    await app.killSwitch.deleteMany();
    trail = { legalEntityIds: [randomUUID()], actorId: ACTOR, actorRole: 'HEAD_OFFICE', metricKeys: ['revenue_net'] };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('reserves, calls, settles what the call cost and writes the trail', async () => {
    await cap(1_000n);
    const vendor = standIn(() => 'Omzet bulan ini {{omzet}}.');
    const result = await askLlm(app, { ...request, trail }, { env: ENV, fetchImpl: vendor.impl });
    expect(result).toMatchObject({ ok: true, text: 'Omzet bulan ini Rp45.200.000.', costMicroIdr: 3_300_000n });
    expect(await app.llmSpend.findMany()).toMatchObject([
      { purpose: 'ask', status: 'SETTLED', actualMicroIdr: 3_300_000n },
    ]);
    expect(await trails()).toMatchObject([
      { outcome: 'ANSWERED', model: 'claude-haiku-5-5', tokensIn: 1000, tokensOut: 200, costMicroIdr: 3_300_000n },
    ]);
  });

  it('makes no call while a kill switch is engaged, and the trail says so', async () => {
    await cap(1_000n);
    await setKillSwitch(app, { scope: 'ask', engaged: true, reason: 'uji', changedBy: ACTOR });
    const vendor = standIn(() => 'x');
    await expect(askLlm(app, { ...request, trail }, { env: ENV, fetchImpl: vendor.impl })).resolves.toEqual({
      ok: false,
      reason: 'SWITCHED_OFF',
    });
    expect(vendor.sent).toEqual([]);
    expect(await app.llmSpend.count()).toBe(0);
    expect(await trails()).toMatchObject([{ outcome: 'SWITCHED_OFF', model: null, costMicroIdr: null }]);
  });

  it('makes no call while no cap is set, and the trail says capped', async () => {
    const vendor = standIn(() => 'x');
    await expect(askLlm(app, { ...request, trail }, { env: ENV, fetchImpl: vendor.impl })).resolves.toEqual({
      ok: false,
      reason: 'NO_CAP',
    });
    expect(vendor.sent).toEqual([]);
    expect(await trails()).toMatchObject([{ outcome: 'CAPPED' }]);
  });

  it('gives the reservation back when the vendor turns the request away', async () => {
    await cap(1_000n);
    const result = await askLlm(app, { ...request, trail }, { env: ENV, fetchImpl: standIn(() => 400).impl });
    expect(result).toMatchObject({ ok: false, reason: 'VENDOR_ERROR' });
    expect(await app.llmSpend.findMany()).toMatchObject([{ status: 'RELEASED', actualMicroIdr: null }]);
    expect(await trails()).toMatchObject([{ outcome: 'FAILED', model: 'claude-haiku-5-5', costMicroIdr: null }]);
  });

  it('counts the whole reservation when the vendor fails with a 500: it may have worked on it', async () => {
    await cap(1_000n);
    const result = await askLlm(app, { ...request, trail }, { env: ENV, fetchImpl: standIn(() => 500).impl });
    expect(result).toMatchObject({ ok: false, reason: 'VENDOR_ERROR', detail: 'HTTP 500' });
    const [spend] = await app.llmSpend.findMany();
    expect(spend).toMatchObject({ status: 'SETTLED' });
    expect(spend?.actualMicroIdr).toBe(spend?.reservedMicroIdr);
  });

  it('counts the whole reservation when no answer came back', async () => {
    await cap(1_000n);
    const fetchImpl = (async () => {
      throw new DOMException('slow', 'TimeoutError');
    }) as typeof fetch;
    const result = await askLlm(app, { ...request, trail }, { env: ENV, fetchImpl });
    expect(result).toMatchObject({ ok: false, reason: 'NO_RESPONSE' });
    const [spend] = await app.llmSpend.findMany();
    expect(spend).toMatchObject({ status: 'SETTLED' });
    expect(spend?.actualMicroIdr).toBe(spend?.reservedMicroIdr);
    expect(await trails()).toMatchObject([{ outcome: 'FAILED', costMicroIdr: spend?.reservedMicroIdr }]);
  });

  describe('the evaluation harness, under its own purpose', () => {
    const evalRequest: LlmRequest = { ...request, purpose: 'eval' };
    const route = { routes: async () => 'anthropic:claude-haiku-5-5', env: TEST_ENV };

    it('reserves and settles against the same cap as every purpose, with no trail', async () => {
      await cap(1_000n);
      const vendor = standIn(() => 'Omzet bulan ini {{omzet}}.');
      const result = await askLlm(app, evalRequest, { ...route, fetchImpl: vendor.impl });
      expect(result).toMatchObject({ ok: true, costMicroIdr: 3_300_000n });
      expect(await app.llmSpend.findMany()).toMatchObject([{ purpose: 'eval', status: 'SETTLED', actualMicroIdr: 3_300_000n }]);
    });

    it('makes no call while its own switch, or the all switch, is engaged, and none with no cap', async () => {
      const vendor = standIn(() => 'x');
      await expect(askLlm(app, evalRequest, { ...route, fetchImpl: vendor.impl })).resolves.toEqual({ ok: false, reason: 'NO_CAP' });
      await cap(1_000n);
      for (const scope of ['eval', 'all']) {
        await setKillSwitch(app, { scope, engaged: true, reason: 'uji', changedBy: ACTOR });
        await expect(askLlm(app, evalRequest, { ...route, fetchImpl: vendor.impl })).resolves.toEqual({ ok: false, reason: 'SWITCHED_OFF' });
        await app.killSwitch.deleteMany();
      }
      expect(vendor.sent).toEqual([]);
    });

    it('keeps the run budget beside the cap: a refusal by either gives the other back', async () => {
      await cap(1_000n);
      const vendor = standIn(() => 'x');
      const tiny = budgetLedger(1n); // one micro-rupiah: no call fits
      await expect(askLlm(app, evalRequest, { ...route, fetchImpl: vendor.impl, budget: tiny })).resolves.toEqual({
        ok: false,
        reason: 'CAPPED',
      });
      expect(vendor.sent).toEqual([]);
      expect(await app.llmSpend.findMany()).toMatchObject([{ status: 'RELEASED' }]);
    });

    it('is the only purpose that may ask with no trail', async () => {
      await expect(askLlm(app, request, { env: ENV, fetchImpl: standIn(() => 'x').impl })).rejects.toThrow(/trail/);
    });
  });
});
