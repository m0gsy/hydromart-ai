import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '11111111-1111-4111-8111-111111111111';
const CHAT = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';
const ENTITY = '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
}));
vi.mock('@/lib/auth/session', () => ({ requireSession: vi.fn(async () => ({ sub: ME, role: 'MARKETING', depotId: null, exp: 0, token: 'jwt' })) }));
vi.mock('@/lib/db', () => ({ prisma: { tag: 'db' } }));
const access = vi.hoisted(() => vi.fn());
vi.mock('@/lib/crm/access', async (orig) => ({ ...(await orig<typeof import('@/lib/crm/access')>()), crmAccess: (...a: unknown[]) => access(...a) }));
vi.mock('@/lib/crm/pics', async (orig) => ({ ...(await orig<typeof import('@/lib/crm/pics')>()), picCandidates: vi.fn(async () => [{ id: ME, fullName: 'Ani Sales' }]) }));
const cs = vi.hoisted(() => ({ close: vi.fn(), markTemplate: vi.fn(), release: vi.fn(), reopen: vi.fn(), replyText: vi.fn(), setCap: vi.fn(), setPaused: vi.fn() }));
vi.mock('@/lib/wa/cs', async (orig) => ({ ...(await orig<typeof import('@/lib/wa/cs')>()), ...cs }));
const inbox = vi.hoisted(() => ({ passChat: vi.fn(), sendTemplate: vi.fn(), setAutomation: vi.fn(), takeChat: vi.fn() }));
vi.mock('@/lib/wa/sales/inbox', async (orig) => ({ ...(await orig<typeof import('@/lib/wa/sales/inbox')>()), ...inbox }));

const actions = await import('./actions');

const READY = {
  WA3_ENABLED: 'true',
  WA3_ACCESS_TOKEN: 'A'.repeat(40),
  WA3_APP_SECRET: 's'.repeat(40),
  WA3_VERIFY_TOKEN: 'v'.repeat(40),
  WA3_PHONE_NUMBER_ID: '888999000',
  WA3_WABA_ID: '300400500',
  WA3_GRAPH_VERSION: 'v21.0',
  WA3_LEGAL_ENTITY_ID: ENTITY,
};
const full = (over = {}) => ({ kind: 'full', settings: false, legalEntities: [{ id: ENTITY, name: 'PT Hydromart Kelola Profesional' }], ...over });
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const go = async (p: Promise<void>) => (await p.then(() => 'no redirect', (e: Error) => e.message)).replace(/^REDIRECT /, '');

beforeEach(() => {
  vi.clearAllMocks();
  for (const [k, v] of Object.entries(READY)) vi.stubEnv(k, v);
  access.mockResolvedValue(full());
});

describe('the file of actions', () => {
  it('exports only async functions: SWC refuses anything else in a use server file', () => {
    const source = readFileSync(new URL('./actions.ts', import.meta.url), 'utf8');
    const exported = source.split(String.fromCharCode(10)).filter((l) => l.startsWith('export '));
    expect(exported.length).toBeGreaterThan(8);
    expect(exported.filter((l) => !/^export async function /.test(l))).toEqual([]);
  });
});

describe('the gate of every action', () => {
  it('is a 404 while number 3 is off, before the person is asked about', async () => {
    vi.stubEnv('WA3_ENABLED', '');
    await expect(actions.takeAction(form({ id: CHAT }))).rejects.toThrow('NOT_FOUND');
    expect(access).not.toHaveBeenCalled();
  });
  it('refuses anyone without full access, and an entity the person does not hold, without touching a chat', async () => {
    access.mockResolvedValue({ kind: 'aggregate', legalEntities: full().legalEntities });
    expect(await go(actions.takeAction(form({ id: CHAT })))).toBe(`/calon-mitra/wa/${CHAT}?e=NOT_ALLOWED`);
    access.mockResolvedValue(full({ legalEntities: [{ id: '4a2e3d5c-9c8b-4e71-8f32-6d5c4b3a2918', name: 'PT Operator' }] }));
    expect(await go(actions.replyAction(form({ id: CHAT, teks: 'Halo' })))).toBe(`/calon-mitra/wa/${CHAT}?e=NOT_ALLOWED`);
    vi.stubEnv('WA3_APP_SECRET', '');
    access.mockResolvedValue(full());
    expect(await go(actions.closeAction(form({ id: CHAT })))).toBe(`/calon-mitra/wa/${CHAT}?e=NOT_READY`);
    expect(inbox.takeChat).not.toHaveBeenCalled();
    expect(cs.replyText).not.toHaveBeenCalled();
    expect(cs.close).not.toHaveBeenCalled();
  });
  it('makes a malformed id NOT_FOUND, never a database error', async () => {
    expect(await go(actions.takeAction(form({ id: 'x; drop' })))).toBe('/calon-mitra/wa?e=NOT_FOUND');
    expect(inbox.takeChat).not.toHaveBeenCalled();
  });
  it('wants the caps card to be a settings holder', async () => {
    expect(await go(actions.capAction(form({ kategori: 'MARKETING', batas: '10' })))).toBe('/calon-mitra/setelan?wae=NOT_ALLOWED');
    expect(cs.setCap).not.toHaveBeenCalled();
  });
});

describe('what the actions pass on', () => {
  it('runs Ambil on the SALES line, as the session person, named from hydromart\'s list', async () => {
    inbox.takeChat.mockResolvedValue({ ok: true, done: 'CLAIMED' });
    expect(await go(actions.takeAction(form({ id: CHAT, who: 'someone-else' })))).toBe(`/calon-mitra/wa/${CHAT}?ok=CLAIMED`);
    const [deps, ctx, who, id] = inbox.takeChat.mock.calls[0]!;
    expect(deps.cfg).toMatchObject({ ready: true, line: 'SALES', legalEntityId: ENTITY });
    expect(ctx).toMatchObject({ actor: ME, legalEntityIds: [ENTITY] });
    expect(who).toMatchObject({ id: ME, name: 'Ani Sales', reply: true, manage: false });
    expect(id).toBe(CHAT);
  });
  it('sends the pause from the settings card only after the box is ticked', async () => {
    access.mockResolvedValue(full({ settings: true }));
    expect(await go(actions.pauseAction(form({ aksi: 'jeda' })))).toBe('/calon-mitra/setelan?wae=BAD_INPUT');
    expect(cs.setPaused).not.toHaveBeenCalled();
    cs.setPaused.mockResolvedValue({ ok: true, done: 'PAUSED' });
    expect(await go(actions.pauseAction(form({ aksi: 'jeda', yakin: 'ya' })))).toBe('/calon-mitra/setelan?waok=PAUSED');
    expect(cs.setPaused.mock.calls[0]![2]).toBe(true);
  });
  it('takes the new PIC\'s name from hydromart, never from the form', async () => {
    inbox.passChat.mockResolvedValue({ ok: true, done: 'PASSED' });
    await go(actions.passAction(form({ id: CHAT, pic: ME.toUpperCase(), name: 'Pura-pura' })));
    expect(inbox.passChat.mock.calls[0]!.slice(3)).toEqual([CHAT, ME, 'Ani Sales']);
  });
});
