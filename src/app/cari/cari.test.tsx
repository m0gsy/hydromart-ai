// @vitest-environment jsdom
// AK-4e: /cari against a fake read API and a fake database. The sections are async server components, so each is
// awaited on its own; the page itself is rendered to see which sections it opens for which reader.
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { cleanQuery } from '@/lib/search/cari';
import { fakeApi, healthyRoutes, D1, D2, D3, D4, NOW } from '@/lib/read/test-api';
import { Run, readerFor } from '@/lib/read/load';

type Row = { id: string; entity: string; fullName: string; city: string; stage: string; e164: string };
const E1 = '00000000-0000-4000-8000-000000000001';
const E2 = '00000000-0000-4000-8000-000000000002';
type AgentWhere = { OR: { name?: { contains: string }; description?: { contains: string } }[] };
const db = vi.hoisted(() => ({
  crm: { kind: 'full' as string, legalEntities: [] as { id: string; name: string }[] },
  team: { kind: 'ok' as string },
  rows: [] as Row[],
  agents: [] as { id: string; name: string; description: string; sortOrder: number }[],
  down: false,
  scope: [] as string[],
}));
vi.mock('@/lib/crm/access', () => ({ crmAccess: async () => db.crm }));
vi.mock('@/lib/agents/access', () => ({ teamAccess: async () => db.team }));
vi.mock('@/lib/auth/session', () => ({ requireSession: async () => ({ sub: 'x', role: 'HEAD_OFFICE', depotId: null, exp: 0, token: 'jwt' }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: () => undefined }),
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
}));

// A where of the shapes searchWhere builds, evaluated on a row; the fake transaction shows only the rows of the
// entities it was opened for (what row level security does in Postgres).
type W = { OR?: W[]; fullName?: { contains: string }; city?: { contains: string }; phones?: { some: { e164: string | { contains: string } } } };
const has = (t: string, c?: string) => c !== undefined && t.toLowerCase().includes(c.toLowerCase());
const hit = (w: W, r: Row): boolean => {
  if (w.OR) return w.OR.some((x) => hit(x, r));
  if (w.fullName) return has(r.fullName, w.fullName.contains);
  if (w.city) return has(r.city, w.city.contains);
  const e = w.phones?.some.e164;
  return typeof e === 'string' ? r.e164 === e : e ? r.e164.includes(e.contains) : false;
};
const visible = (w: W) => db.rows.filter((r) => db.scope.includes(r.entity) && hit(w, r));
const agents = (where: AgentWhere) => db.agents.filter((a) => where.OR.some((o) => has(a.name, o.name?.contains) || has(a.description, o.description?.contains)));
vi.mock('@/lib/db', () => ({
  prisma: {
    agent: {
      findMany: async ({ where, take }: { where: AgentWhere; take: number }) => {
        if (db.down) throw new Error('db down');
        return agents(where).slice(0, take);
      },
      count: async ({ where }: { where: AgentWhere }) => agents(where).length,
    },
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => {
      if (db.down) throw new Error('db down');
      return work({
        $executeRaw: async (_s: unknown, ids: string) => {
          db.scope = ids.split(',');
        },
        prospect: {
          count: async ({ where }: { where: W }) => visible(where).length,
          findMany: async ({ where, take }: { where: W; take: number }) => visible(where).slice(0, take).map((r) => ({ ...r, phones: [{ e164: r.e164 }] })),
        },
      });
    },
  },
}));

import CariPage from './page';
import { AgentSection, DepotSection, ProspectSection } from './sections';

const session = { sub: 'staff', role: 'HEAD_OFFICE', depotId: null, exp: 0, token: 'jwt' };
let fetchImpl: typeof fetch;
let n = 0; // a fresh account each time: the reader keeps a last-good answer per account
const run = () => new Run(readerFor({ ...session, sub: `staff-${(n += 1)}` }, fetchImpl).reader, Date.now(), 'HEAD_OFFICE', '/cari');
const heading = (html: string, name: string) => html.includes(`<h2 class="type-h2">${name}</h2>`);
async function text(node: Promise<React.ReactNode> | React.ReactNode): Promise<string> {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
}
const markup = async (q: string | undefined) => renderToStaticMarkup(await CariPage({ searchParams: Promise.resolve(q === undefined ? {} : { q }) }));
const full = [{ id: E1, name: 'PT Satu' }];

