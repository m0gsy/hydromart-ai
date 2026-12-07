import { beforeEach, describe, expect, it, vi } from 'vitest';

// AI-18b: the form of "Simpan pilihan" and of the uploader's last step, read into attachClip, and of "Batalkan", read into
// cancelClip; act (src/app/klaim/act.ts) does the session, the access and the redirect back to the storyboard.
const act = vi.hoisted(() => vi.fn<(...a: unknown[]) => Promise<undefined>>(async () => undefined));
vi.mock('../klaim/act', async (orig) => ({ ...(await orig<typeof import('../klaim/act')>()), act }));
const attachClip = vi.hoisted(() => vi.fn(async () => ({ ok: true, done: 'CLIP_ATTACHED', id: 'x' })));
const cancelClip = vi.hoisted(() => vi.fn(async () => ({ ok: true, done: 'UPLOAD_CANCELLED', id: 'x' })));
vi.mock('@/lib/video/clips', () => ({ attachClip, cancelClip }));
const db = vi.hoisted(() => ({}));
vi.mock('@/lib/db', () => ({ prisma: db }));

import { attachClipAction, cancelUploadAction } from './actions';

const C = '0b6f3c2a-1d4e-4f5a-8b9c-0d1e2f3a4b5c';
const K = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const who = { sub: 'u', role: 'MARKETING' };
const access = { read: true, manage: false, stop: false, role: 'MARKETING' };

async function submit(fields: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  await attachClipAction(f);
  const [path, base, toItem, run] = act.mock.calls.at(-1)! as [string, string, boolean, (w: unknown, a: unknown) => Promise<unknown>];
  await run(who, access);
  return { path, base, toItem, call: attachClip.mock.calls.at(-1) as unknown[] };
}

beforeEach(() => vi.clearAllMocks());

describe('attachClipAction', () => {
  it('puts the chosen clip on the frame and comes back to the storyboard', async () => {
    const r = await submit({ id: C, frame: '2', klip: K });
    expect([r.path, r.base, r.toItem]).toEqual([`/video/${C}`, '/video', false]);
    expect(r.call).toEqual([db, who, access, C, 2, K]);
  });
  it('takes the clip off for an empty choice, trimmed', async () => {
    expect((await submit({ id: ` ${C} `, frame: '1', klip: '  ' })).call).toEqual([db, who, access, C, 1, null]);
  });
  it('goes back to /video for an id that is not a uuid, and leaves a bad frame to attachClip (NO_FRAME)', async () => {
    const r = await submit({ id: '../x', frame: 'abc', klip: K });
    expect(r.path).toBe('/video');
    expect(r.call![4]).toBeNaN();
    expect((await submit({ id: C, klip: K })).call![4]).toBe(0);
  });
});

describe('cancelUploadAction', () => {
  async function cancel(fields: Record<string, string>) {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    await cancelUploadAction(f);
    const [path, base, toItem, run] = act.mock.calls.at(-1)! as [string, string, boolean, (w: unknown, a: unknown) => Promise<unknown>];
    await run(who, access);
    return { path, base, toItem, call: cancelClip.mock.calls.at(-1) as unknown[] };
  }
  it('cancels the named upload of the post, trimmed, and comes back to the storyboard', async () => {
    const r = await cancel({ id: ` ${C} `, klip: ` ${K} ` });
    expect([r.path, r.base, r.toItem]).toEqual([`/video/${C}`, '/video', false]);
    expect(r.call).toEqual([db, who, access, C, K]);
  });
  it('goes back to /video for an id that is not a uuid, and leaves the ids to cancelClip (NO_ITEM)', async () => {
    const r = await cancel({ id: '../x' });
    expect(r.path).toBe('/video');
    expect(r.call).toEqual([db, who, access, '../x', '']);
  });
});
