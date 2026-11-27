import { describe, expect, it } from 'vitest';

import { citation, loadSnapshot, periodParams, periodText, readSpecs, SPECS, whyNot } from './read';
import { ENTITY, metric, runFor, SDM_METRICS, SUPERVISOR_METRICS } from './test-fixtures';

describe('periodParams', () => {
  it('names each period the way the read API takes it, in WIB', () => {
    const today = '2026-11-18';
    expect(periodParams('mtd', today)).toEqual({ period: 'month', date: today });
    expect(periodParams('last', today)).toEqual({ period: 'month', date: '2026-10-31' });
    expect(periodParams('settled', today)).toEqual({ period: 'month', date: '2026-10-01' });
    expect(periodParams('beforeSettled', today)).toEqual({ period: 'month', date: '2026-09-30' });
    expect(periodParams('today', today)).toEqual({ period: 'day', date: today });
    expect(periodParams('days7', today)).toEqual({ from: '2026-11-12', to: today });
    expect(periodParams('days30', today)).toEqual({ from: '2026-10-20', to: today });
  });

  it('before the 8th the settled month is the one before last', () => {
    expect(periodParams('settled', '2026-11-05')).toEqual({ period: 'month', date: '2026-09-01' });
  });

  it('writes the period an answer really covered', () => {
    expect(periodText({ unit: 'month', from: '2026-11-01', to: '2026-11-30' })).toBe('November 2026');
    expect(periodText({ unit: 'day', from: '2026-11-18', to: '2026-11-18' })).toBe('18 Nov 2026');
    expect(periodText({ unit: 'range', from: '2026-11-12', to: '2026-11-18' })).toBe('12 Nov sampai 18 Nov 2026');
  });
});

describe('readSpecs', () => {
  it('reads the metrics asked for, as the person: one call each, with their token, split where the spec says', async () => {
    const { run, calls } = runFor(SDM_METRICS, 'HR');
    const gots = await readSpecs(run, 'sdm', ['H-01', 'H-02.prev']);
    expect(Object.keys(gots)).toEqual(['H-01', 'H-02.prev']);
    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.auth === 'Bearer jwt-of-the-person')).toBe(true);
    expect(calls.find((c) => c.query.get('metric') === 'H-02')?.query.get('date')).toBe('2026-09-30');
    expect(gots['H-01']!.view.data?.value).toMatchObject({ total: 42 });
  });

  it('asks for the depot split of the metrics that have one, and for nothing outside the assistant', async () => {
    const { run, calls } = runFor(SUPERVISOR_METRICS, 'SUPERVISOR');
    await readSpecs(run, 'supervisor', ['V-02', 'H-01', 'nope']);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.query.get('split')).toBe('depot');
    expect(calls[0]!.path).toBe('/dashboard/api/v1/ai/read/visits');
  });

  it('states each state as it is: belum_ada keeps HD reason, ditahan is hidden, neither is a zero', async () => {
    const { run } = runFor({ ...SDM_METRICS, 'H-01': { metricId: 'H-01', status: 'ditahan', value: null, reason: 'Karyawan di balik angka ini kurang dari 3.' } });
    const gots = await readSpecs(run, 'sdm');
    expect(gots['H-07']!.view.status).toMatchObject({ state: 'empty', reason: 'Turnover belum dihitung di mana pun.' });
    expect(gots['H-07']!.view.data).toBeNull();
    expect(gots['H-01']!.view.status.state).toBe('hidden');
    expect(whyNot(gots['H-01']!)).toBe('Karyawan di balik angka ini kurang dari 3.');
  });

  it('a 403 on one metric keeps the rest', async () => {
    const { run } = runFor({ ...SDM_METRICS, 'H-07': { status: 403 } });
    const gots = await readSpecs(run, 'sdm');
    expect(gots['H-07']!.view.status.state).toBe('denied');
    expect(gots['H-01']!.view.status.state).not.toBe('denied');
    expect(gots['H-01']!.view.data).not.toBeNull();
  });

  it('the visits group not being there yet (404) is belum_ada, never an outage; its 403 is denied with no request link', async () => {
    const { run } = runFor({ ...SUPERVISOR_METRICS, 'V-01': undefined, 'V-02': { status: 403 } });
    const gots = await readSpecs(run, 'supervisor');
    expect(gots['V-01']!.view.status).toMatchObject({ state: 'empty', reason: 'Data kunjungan belum tersedia.' });
    expect(gots['V-02']!.view.status).toMatchObject({ state: 'denied', requestHref: null });
    expect(gots['V-03']!.view.data).not.toBeNull();
  });

  it('an API that is down says "gagal dimuat, bukan nol", not zero', async () => {
    const { run } = runFor(SDM_METRICS, 'HR', { '/dashboard/api/v1/ai/read/hr': () => ({ status: 503 }), '/dashboard/api/v1/ai/read/scope': () => ({ status: 503 }) });
    const gots = await readSpecs(run, 'sdm', ['H-01']);
    expect(gots['H-01']!.view.status).toMatchObject({ state: 'empty', title: 'Gagal dimuat, bukan nol' });
    expect(gots['H-01']!.view.data).toBeNull();
  });
});

describe('loadSnapshot and the citation', () => {
  it('names the depots and the legal entities of the scope, and cites what was really read', async () => {
    const { run } = runFor(SDM_METRICS, 'HR');
    const snap = await loadSnapshot(run, 'sdm');
    expect(snap.legalEntityIds).toEqual([ENTITY]);
    expect(snap.depots.map((d) => d.name)).toEqual(['Depot Galaxy', 'Depot Bintara', 'Depot Kemang']);
    const said = citation(Object.values(snap.gots));
    expect(said).toContain('Sumber: ');
    expect(said).toBe('Sumber: H-01, 18 Nov 2026; H-02, Oktober 2026; H-02, September 2026');
    expect(said).not.toContain('H-07');
  });

  it('cites nothing when nothing was read', () => {
    expect(citation([])).toBe('');
  });

  it('every spec key of every assistant is a snapshot key the trail can hold', () => {
    for (const specs of Object.values(SPECS)) for (const [key, spec] of Object.entries(specs)) expect(key.startsWith(spec.id)).toBe(true);
    expect(metric('X', 1).metricId).toBe('X');
  });
});