beforeAll(() => {
  process.env.AI_WEB_URL = 'https://ai.example.test';
  process.env.HYDROMART_WEB_URL = 'https://web.example.test';
  process.env.HYDROMART_API_URL = 'https://api.example.test';
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  db.crm = { kind: 'full', legalEntities: full };
  db.team = { kind: 'ok' };
  db.down = false;
  db.agents = [
    { id: 'kepala-tim', name: 'Kepala Tim', description: 'Memimpin agen lain', sortOrder: 1 },
    { id: 'konten', name: 'Agen Konten', description: 'Menulis kiriman', sortOrder: 2 },
  ];
  db.rows = [
    { id: 'p1', entity: E1, fullName: 'Budi Santoso', city: 'Bekasi', stage: 'NEW', e164: '+6281312342290' },
    { id: 'p2', entity: E2, fullName: 'Budi Hartono', city: 'Depok', stage: 'NEW', e164: '+6281399990000' },
  ];
  fetchImpl = fakeApi(healthyRoutes({ [D1]: 1, [D2]: 1, [D4]: 1 }, { [D1]: 1, [D2]: 1, [D3]: 1, [D4]: 1 })).impl;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the query', () => {
  it('is trimmed and must be 2 to 80 characters', () => {
    expect(cleanQuery('  ab ')).toBe('ab');
    expect(cleanQuery('a')).toBeNull();
    expect(cleanQuery('   ')).toBeNull();
    expect(cleanQuery(undefined)).toBeNull();
    expect(cleanQuery('x'.repeat(80))).toHaveLength(80);
    expect(cleanQuery('x'.repeat(81))).toBeNull();
  });

  it('asks for at least 2 letters on a short one, and reads nothing', async () => {
    const html = await markup('a');
    expect(html).toContain('Ketik minimal 2 huruf untuk mencari.');
    expect(heading(html, 'Depot')).toBe(false);
  });
});

describe('access per section', () => {
  it('opens all three for a reader of Tim AI with full CRM access', async () => {
    const html = await markup('budi');
    for (const s of ['Depot', 'Agen', 'Calon mitra']) expect(heading(html, s)).toBe(true);
  });

  it('shows no Agen section to a reader Tim AI does not let in', async () => {
    for (const kind of ['none']) {
      db.team = { kind };
      expect(heading(await markup('budi'), 'Agen')).toBe(false);
    }
  });

  it('shows no Calon mitra section, and no count, to an aggregate reader or one without access, for a name or a phone suffix', async () => {
    for (const kind of ['aggregate', 'none']) {
      db.crm = { kind, legalEntities: full };
      for (const q of ['budi', '2290']) {
        const html = await markup(q);
        expect(heading(html, 'Calon mitra')).toBe(false);
        expect(html).not.toContain('cocok');
        expect(html).not.toContain('belum bisa dicari: akses CRM');
      }
    }
  });

  it('says so, instead of nothing, when an access check cannot be read', async () => {
    db.crm = { kind: 'unavailable', legalEntities: [] };
    db.team = { kind: 'unavailable' };
    const html = await markup('budi');
    expect(html).toContain('Calon mitra belum bisa dicari: akses CRM tidak terbaca.');
    expect(html).toContain('Agen belum bisa dicari: akses Tim AI tidak terbaca.');
  });
});

