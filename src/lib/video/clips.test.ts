import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// AI-18b: what src/lib/video/clips.ts decides before and around its transaction, on a fake database: the refusals that
// never open one, the disk guard, the file an aborted upload leaves behind, and a full disk while a chunk is written.
// What happens inside the transaction runs against Postgres in test/db/ai18b-clips.db.test.ts.
const free = vi.hoisted(() => vi.fn<(dir: string) => Promise<number | null>>());
vi.mock('./files', async (orig) => ({ ...(await orig<typeof import('./files')>()), diskFree: (dir: string) => free(dir) }));

import { CHUNK_BYTES, MAX_CLIP_BYTES } from './clip-rules';
import { appendChunk, attachClip, beginClip, clipStatus, MAX_OPEN_UPLOADS } from './clips';
import { absPath, DISK_RESERVE_BYTES, relPath, startUpload, tmpOf } from './files';

const C = '0b6f3c2a-1d4e-4f5a-8b9c-0d1e2f3a4b5c';
const K = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const ME = { sub: '00000000-0000-4000-8000-0000000000e1', role: 'MARKETING' };
const marketing = { read: true, manage: false, stop: false, role: 'MARKETING' };
const ok = { name: 'depot.mp4', size: 100, type: 'video/mp4', attest: true };
const ftyp = () => Uint8Array.from([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 1, 2]);

/** A transaction client that answers in order: the post, then the quota's sum or the clip row. */
function fakeTx(rows: unknown[][], open = 0) {
  const queryRaw = vi.fn();
  for (const r of rows) queryRaw.mockResolvedValueOnce(r);
  return {
    $queryRaw: queryRaw,
    $executeRaw: vi.fn(async () => 1),
    videoClip: {
      count: vi.fn<(a: unknown) => Promise<number>>(async () => open),
      create: vi.fn<(a: { data: Record<string, unknown> }) => Promise<object>>(async () => ({})),
      update: vi.fn<(a: unknown) => Promise<object>>(async () => ({})),
      delete: vi.fn<(a: unknown) => Promise<object>>(async () => ({})),
    },
  };
}
/** A database whose transaction runs the callback on `tx`, then fails to commit when `commit` is false. */
const fakeDb = (tx: unknown, commit = true) => ({
  $transaction: vi.fn(async (fn: (t: unknown) => Promise<unknown>) => {
    const r = await fn(tx);
    if (!commit) throw new Error('commit failed');
    return r;
  }),
  videoClip: { findFirst: vi.fn() },
});
const draft = [{ format: 'VIDEO', status: 'DRAFT' }];

let dir = '';
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'ai18b-clips-'));
  vi.stubEnv('VIDEO_DATA_DIR', dir);
  vi.stubEnv('VIDEO_ENABLED', 'true');
  vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
  free.mockReset();
  free.mockResolvedValue(null);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

