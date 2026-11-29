// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const CHAT = '5a5a5a5a-5a5a-4a5a-8a5a-5a5a5a5a5a5a';
const DRAFT = '7b7b7b7b-7b7b-4b7b-8b7b-7b7b7b7b7b7b';
const CLAIM = '8c8c8c8c-8c8c-4c8c-8c8c-8c8c8c8c8c8c';
const ME = '11111111-1111-4111-8111-111111111111';

vi.mock('./draf-actions', () => ({ assistAction: vi.fn(), useDraftAction: vi.fn(), discardDraftAction: vi.fn() }));
const claimRows = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db', () => ({ prisma: { claim: { findMany: (...a: unknown[]) => claimRows(...a) } } }));
const tx = vi.hoisted(() => ({ assistDraft: { findFirst: vi.fn() } }));
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: string[], work: (t: typeof tx) => unknown) => work(tx) }));
vi.mock('./draf-facts', () => ({
  liveFacts: vi.fn(async () => [
    { id: CLAIM, text: 'Pesanan galon bisa diantar ke rumah pada jam kerja depot.', category: 'DUKUNGAN', figureKey: null, status: 'APPROVED', validFrom: '2026-01-01', validTo: null },
    { id: '9d9d9d9d-9d9d-4d9d-8d9d-9d9d9d9d9d9d', text: 'Kemitraan dibuka untuk calon mitra.', category: 'KEMITRAAN', figureKey: null, status: 'APPROVED', validFrom: '2026-01-01', validTo: null },
  ]),
}));

const { AssistPanel, replyFill } = await import('./draf-panel');

const ON = { ASSIST_ENABLED: 'true', ASSIST_NOTICE_OK: 'true' };
const base = { conversationId: CHAT, entityId: '3f1e2d4c-8b7a-4f60-9e21-5c4b3a291807', personId: ME, name: 'Budi', path: `/cs/${CHAT}` };
const text = async (node: Promise<React.ReactNode>) => {
  document.body.innerHTML = renderToStaticMarkup(<>{await node}</>);
  return document.body.textContent ?? '';
};
const row = (over: Record<string, unknown> = {}) => ({ id: DRAFT, kind: 'FAQ', body: 'Halo [NAMA], galon bisa diantar.', citedClaimIds: [CLAIM], ...over });

beforeEach(() => {
  vi.clearAllMocks();
  for (const [k, v] of Object.entries(ON)) vi.stubEnv(k, v);
  tx.assistDraft.findFirst.mockResolvedValue(null);
  claimRows.mockResolvedValue([{ id: CLAIM, text: 'Pesanan galon bisa diantar ke rumah pada jam kerja depot.' }]);
});

describe('the assist panel', () => {
  it('renders nothing, and reads nothing, while a switch is blank', async () => {
    vi.stubEnv('ASSIST_NOTICE_OK', '');
    expect(await text(AssistPanel({ ...base, audience: 'CS', q: {} }))).toBe('');
    expect(tx.assistDraft.findFirst).not.toHaveBeenCalled();
    expect(await replyFill({ ...base, audience: 'CS', q: { isi: DRAFT } })).toBeUndefined();
  });

  it('offers Saran balasan and Ringkas on number 2, and Draf balasan as well on number 3', async () => {
    const cs = await text(AssistPanel({ ...base, audience: 'CS', q: {} }));
    expect(cs).toContain('Saran balasan');
    expect(cs).toContain('Ringkasan percakapan');
    expect(cs).not.toContain('Draf balasan');
    const sales = await text(AssistPanel({ ...base, audience: 'SALES', q: {} }));
    expect(sales).toContain('Draf balasan');
  });

  it('shows the draft as a draft, its sources, the name put back, and Pakai and Buang', async () => {
    tx.assistDraft.findFirst.mockResolvedValueOnce(row()).mockResolvedValueOnce(null);
    const out = await text(AssistPanel({ ...base, audience: 'CS', q: { ai: 'DONE' } }));
    expect(out).toContain('Draf dari AI. Periksa sebelum kirim.');
    expect(out).toContain('Halo Budi, galon bisa diantar.');
    expect(out).toContain('Sumber: K1');
    expect(out).toContain('K1: Pesanan galon bisa diantar');
    expect(out).toContain('Pakai');
    expect(out).toContain('Buang');
    // Only the person's own, live draft is looked up.
    expect(tx.assistDraft.findFirst.mock.calls[0]![0].where).toMatchObject({ requestedBy: ME, discardedAt: null, usedAt: null });
  });

  it('shows a summary with Buang only: it is not a reply', async () => {
    tx.assistDraft.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce(row({ kind: 'SUMMARY', body: 'Pelanggan bertanya soal galon.', citedClaimIds: [] }));
    const out = await text(AssistPanel({ ...base, audience: 'CS', q: {} }));
    expect(out).toContain('Pelanggan bertanya soal galon.');
    expect(out).not.toContain('Pakai');
    expect(out).toContain('Buang');
  });

  it('says there is no official answer and offers the claims of that audience only', async () => {
    const out = await text(AssistPanel({ ...base, audience: 'CS', q: { ai: 'NO_MATCH' } }));
    expect(out).toContain('Belum ada jawaban resmi untuk ini; tulis sendiri.');
    expect(out).toContain('Pesanan galon bisa diantar');
    expect(out).not.toContain('Kemitraan dibuka');
  });

  it('tells the refusal without any raw reason', async () => {
    expect(await text(AssistPanel({ ...base, audience: 'CS', q: { ai: 'PERSONAL_DATA' } }))).toContain('Fitur ini belum aktif (izin pengiriman data belum ada).');
  });
});

describe('what goes into the reply box', () => {
  it('is the own draft with the name back, or a claim of the audience, and nothing otherwise', async () => {
    tx.assistDraft.findFirst.mockResolvedValueOnce({ body: 'Halo [NAMA].' });
    expect(await replyFill({ ...base, audience: 'CS', q: { isi: DRAFT } })).toBe('Halo Budi.');
    expect(tx.assistDraft.findFirst.mock.calls[0]![0].where).toMatchObject({ id: DRAFT, conversationId: CHAT, requestedBy: ME, discardedAt: null });
    tx.assistDraft.findFirst.mockResolvedValueOnce(null);
    expect(await replyFill({ ...base, audience: 'CS', q: { isi: DRAFT } })).toBeUndefined();
    expect(await replyFill({ ...base, audience: 'CS', q: { klaim: CLAIM } })).toBe('Pesanan galon bisa diantar ke rumah pada jam kerja depot.');
    expect(await replyFill({ ...base, audience: 'CS', q: { klaim: '9d9d9d9d-9d9d-4d9d-8d9d-9d9d9d9d9d9d' } })).toBeUndefined();
    expect(await replyFill({ ...base, audience: 'CS', q: { isi: 'not-a-uuid' } })).toBeUndefined();
  });
});
