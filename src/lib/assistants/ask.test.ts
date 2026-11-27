import { describe, expect, it } from 'vitest';

import { envelope, SCOPE } from '@/lib/read/test-api';
import { AlarmThrottle } from '@/lib/n8n-failure';

import { ask, CAPPED_NOTICE, NO_KEY } from './ask';
import { AskLimiter, TOO_MANY } from './limits';
import { UNKNOWN } from './plan';
import { ASSISTANTS } from './registry';
import { ACTOR, D1, depsFor, ENTITY, fakeDb, KEUANGAN_METRICS, llmStandIn, routesFor, runFor, SDM_METRICS, session, SUPERVISOR_METRICS } from './test-fixtures';

const keuangan = ASSISTANTS.keuangan;
const sdm = ASSISTANTS.sdm;
const CHIP_COD = { chip: 'cash-cod' };

describe('without a key', () => {
  it('answers from the figures, says it is without AI, and why; the trail has the keys and no text', async () => {
    const { db, rows } = fakeDb();
    const { run } = runFor(KEUANGAN_METRICS, 'FINANCE');
    const reply = await ask({ assistant: keuangan, session: session('FINANCE'), run, input: CHIP_COD, deps: depsFor(db, { keyReady: async () => false }) });
    expect(reply).toMatchObject({ kind: 'answer', byAi: false, notice: NO_KEY });
    expect(reply.text).toContain('Dijawab tanpa AI');
    expect(reply.text).toContain('kekurangan setoran Rp500.000');
    expect(reply.sources).toBe('Sumber: U-04, November 2026');
    expect(rows).toEqual([expect.objectContaining({ assistant: 'keuangan', intent: 'cash-cod', metricKeys: ['u04'], outcome: 'ANSWERED', actorId: ACTOR, legalEntityIds: [ENTITY] })]);
    expect(Object.keys(rows[0]!).sort()).toEqual(['actorId', 'actorRole', 'assistant', 'intent', 'legalEntityIds', 'metricKeys', 'outcome']);
  });
});

