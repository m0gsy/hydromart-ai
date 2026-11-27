import { beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'FINANCE', depotId: null, exp: 0, token: 'jwt' })) }));
vi.mock('@/lib/db', () => ({ prisma: { tag: 'db' } }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/agents/access', () => ({ teamAccess: (...a: unknown[]) => access(...a) }));
const lib = vi.hoisted(() => ({ uploadMarket: vi.fn(), setCurrent: vi.fn(), saveAssumptions: vi.fn(), importHouseholds: vi.fn() }));
vi.mock('@/lib/area/upload', () => ({ uploadMarket: lib.uploadMarket, setCurrent: lib.setCurrent }));
vi.mock('@/lib/area/control', () => ({ saveAssumptions: lib.saveAssumptions, importHouseholds: lib.importHouseholds, HOUSEHOLD_BYTES: 1024 * 1024 }));

const actions = await import('./actions');

const form = (fields: Record<string, string | Blob>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const go = async (p: Promise<void>) => (await p.then(() => 'no redirect', (e: Error) => e.message)).replace(/^REDIRECT /, '');
const ok = (manage: boolean, role = 'DIREKTUR') => ({ kind: 'ok', read: true, manage, stop: false, role });

beforeEach(() => {
  vi.clearAllMocks();
  access.mockResolvedValue(ok(true));
});

describe('the Data pasar actions', () => {
  it('send back to the page with NOT_ALLOWED, and write nothing, when access is not "ok"', async () => {
    access.mockResolvedValue({ kind: 'none' });
    expect(await go(actions.uploadMarketAction(form({})))).toBe('/data-pasar/unggah?e=NOT_ALLOWED');
    expect(await go(actions.setCurrentAction(form({ dataset: 'x' })))).toBe('/data-pasar?e=NOT_ALLOWED');
    expect(await go(actions.saveAssumptionsAction(form({})))).toBe('/data-pasar/asumsi?e=NOT_ALLOWED');
    expect(await go(actions.importHouseholdsAction(form({})))).toBe('/data-pasar/asumsi?e=NOT_ALLOWED');
    access.mockResolvedValue({ kind: 'unavailable' });
    expect(await go(actions.uploadMarketAction(form({})))).toBe('/data-pasar/unggah?e=NOT_ALLOWED');
    for (const f of Object.values(lib)) expect(f).not.toHaveBeenCalled();
  });

  it('hand the person from the session and the role Ops just gave, never from the form', async () => {
    lib.uploadMarket.mockResolvedValue({ ok: true, done: 'UPLOADED', detail: { periode: '2026-11' } });
    access.mockResolvedValue(ok(true, 'SUPER_ADMIN'));
    const csv = new Blob(['a']);
    const url = await go(actions.uploadMarketAction(form({ csv, meta: new Blob(['b']), sub: 'someone-else', role: 'DIREKTUR' })));
    expect(url).toBe('/data-pasar?ok=UPLOADED&p=2026-11');
    const [db, who, a, files] = lib.uploadMarket.mock.calls[0] as [unknown, { sub: string; role: string }, { manage: boolean }, { csv: Blob; meta: Blob; laporan: Blob | null }];
    expect(db).toEqual({ tag: 'db' });
    expect(who).toEqual({ sub: ME, role: 'SUPER_ADMIN' });
    expect(a.manage).toBe(true);
    expect(files.csv.size).toBe(1);
    expect(files.laporan).toBeNull();
  });

  it('answer a refusal with its code and the checked facts, back on the upload page', async () => {
    lib.uploadMarket.mockResolvedValue({ ok: false, error: 'PII_VALUE', detail: { n: 7, kolom: 'name', berkas: 'csv' } });
    expect(await go(actions.uploadMarketAction(form({ csv: new Blob(['a']), meta: new Blob(['b']) })))).toBe('/data-pasar/unggah?e=PII_VALUE&n=7&k=name&f=csv');
  });

  it('make an older upload current from the hidden dataset id', async () => {
    lib.setCurrent.mockResolvedValue({ ok: true, done: 'CURRENT_SET', detail: { periode: '2026-10' } });
    expect(await go(actions.setCurrentAction(form({ dataset: ' d1 ' })))).toBe('/data-pasar?ok=CURRENT_SET&p=2026-10');
    expect(lib.setCurrent.mock.calls[0]?.[3]).toBe('d1');
  });

  it('read only the v: and t: fields as assumptions, and turn the depot exception into two of them', async () => {
    lib.saveAssumptions.mockResolvedValue({ ok: true, done: 'VERSION_SAVED', detail: { nomor: 4, bulan: '2026-12' } });
    const url = await go(
      actions.saveAssumptionsAction(
        form({ bulan: '2026-12', alasan: ' Survei ', survei: 'ya', 'v:hppIdr|all': '2600', 't:segment|cat:kos': 'AGEN', sub: 'x', depotKode: 'JKT-01', depotBiaya: '9000000', depotKapasitas: '' }),
      ),
    );
    expect(url).toBe('/data-pasar/asumsi?ok=VERSION_SAVED&v=4&m=2026-12');
    expect(lib.saveAssumptions.mock.calls[0]?.[3]).toEqual({
      effectiveFrom: '2026-12',
      note: 'Survei',
      fromSurvey: true,
      posted: { 'v:hppIdr|all': '2600', 't:segment|cat:kos': 'AGEN', 'v:fixedCostIdr|depot:JKT-01': '9000000', 'v:capacityGallons|depot:JKT-01': '' },
    });
  });

  it('refuse a households file that is missing or over 1 MB before reading it', async () => {
    expect(await go(actions.importHouseholdsAction(form({})))).toBe('/data-pasar/asumsi?e=NO_FILE');
    expect(await go(actions.importHouseholdsAction(form({ berkas: new Blob([new Uint8Array(1024 * 1024 + 1)]) })))).toBe('/data-pasar/asumsi?e=TOO_BIG');
    expect(lib.importHouseholds).not.toHaveBeenCalled();
    lib.importHouseholds.mockResolvedValue({ ok: false, error: 'BAD_HOUSEHOLDS', detail: { n: 3 } });
    expect(await go(actions.importHouseholdsAction(form({ berkas: new Blob(['kecamatanCode,households']) })))).toBe('/data-pasar/asumsi?e=BAD_HOUSEHOLDS&n=3');
  });
});