describe('Depot', () => {
  it('matches code or label of the reader own scope, case-insensitively, linking to the depot', async () => {
    const t = await text(DepotSection({ run: run(), q: 'galaxy' }));
    expect(t).toContain('D01 · Depot Galaxy');
    expect(t).not.toContain('Bintara');
    expect(document.querySelector('a')?.getAttribute('href')).toBe(`/depot/${D1}`);
    expect(await text(DepotSection({ run: run(), q: 'd02' }))).toContain('Depot Bintara');
  });

  it('says what it found nothing for, escaped', async () => {
    const t = await text(DepotSection({ run: run(), q: '<b>zzz' }));
    expect(t).toContain('Tidak ada yang cocok dengan "<b>zzz".');
    expect(document.querySelector('b')).toBeNull();
  });

  it('renders a state when the scope read throws', async () => {
    // The read itself throws (not a failed answer the reader turns into a state): the section must still render its own state.
    const r = run();
    r.scope = (() => {
      throw new Error('boom');
    }) as Run['scope'];
    const t = await text(DepotSection({ run: r, q: 'galaxy' }));
    expect(t).toContain('Tidak bisa dibaca sekarang.');
    expect(t).not.toContain('Depot Galaxy');
  });

  it('renders a state when the scope cannot be read', async () => {
    fetchImpl = fakeApi({}).impl;
    const t = await text(DepotSection({ run: run(), q: 'galaxy' }));
    expect(t).not.toContain('Depot Galaxy');
    expect(t.length).toBeGreaterThan('Depot'.length);
  });
});

describe('Agen', () => {
  it('matches name or description and links to the agent', async () => {
    expect(await text(AgentSection({ q: 'KONTEN' }))).toContain('Agen Konten');
    expect(document.querySelector('a')?.getAttribute('href')).toBe('/tim-ai/konten');
    expect(await text(AgentSection({ q: 'memimpin' }))).toContain('Kepala Tim');
  });

  it('shows a state when the database fails', async () => {
    db.down = true;
    expect(await text(AgentSection({ q: 'agen' }))).toContain('Tidak bisa dibaca sekarang.');
  });
});

describe('Calon mitra', () => {
  it('gives full access name, city, stage and a masked phone, and no raw digits in the page', async () => {
    const t = await text(ProspectSection({ q: 'budi', entities: full }));
    expect(t).toContain('Budi Santoso');
    expect(t).toContain('Bekasi');
    expect(t).toContain('Lead Baru');
    expect(t).toContain('0813 •••• 2290');
    expect(document.body.innerHTML).not.toContain('81312342290');
    expect(document.body.innerHTML).not.toContain('1234');
    expect(document.querySelector('a')?.getAttribute('href')).toBe('/calon-mitra/p1');
  });

  it('matches the last digits of a phone, whole or partial', async () => {
    expect(await text(ProspectSection({ q: '2290', entities: full }))).toContain('Budi Santoso');
    expect(await text(ProspectSection({ q: '0813 1234 2290', entities: full }))).toContain('Budi Santoso');
    expect(await text(ProspectSection({ q: '9999', entities: full }))).toContain('Tidak ada yang cocok');
  });

  it('never shows a prospect of an entity the reader may not see (RLS)', async () => {
    expect(await text(ProspectSection({ q: 'budi', entities: full }))).not.toContain('Hartono');
    expect(await text(ProspectSection({ q: 'hartono', entities: full }))).toContain('Tidak ada yang cocok');
  });

  it('shows a state when the database fails', async () => {
    db.down = true;
    expect(await text(ProspectSection({ q: 'budi', entities: full }))).toContain('Tidak bisa dibaca sekarang.');
  });

  it('shows at most 10 rows and says how many more', async () => {
    db.rows = Array.from({ length: 13 }, (_, i) => ({ id: `p${i}`, entity: E1, fullName: `Budi ${i}`, city: 'Bekasi', stage: 'NEW', e164: '+6281312340000' }));
    const t = await text(ProspectSection({ q: 'budi', entities: full }));
    expect(document.querySelectorAll('li').length).toBe(10);
    expect(t).toContain('Lebih dari 10 hasil, persempit pencarian');
    expect(t).not.toContain('Budi 10');
  });
});

describe('privacy', () => {
  it('never passes the query to a logger, even when a read fails', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    db.down = true;
    await markup('rahasia-budi');
    await text(AgentSection({ q: 'rahasia-budi' }));
    await text(ProspectSection({ q: 'rahasia-budi', entities: full }));
    await text(DepotSection({ run: run(), q: 'rahasia-budi' }));
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain('rahasia');
  });
});