describe('beginClip', () => {
  it.each<[string, string, Record<string, unknown>, number, string]>([
    ['a post id that is not a uuid', 'x', ok, 404, 'NOT_FOUND'],
    ['no tick', C, { ...ok, attest: 'true' }, 400, 'NO_ATTEST'],
    ['another type', C, { ...ok, type: 'video/webm' }, 415, 'BAD_TYPE'],
    ['no type', C, { ...ok, type: undefined }, 415, 'BAD_TYPE'],
    ['size 0', C, { ...ok, size: 0 }, 413, 'BAD_SIZE'],
    ['a size that is not whole', C, { ...ok, size: 1.5 }, 413, 'BAD_SIZE'],
    ['a size as text', C, { ...ok, size: '100' }, 413, 'BAD_SIZE'],
    ['a size over 200 MB', C, { ...ok, size: MAX_CLIP_BYTES + 1 }, 413, 'BAD_SIZE'],
    ['no name', C, { ...ok, name: '  ' }, 400, 'BAD_NAME'],
  ])('refuses %s before the database', async (_n, content, input, status, code) => {
    const db = fakeDb(fakeTx([]));
    expect(await beginClip(db as never, ME, content, input)).toEqual({ ok: false, status, code });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('refuses with DISK when the upload would leave less than the reserve free, and goes on at exactly the reserve', async () => {
    free.mockResolvedValue(DISK_RESERVE_BYTES + 99);
    const db = fakeDb(fakeTx([draft, [{ used: 0n }]]));
    expect(await beginClip(db as never, ME, C, ok)).toEqual({ ok: false, status: 507, code: 'DISK' });
    expect(free).toHaveBeenCalledWith(dir);
    expect(db.$transaction).not.toHaveBeenCalled();
    free.mockResolvedValue(DISK_RESERVE_BYTES + 100);
    expect(await beginClip(db as never, ME, C, ok)).toMatchObject({ ok: true });
  });

  it('stores the file time only as a whole number of milliseconds from 0', async () => {
    for (const [modified, want] of [[1733500000000, 1733500000000n], [-1, null], [1.5, null], ['1', null], [Number.MAX_SAFE_INTEGER + 1, null], [undefined, null]] as const) {
      const tx = fakeTx([draft, [{ used: 0n }]]);
      expect(await beginClip(fakeDb(tx) as never, ME, C, { ...ok, modified })).toMatchObject({ ok: true });
      expect(tx.videoClip.create.mock.calls[0]![0]).toMatchObject({ data: { sourceModifiedMs: want, attestedBy: ME.sub, declaredBytes: 100n, ext: 'mp4', originalName: 'depot.mp4' } });
    }
  });

  it(`refuses a ${MAX_OPEN_UPLOADS + 1}th open upload of one person, and full quota, without a row or a file`, async () => {
    const many = fakeTx([draft, [{ used: 0n }]], MAX_OPEN_UPLOADS);
    expect(await beginClip(fakeDb(many) as never, ME, C, ok)).toEqual({ ok: false, status: 429, code: 'TOO_MANY' });
    expect(many.videoClip.count).toHaveBeenCalledWith({ where: { attestedBy: ME.sub, status: 'UPLOADING', purgedAt: null } });
    const full = fakeTx([draft, [{ used: BigInt(20 * 1024 ** 3 - 99) }]]);
    expect(await beginClip(fakeDb(full) as never, ME, C, ok)).toEqual({ ok: false, status: 507, code: 'QUOTA' });
    for (const t of [many, full]) expect(t.videoClip.create).not.toHaveBeenCalled();
    await expect(stat(path.join(dir, C))).rejects.toThrow();
  });

  it('removes the empty .tmp when the transaction fails after it was made', async () => {
    const tx = fakeTx([draft, [{ used: 0n }]]);
    await expect(beginClip(fakeDb(tx, false) as never, ME, C, ok)).rejects.toThrow('commit failed');
    const id = String(tx.videoClip.create.mock.calls[0]![0].data.id);
    await expect(stat(tmpOf(absPath(relPath(C, 'clips', id, 'mp4'))))).rejects.toThrow();
    await expect(stat(absPath(relPath(C, 'clips', id, 'mp4')))).rejects.toThrow();
  });
});

describe('appendChunk', () => {
  const clipRow = (over: Record<string, unknown> = {}) => [{ ext: 'mp4', status: 'UPLOADING', declared_bytes: 100n, bytes: 0n, attested_by: ME.sub, purged_at: null, ...over }];
  const abs = () => absPath(relPath(C, 'clips', K, 'mp4'));

  it.each<[string, string, string, string | null, number, number, string]>([
    ['a post id that is not a uuid', 'x', K, '0', 4, 404, 'NOT_FOUND'],
    ['a clip id that is not a uuid', C, 'x', '0', 4, 404, 'NOT_FOUND'],
    ['no offset', C, K, null, 4, 400, 'BAD_OFFSET'],
    ['an offset that is not a number', C, K, '1e3', 4, 400, 'BAD_OFFSET'],
    ['a negative offset', C, K, '-1', 4, 400, 'BAD_OFFSET'],
    ['an offset of 11 digits', C, K, '12345678901', 4, 400, 'BAD_OFFSET'],
    ['an empty chunk', C, K, '0', 0, 413, 'BAD_CHUNK'],
    ['a chunk over 8 MiB', C, K, '0', CHUNK_BYTES + 1, 413, 'BAD_CHUNK'],
  ])('refuses %s before the database', async (_n, content, clip, offset, size, status, code) => {
    const db = fakeDb(fakeTx([]));
    expect(await appendChunk(db as never, ME, content, clip, offset, new Uint8Array(size))).toEqual({ ok: false, status, code });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('answers a full disk as DISK (507), and passes any other failure on', async () => {
    const db = fakeDb(fakeTx([]));
    db.$transaction.mockRejectedValueOnce(Object.assign(new Error('no space'), { code: 'ENOSPC' }));
    expect(await appendChunk(db as never, ME, C, K, '0', ftyp())).toEqual({ ok: false, status: 507, code: 'DISK' });
    db.$transaction.mockRejectedValueOnce(Object.assign(new Error('io'), { code: 'EIO' }));
    await expect(appendChunk(db as never, ME, C, K, '0', ftyp())).rejects.toThrow('io');
  });

  it('is NOT_FOUND for another person, before anything is written', async () => {
    await startUpload(abs());
    const tx = fakeTx([draft, clipRow({ attested_by: '00000000-0000-4000-8000-0000000000e2' })]);
    expect(await appendChunk(fakeDb(tx) as never, ME, C, K, '0', ftyp())).toEqual({ ok: false, status: 404, code: 'NOT_FOUND' });
    expect((await readFile(tmpOf(abs()))).byteLength).toBe(0);
    expect(tx.videoClip.update).not.toHaveBeenCalled();
  });

  it('removes the file of an ended upload only once its row is gone for good', async () => {
    const page = new TextEncoder().encode('<html><script>');
    await startUpload(abs());
    // The delete rolls back: row and file both stay, and the same chunk can be refused again.
    const kept = fakeTx([draft, clipRow()]);
    await expect(appendChunk(fakeDb(kept, false) as never, ME, C, K, '0', page)).rejects.toThrow('commit failed');
    expect(kept.videoClip.delete).toHaveBeenCalledWith({ where: { id: K } });
    expect((await stat(tmpOf(abs()))).isFile()).toBe(true);
    const gone = fakeTx([draft, clipRow()]);
    expect(await appendChunk(fakeDb(gone) as never, ME, C, K, '0', page)).toEqual({ ok: false, status: 415, code: 'NOT_VIDEO' });
    await expect(stat(tmpOf(abs()))).rejects.toThrow();
  });
});

describe('clipStatus and attachClip refuse before the database', () => {
  it('clipStatus: ids that are not uuids', async () => {
    const db = fakeDb(fakeTx([]));
    expect(await clipStatus(db as never, ME, 'x', K)).toEqual({ ok: false, status: 404, code: 'NOT_FOUND' });
    expect(await clipStatus(db as never, ME, C, 'x')).toEqual({ ok: false, status: 404, code: 'NOT_FOUND' });
    expect(db.videoClip.findFirst).not.toHaveBeenCalled();
  });

  it.each<[string, typeof marketing, string, number, string | null, string]>([
    ['a reader who may not write (Finance)', { ...marketing, role: 'FINANCE' }, C, 1, null, 'NOT_ALLOWED'],
    ['a post id that is not a uuid', marketing, 'x', 1, null, 'NO_ITEM'],
    ['a clip id that is not a uuid', marketing, C, 1, 'x', 'NO_ITEM'],
    ['frame 0', marketing, C, 0, null, 'NO_FRAME'],
    ['a frame number that is not whole', marketing, C, 1.5, null, 'NO_FRAME'],
    ['no frame number', marketing, C, Number.NaN, null, 'NO_FRAME'],
  ])('attachClip: %s', async (_n, access, content, n, clip, error) => {
    const db = fakeDb(fakeTx([]));
    expect(await attachClip(db as never, ME, access, content, n, clip)).toEqual({ ok: false, error });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it('attachClip: nobody while the render switch is off, not even someone who manages the team', async () => {
    vi.stubEnv('VIDEO_RENDER_ENABLED', '');
    const db = fakeDb(fakeTx([]));
    expect(await attachClip(db as never, ME, { ...marketing, manage: true }, C, 1, null)).toEqual({ ok: false, error: 'NOT_ALLOWED' });
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});