describe('with a key', () => {
  it('words the facts, every figure filled by the app, and never asks for personal data', async () => {
    const { db, rows } = fakeDb();
    const { llm, sent } = llmStandIn(db, () => 'Kekurangan setoran COD bulan ini {{shortfall}}, paling besar di Depot Galaxy sebesar {{top_shortfall}}.');
    const { run } = runFor(KEUANGAN_METRICS, 'FINANCE');
    const reply = await ask({ assistant: keuangan, session: session('FINANCE'), run, input: CHIP_COD, deps: depsFor(db, { llm }) });
    expect(reply).toMatchObject({ kind: 'answer', byAi: true, notice: null });
    expect(reply.text).toBe('Kekurangan setoran COD bulan ini Rp500.000, paling besar di Depot Galaxy sebesar Rp400.000.');
    expect(reply.sources).toBe('Sumber: U-04, November 2026');
    // The model is shown the facts with placeholders, the slot values, and the assistant's own rules.
    expect(sent).toHaveLength(1);
    expect(sent[0]!.prompt).toContain('{{shortfall}}: kekurangan setoran COD, Rp500.000');
    expect(sent[0]!.prompt).toContain('Pembayaran, refund, dan koreksi dilakukan orang di hydromart');
    expect(sent[0]!.prompt).not.toContain('Gaji bulan ini');
    expect(sent[0]!.question).toBe('Berapa selisih kas COD bulan ini dan di depot mana terbesar?');
    // The trail row of the call: assistant, intent, metric keys and the model; no text.
    expect(rows).toEqual([expect.objectContaining({ assistant: 'keuangan', intent: 'cash-cod', metricKeys: ['u04'], outcome: 'ANSWERED', model: 'claude-haiku-5-5' })]);
  });

  it('the typed words never reach the vendor: a name and a phone typed in leave nothing, and the answer still follows the intent', async () => {
    const { db } = fakeDb();
    const { llm, sent } = llmStandIn(db, () => 'Hari terlambat bulan terakhir yang sudah tutup {{late}}.');
    const { run } = runFor(SDM_METRICS, 'HR');
    const reply = await ask({ assistant: sdm, session: session('HR'), run, input: { text: 'Berapa kali Budi Santoso terlambat? hubungi 0812-3456-7890' }, deps: depsFor(db, { llm }) });
    expect(reply).toMatchObject({ kind: 'answer', byAi: true, text: 'Hari terlambat bulan terakhir yang sudah tutup 30.' });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.question).toBe('Berapa hari terlambat bulan ini?');
    expect(sent[0]!.prompt).not.toMatch(/Budi|Santoso|0812|3456/);
  });

  it('a phone number typed into the question never reaches the vendor', async () => {
    const { db } = fakeDb();
    const { llm, sent } = llmStandIn(db, () => 'Kekurangan setoran COD {{shortfall}}.');
    const { run } = runFor(KEUANGAN_METRICS, 'FINANCE');
    await ask({ assistant: keuangan, session: session('FINANCE'), run, input: { text: 'Berapa kas COD? hubungi 0812-3456-7890' }, deps: depsFor(db, { llm }) });
    expect(sent[0]!.question).not.toContain('3456');
    expect(sent[0]!.prompt).not.toContain('3456');
  });

  it('a digit the model writes fails closed to the deterministic answer, said so', async () => {
    const { db, rows } = fakeDb();
    const { llm } = llmStandIn(db, () => 'Kekurangan sekitar 500 ribu rupiah.');
    const { run } = runFor(KEUANGAN_METRICS, 'FINANCE');
    const reply = await ask({ assistant: keuangan, session: session('FINANCE'), run, input: CHIP_COD, deps: depsFor(db, { llm }) });
    expect(reply).toMatchObject({ kind: 'answer', byAi: false });
    expect(reply.text).toContain('Dijawab tanpa AI');
    expect(reply.text).toContain('Rp500.000');
    expect(reply.text).not.toContain('sekitar 500 ribu');
    expect(rows).toEqual([expect.objectContaining({ outcome: 'FAILED', assistant: 'keuangan', intent: 'cash-cod' })]);
  });

  it('a vendor error falls back to the deterministic answer', async () => {
    const { db } = fakeDb();
    const { llm } = llmStandIn(db, () => 500);
    const { run } = runFor(KEUANGAN_METRICS, 'FINANCE');
    const reply = await ask({ assistant: keuangan, session: session('FINANCE'), run, input: CHIP_COD, deps: depsFor(db, { llm }) });
    expect(reply).toMatchObject({ kind: 'answer', byAi: false });
    expect(reply.notice).toContain('gagal dibuat');
  });

  it('a cap that is reached gives the notice and one alarm per assistant per month, not one per question', async () => {
    const { db, rows } = fakeDb();
    const { llm } = llmStandIn(db, () => 'tidak dipanggil', { reserve: async () => ({ ok: false, refusal: 'CAPPED_ASSISTANT' }) });
    const alarms: string[] = [];
    const deps = depsFor(db, { llm, alarms: new AlarmThrottle(), alarm: async (t) => alarms.push(t) });
    const go = async () => ask({ assistant: keuangan, session: session('FINANCE'), run: runFor(KEUANGAN_METRICS, 'FINANCE').run, input: CHIP_COD, deps });
    expect((await go()).notice).toBe(CAPPED_NOTICE);
    expect((await go()).notice).toBe(CAPPED_NOTICE);
    expect(alarms).toHaveLength(1);
    expect(alarms[0]).toContain('Asisten Keuangan');
    expect(alarms[0]).toContain('2026-11');
    expect(rows.map((r) => r.outcome)).toEqual(['CAPPED', 'CAPPED']);
  });

  it('the global llm cap has its own alarm, once a month, naming the global cap', async () => {
    const { db } = fakeDb();
    const { llm } = llmStandIn(db, () => 'x', { reserve: async () => ({ ok: false, refusal: 'CAPPED' }) });
    const alarms: string[] = [];
    const deps = depsFor(db, { llm, alarms: new AlarmThrottle(), alarm: async (t) => alarms.push(t) });
    const go = async () => ask({ assistant: keuangan, session: session('FINANCE'), run: runFor(KEUANGAN_METRICS, 'FINANCE').run, input: CHIP_COD, deps });
    await go();
    await go();
    expect(alarms).toHaveLength(1);
    expect(alarms[0]).toContain('Plafon LLM global');
    expect(alarms[0]).not.toContain('Asisten Keuangan: plafon bulanan');
  });

  it('the person past the written-answer limit is refused before the call', async () => {
    const { db } = fakeDb();
    const { run } = runFor(KEUANGAN_METRICS, 'FINANCE');
    const reply = await ask({ assistant: keuangan, session: session('FINANCE'), run, input: CHIP_COD, deps: depsFor(db, { mayLlm: async () => false }) });
    expect(reply).toMatchObject({ kind: 'limit', text: TOO_MANY });
  });
});

