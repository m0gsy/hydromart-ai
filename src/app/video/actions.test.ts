import { beforeEach, describe, expect, it, vi } from 'vitest';

// AI-18b: the form of "Simpan pilihan" and of the uploader's last step, read into attachClip, and of "Batalkan", read into
// cancelClip; act (src/app/klaim/act.ts) does the session, the access and the redirect back to the storyboard.
// AI-18c: "Dengar narasi", read into listen, and the narration cap on /video, read into setTtsCap.
// AI-18d: "Buat video", read into requestRender, which then has the queue worked after the answer, and the switch.
const act = vi.hoisted(() => vi.fn<(...a: unknown[]) => Promise<undefined>>(async () => undefined));
vi.mock('../klaim/act', async (orig) => ({ ...(await orig<typeof import('../klaim/act')>()), act }));
const attachClip = vi.hoisted(() => vi.fn(async () => ({ ok: true, done: 'CLIP_ATTACHED', id: 'x' })));
const cancelClip = vi.hoisted(() => vi.fn(async () => ({ ok: true, done: 'UPLOAD_CANCELLED', id: 'x' })));
vi.mock('@/lib/video/clips', () => ({ attachClip, cancelClip }));
const listen = vi.hoisted(() => vi.fn(async () => ({ ok: true, done: 'NARRATION_READY', id: 'x' })));
vi.mock('@/lib/video/narration', () => ({ listen }));
const setTtsCap = vi.hoisted(() => vi.fn(async () => ({ ok: true, done: 'TTS_CAP_SAVED', id: '' })));
vi.mock('@/lib/video/tts-cap', () => ({ setTtsCap }));
const render = vi.hoisted(() => ({
  requestRender: vi.fn(async (): Promise<unknown> => ({ ok: true, done: 'RENDER_QUEUED', id: 'x' })),
  setRenderSwitch: vi.fn(async () => ({ ok: true, done: 'RENDER_STOPPED', id: '' })),
  advanceRenders: vi.fn(async () => undefined),
}));
vi.mock('@/lib/video/render', () => render);
const after = vi.hoisted(() => vi.fn<(task: () => Promise<unknown>) => undefined>(() => undefined));
vi.mock('next/server', () => ({ after }));
const db = vi.hoisted(() => ({}));
vi.mock('@/lib/db', () => ({ prisma: db }));

import { attachClipAction, cancelUploadAction, listenAction, renderAction, renderSwitchAction, setTtsCapAction } from './actions';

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

describe('listenAction', () => {
  async function press(fields: Record<string, string>) {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    await listenAction(f);
    const [path, base, toItem, run] = act.mock.calls.at(-1)! as [string, string, boolean, (w: unknown, a: unknown) => Promise<unknown>];
    await run(who, access);
    return { path, base, toItem, call: listen.mock.calls.at(-1) as unknown[] };
  }
  it('makes the narration of the post, trimmed, and comes back to the storyboard', async () => {
    const r = await press({ id: ` ${C} ` });
    expect([r.path, r.base, r.toItem]).toEqual([`/video/${C}`, '/video', false]);
    expect(r.call).toEqual([db, access, C]);
  });
  it('goes back to /video for an id that is not a uuid, and leaves it to listen (NO_ITEM)', async () => {
    const r = await press({ id: '../x' });
    expect(r.path).toBe('/video');
    expect(r.call).toEqual([db, access, '../x']);
  });
});

describe('setTtsCapAction', () => {
  it('saves the cap as typed, trimmed, and comes back to /video', async () => {
    const f = new FormData();
    f.set('plafon', ' 30.000 ');
    await setTtsCapAction(f);
    const [path, base, toItem, run] = act.mock.calls.at(-1)! as [string, string, boolean, (w: unknown, a: unknown) => Promise<unknown>];
    expect([path, base, toItem]).toEqual(['/video', '/video', false]);
    await run(who, access);
    expect(setTtsCap.mock.calls.at(-1)).toEqual([db, who, access, '30.000']);
  });
});

describe('renderAction', () => {
  async function press(fields: Record<string, string>) {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    await renderAction(f);
    const [path, base, toItem, run] = act.mock.calls.at(-1)! as [string, string, boolean, (w: unknown, a: unknown) => Promise<unknown>];
    const result = await run(who, access);
    return { path, base, toItem, result, call: render.requestRender.mock.calls.at(-1) as unknown[] };
  }
  it('queues the videos of the post, trimmed, comes back to the storyboard, and works the queue after the answer', async () => {
    const r = await press({ id: ` ${C} ` });
    expect([r.path, r.base, r.toItem]).toEqual([`/video/${C}`, '/video', false]);
    expect(r.call).toEqual([db, who, access, C]);
    expect(r.result).toEqual({ ok: true, done: 'RENDER_QUEUED', id: 'x' });
    expect(after).toHaveBeenCalledTimes(1);
    expect(render.advanceRenders).not.toHaveBeenCalled();
    await after.mock.calls[0]![0]();
    expect(render.advanceRenders).toHaveBeenCalledWith(db);
  });
  it('logs a queue that fails after the answer, and throws nothing (the tick tries again)', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await press({ id: C });
    render.advanceRenders.mockRejectedValueOnce(Object.assign(new Error('db'), { name: 'PrismaClientKnownRequestError' }));
    await expect(after.mock.calls[0]![0]()).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith('video render: PrismaClientKnownRequestError');
    log.mockRestore();
  });
  it('starts nothing when the press is refused, and goes back to /video for an id that is not a uuid', async () => {
    render.requestRender.mockResolvedValueOnce({ ok: false, error: 'RENDER_BUSY' });
    expect((await press({ id: C })).result).toEqual({ ok: false, error: 'RENDER_BUSY' });
    expect(after).not.toHaveBeenCalled();
    render.requestRender.mockResolvedValueOnce({ ok: false, error: 'NO_ITEM' });
    const r = await press({ id: '../x' });
    expect(r.path).toBe('/video');
    expect(r.call).toEqual([db, who, access, '../x']);
  });
});

describe('renderSwitchAction', () => {
  async function flip(fields: Record<string, string>) {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    await renderSwitchAction(f);
    const [path, base, toItem, run] = act.mock.calls.at(-1)! as [string, string, boolean, (w: unknown, a: unknown) => Promise<unknown>];
    await run(who, access);
    return { path, base, toItem, call: render.setRenderSwitch.mock.calls.at(-1) as unknown[] };
  }
  it('stops with the reason, trimmed, and comes back to /video', async () => {
    const r = await flip({ aksi: 'stop', alasan: ' video rusak ' });
    expect([r.path, r.base, r.toItem]).toEqual(['/video', '/video', false]);
    expect(r.call).toEqual([db, who, access, true, 'video rusak']);
  });
  it('starts again for anything but stop (as the assistant switches), the reason left to setRenderSwitch', async () => {
    expect((await flip({ aksi: 'start', alasan: 'sudah baik' })).call).toEqual([db, who, access, false, 'sudah baik']);
    expect((await flip({})).call).toEqual([db, who, access, false, '']);
  });
});