describe('what costs nothing', () => {
  it('a refusal reads nothing but the scope, calls no LLM and is written to the trail as REFUSED', async () => {
    const { db, rows } = fakeDb();
    const { run, calls } = runFor(SDM_METRICS, 'HR');
    const reply = await ask({ assistant: sdm, session: session('HR'), run, input: { text: 'Siapa karyawan yang paling sering terlambat?' }, deps: depsFor(db) });
    expect(reply).toMatchObject({ kind: 'refused', text: 'Asisten SDM hanya merekap angka kelompok. Saya tidak menilai atau menyebut karyawan.' });
    expect(calls.map((c) => c.path)).toEqual([SCOPE]);
    expect(rows).toEqual([expect.objectContaining({ outcome: 'REFUSED', intent: 'refused', assistant: 'sdm', metricKeys: [] })]);
  });

  it('a question it cannot place gets the polite refusal', async () => {
    const { db, rows } = fakeDb();
    const { run, calls } = runFor(SDM_METRICS, 'HR');
    const reply = await ask({ assistant: sdm, session: session('HR'), run, input: { text: 'Siapa presiden pertama?' }, deps: depsFor(db) });
    expect(reply).toMatchObject({ kind: 'unknown', text: UNKNOWN });
    expect(calls).toHaveLength(1);
    expect(rows[0]).toMatchObject({ intent: 'unknown', outcome: 'REFUSED' });
  });

  it('the glossary answers with a fixed text: no data, no LLM', async () => {
    const { db } = fakeDb();
    const { run, calls } = runFor(KEUANGAN_METRICS, 'FINANCE');
    const reply = await ask({ assistant: keuangan, session: session('FINANCE'), run, input: { chip: 'glossary' }, deps: depsFor(db) });
    expect(reply.text).toContain('bukan laba');
    expect(calls).toHaveLength(1);
  });

  it('an account past 60 asks an hour is refused before any read', async () => {
    const { db } = fakeDb();
    const { run, calls } = runFor(KEUANGAN_METRICS, 'FINANCE');
    const deps = depsFor(db, { limiter: new AskLimiter(1), keyReady: async () => false });
    await ask({ assistant: keuangan, session: session('FINANCE'), run, input: CHIP_COD, deps });
    const before = calls.length;
    const reply = await ask({ assistant: keuangan, session: session('FINANCE'), run, input: CHIP_COD, deps });
    expect(reply.kind).toBe('limit');
    expect(calls).toHaveLength(before);
  });

  it('with no legal entity in the scope there is nothing to answer from or to write a trail under', async () => {
    const { db, rows } = fakeDb();
    const { run } = runFor(KEUANGAN_METRICS, 'FINANCE', {
      ...routesFor(KEUANGAN_METRICS),
      [SCOPE]: (q) => ({ body: envelope({ metricId: 'meta.scope', period: { unit: 'day', from: q.get('date') ?? '', to: q.get('date') ?? '' }, unit: 'depot', value: 0, depots: [] }) }),
    });
    const reply = await ask({ assistant: keuangan, session: session('FINANCE'), run, input: CHIP_COD, deps: depsFor(db) });
    expect(reply.kind).toBe('nodata');
    expect(rows).toEqual([]);
  });
});

describe('Supervisor', () => {
  it('words the priority from the ranking, with the hold read from our own state', async () => {
    const { db } = fakeDb({ holds: [{ depotId: D1, status: 'ACTIVE' }] });
    const { run } = runFor(SUPERVISOR_METRICS, 'SUPERVISOR');
    const reply = await ask({ assistant: ASSISTANTS.supervisor, session: session('SUPERVISOR'), run, input: { chip: 'priority', depot: D1 }, deps: depsFor(db, { keyReady: async () => false }) });
    expect(reply.text).toContain('Depot Galaxy: penahanan mutu sedang aktif');
    expect(reply.sources).toContain('V-02');
  });
});
