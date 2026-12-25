// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

// AI-18b: the uploader in the browser against a fake server: the checks before anything is sent, 8 MiB chunks, resuming
// from what the server kept (after a lost answer, a dropped connection, a full disk or a reload), a lost upload started once
// more, and the clip put on the frame at the end. The player shows the clip's length and warns past 60 seconds.
const rethrow = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ unstable_rethrow: (e: unknown) => rethrow(e) }));

import { CHUNK_BYTES, MAX_CLIP_BYTES } from '@/lib/video/clip-rules';

import { ClipPlayer, ClipUploader, type Unfinished } from './clip-client';

const C = '0b6f3c2a-1d4e-4f5a-8b9c-0d1e2f3a4b5c';
const K = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const K2 = '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const MODIFIED = 1_733_500_000_000;
const MiB = 1024 * 1024;

/** A file that starts like an MP4 (ftyp at byte 4), of `size` bytes. */
function video(size: number, name = 'depot.mp4', type = 'video/mp4', modified = MODIFIED): File {
  const b = new Uint8Array(size);
  b.set([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70].slice(0, size));
  return new File([b], name, { type, lastModified: modified });
}

// The length the browser reads from a picked file: a number, or null when it cannot (the media element errors).
let seconds: number | null = 12;
const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!;
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(HTMLMediaElement.prototype, 'src', {
    configurable: true,
    get: src.get,
    set(this: HTMLMediaElement, v: string) {
      src.set!.call(this, v);
      queueMicrotask(() => {
        if (seconds === null) return void this.onerror?.(new Event('error'));
        Object.defineProperty(this, 'duration', { configurable: true, value: seconds });
        this.onloadedmetadata?.(new Event('loadedmetadata'));
      });
    },
  });
});
afterAll(() => Object.defineProperty(HTMLMediaElement.prototype, 'src', src));

type Reply = { status: number; body?: unknown } | 'drop' | Promise<{ status: number; body?: unknown }>;
type Call = { method: string; url: string; offset: number | null; size: number | null; json: Record<string, unknown> | null };
let calls: Call[] = [];
let answer: (c: Call) => Reply = () => ({ status: 500 });

/** A server that keeps what it was sent: POST opens an upload (ids in turn), PUT takes the next chunk only at its place. */
function server(stored = 0, ids: string[] = [K]) {
  return (c: Call): Reply => {
    if (c.method === 'POST') {
      stored = 0;
      return { status: 201, body: { id: ids.shift() } };
    }
    if (c.url.endsWith('/status')) return { status: 200, body: { status: 'UPLOADING', bytes: stored } };
    if (c.offset !== stored) return { status: 409, body: { code: 'OFFSET', message: 'x', bytes: stored } };
    stored += c.size ?? 0;
    return { status: 200, body: { status: 'UPLOADING', bytes: stored } };
  };
}

beforeEach(() => {
  seconds = 12;
  calls = [];
  answer = server();
  rethrow.mockReset();
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:clip');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = new URL(url, 'https://ai.example.test');
      const c: Call = {
        method: init?.method ?? 'GET',
        url,
        offset: u.searchParams.has('offset') ? Number(u.searchParams.get('offset')) : null,
        size: init?.body instanceof Blob ? init.body.size : null,
        json: typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null,
      };
      calls.push(c);
      const a = await answer(c);
      if (a === 'drop') throw new TypeError('Failed to fetch');
      return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body ?? {} };
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const puts = () => calls.filter((c) => c.method === 'PUT').map((c) => [c.offset, c.size]);
const posts = () => calls.filter((c) => c.method === 'POST');

async function mount(unfinished: Unfinished[] = [], attach: Mock<(f: FormData) => Promise<void>> = vi.fn(async () => undefined)) {
  const host = document.createElement('div');
  document.body.replaceChildren(host);
  const root = createRoot(host);
  await act(async () => root.render(<ClipUploader contentId={C} n={2} unfinished={unfinished} attach={attach} />));
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  return {
    host,
    attach,
    alert: () => host.querySelector('[role="alert"]')?.textContent ?? null,
    status: () => host.querySelector('[role="status"]')?.textContent ?? null,
    button: () => host.querySelector('button')!,
    pick: (file: File) =>
      act(async () => {
        Object.defineProperty(input, 'files', { configurable: true, value: [file] });
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }),
    tick: () => act(async () => host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()),
    send: () => act(async () => host.querySelector('button')!.click()),
  };
}
type Page = Awaited<ReturnType<typeof mount>>;

/** Lets the upload run (with fake timers: moves the clock `ms` at a time) until `done` holds. */
async function until(done: () => boolean, ms = 0) {
  for (let i = 0; i < 400 && !done(); i++) {
    await act(async () => {
      if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(ms);
      else await new Promise((r) => setTimeout(r, 0));
    });
  }
  expect(done()).toBe(true);
}
const finished = (p: Page) => () => p.attach.mock.calls.length > 0 || p.alert() !== null;
const start = async (file: File, unfinished: Unfinished[] = []) => {
  const p = await mount(unfinished);
  await p.pick(file);
  await p.tick();
  await p.send();
  return p;
};

describe('ClipPlayer', () => {
  it.each<[number, string]>([
    [30, 'depot pagi.mp4 · 0:30'],
    [75, 'depot pagi.mp4 · 1:15 · lebih dari 60 detik, akan ditolak saat video dibuat'],
    [Number.POSITIVE_INFINITY, 'depot pagi.mp4'],
  ])('shows a clip of %s seconds as %j', async (sec, caption) => {
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    await act(async () => createRoot(host).render(<ClipPlayer src={`/api/video/${C}/clips/${K}`} name="depot pagi.mp4" />));
    const v = host.querySelector('video')!;
    expect(v.getAttribute('src')).toBe(`/api/video/${C}/clips/${K}`);
    expect(host.querySelector('figcaption')!.textContent).toBe('depot pagi.mp4');
    Object.defineProperty(v, 'duration', { configurable: true, value: sec });
    await act(async () => v.dispatchEvent(new Event('loadedmetadata')));
    expect(host.querySelector('figcaption')!.textContent).toBe(caption);
  });
});

describe('ClipUploader: checks before anything is sent', () => {
  it('names the unfinished uploads of the person, and nothing when there are none', async () => {
    const p = await mount([{ id: K, name: 'separuh.mov', declared: 10, modified: null }]);
    expect(p.host.textContent).toContain('Unggahan yang belum selesai: separuh.mov. Pilih berkas yang sama untuk melanjutkannya.');
    expect((await mount()).host.textContent).not.toContain('belum selesai');
  });

  it('asks for a file, then for the tick', async () => {
    const p = await mount();
    await p.send();
    expect(p.alert()).toBe('Pilih berkas klip dulu.');
    await p.pick(video(100));
    await p.send();
    expect(p.alert()).toBe('Centang dulu pernyataan di atas tombol unggah.');
    expect(calls).toEqual([]);
  });

  it.each<[string, File, string]>([
    ['another type', video(100, 'klip.webm', 'video/webm'), 'Klip harus berkas video MP4 atau MOV dari ponsel.'],
    ['no type and no known extension', video(100, 'klip', ''), 'Klip harus berkas video MP4 atau MOV dari ponsel.'],
    ['an empty file', video(0), 'Klip paling besar 200 MB.'],
    ['a file over 200 MB', Object.defineProperty(video(100), 'size', { value: MAX_CLIP_BYTES + 1 }), 'Klip paling besar 200 MB.'],
    ['a file that does not start like a video', new File(['<html><script>'], 'depot.mp4', { type: 'video/mp4' }), 'Berkas ini bukan video MP4 atau MOV. Pilih rekaman dari kamera ponsel.'],
  ])('refuses %s without a call', async (_n, file, words) => {
    const p = await start(file);
    await until(() => p.alert() !== null);
    expect(p.alert()).toBe(words);
    expect(p.status()).toBeNull();
    expect(calls).toEqual([]);
  });

  it('refuses a clip longer than 60 seconds, read in the browser', async () => {
    seconds = 75;
    const p = await start(video(100));
    await until(() => p.alert() !== null);
    expect(p.alert()).toBe('Klip ini 1:15: paling lama 60 detik. Potong dulu di ponsel.');
    expect(calls).toEqual([]);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:clip');
  });
});

describe('ClipUploader: sending', () => {
  it('sends 20 MiB in three chunks, then puts the clip on the frame', async () => {
    const file = video(20 * MiB);
    const p = await start(file);
    await until(finished(p));
    expect(posts().map((c) => c.json)).toEqual([{ name: 'depot.mp4', size: 20 * MiB, type: 'video/mp4', attest: true, modified: MODIFIED }]);
    expect(puts()).toEqual([
      [0, CHUNK_BYTES],
      [CHUNK_BYTES, CHUNK_BYTES],
      [2 * CHUNK_BYTES, 4 * MiB],
    ]);
    expect(calls.filter((c) => c.method === 'PUT').every((c) => c.url.startsWith(`/api/video/${C}/clips/${K}?offset=`))).toBe(true);
    const form = p.attach.mock.calls[0]![0];
    expect([form.get('id'), form.get('frame'), form.get('klip')]).toEqual([C, '2', K]);
    expect(p.alert()).toBeNull();
    expect(p.status()).toBeNull();
    expect(rethrow).not.toHaveBeenCalled();
  });

  it('takes a .mov a phone gave no type as QuickTime, and goes on when the browser cannot read its length', async () => {
    seconds = null;
    const p = await start(video(100, 'IMG_0001.MOV', ''));
    await until(finished(p));
    expect(posts()[0]!.json).toMatchObject({ name: 'IMG_0001.MOV', type: 'video/quicktime' });
    expect(p.attach).toHaveBeenCalledTimes(1);
  });

  it('shows the progress and holds the button while a chunk is on its way', async () => {
    let release: (v: { status: number; body?: unknown }) => void = () => undefined;
    const sim = server();
    answer = (c) =>
      c.method === 'PUT' && c.offset === 0
        ? new Promise((r) => {
            release = r;
          })
        : sim(c);
    const p = await start(video(20 * MiB));
    await until(() => puts().length === 1);
    expect(p.status()).toBe('0,0 dari 20 MB terkirim');
    expect(p.button().disabled).toBe(true);
    expect(p.button().textContent).toBe('Mengunggah...');
    sim({ method: 'PUT', url: '', offset: 0, size: CHUNK_BYTES, json: null });
    release({ status: 200, body: { status: 'UPLOADING', bytes: CHUNK_BYTES } });
    await until(finished(p));
    expect(puts().map(([o]) => o)).toEqual([0, CHUNK_BYTES, 2 * CHUNK_BYTES]);
  });

  it('carries on from the place a 409 names, and stops sending when the server says the clip is done', async () => {
    const sim = server();
    let first = true;
    answer = (c) => {
      if (c.method === 'PUT' && first) {
        first = false;
        sim({ ...c }); // the server kept the chunk, but its answer was lost
        return { status: 409, body: { code: 'OFFSET', bytes: CHUNK_BYTES } };
      }
      return sim(c);
    };
    const p = await start(video(20 * MiB));
    await until(finished(p));
    expect(puts().map(([o]) => o)).toEqual([0, CHUNK_BYTES, 2 * CHUNK_BYTES]);

    calls = [];
    answer = (c) => (c.method === 'POST' ? { status: 201, body: { id: K } } : { status: 409, body: { code: 'DONE', bytes: 20 * MiB } });
    const q = await start(video(20 * MiB));
    await until(finished(q));
    expect(puts()).toEqual([[0, CHUNK_BYTES]]);
    expect(q.attach).toHaveBeenCalledTimes(1);
  });

  it('asks again to sign in on 401, and shows the words of any other refusal', async () => {
    answer = (c) => (c.method === 'POST' ? { status: 201, body: { id: K } } : { status: 401, body: { code: 'SESSION' } });
    const p = await start(video(100));
    await until(finished(p));
    expect(p.alert()).toBe('Sesi Anda berakhir. Muat ulang halaman, lalu pilih berkas yang sama: unggahan dilanjutkan dari bagian yang sudah tersimpan.');
    expect(p.status()).toBe('0,0 dari 0,0 MB terkirim'); // resumable: the progress stays
    expect(p.attach).not.toHaveBeenCalled();

    calls = [];
    answer = (c) => (c.method === 'POST' ? { status: 201, body: { id: K } } : { status: 415, body: { code: 'NOT_VIDEO', message: 'Berkas ini bukan video MP4 atau MOV. Unggah ulang klipnya.' } });
    const q = await start(video(100));
    await until(finished(q));
    expect(q.alert()).toBe('Berkas ini bukan video MP4 atau MOV. Unggah ulang klipnya.');
    expect(q.status()).toBeNull(); // the upload is over: no progress left behind
    expect(q.button().disabled).toBe(false);
    expect(puts()).toHaveLength(1);
  });

  it('shows why an upload could not start, without a progress bar', async () => {
    answer = () => ({ status: 507, body: { code: 'QUOTA', message: 'Ruang video penuh (20 GB). Hapus klip lama atau tunggu pembersihan.' } });
    const p = await start(video(100));
    await until(finished(p));
    expect(p.alert()).toBe('Ruang video penuh (20 GB). Hapus klip lama atau tunggu pembersihan.');
    expect(p.status()).toBeNull();
    expect(p.button().disabled).toBe(false);

    answer = () => 'drop';
    const q = await start(video(100));
    await until(finished(q));
    expect(q.alert()).toBe('Koneksi terputus. Coba lagi.');
    expect(q.status()).toBeNull();
  });

  it('stops on a full disk without trying again, keeps the progress, and goes on with the same upload when the same file is picked again', async () => {
    const sim = server();
    let full = true;
    const DISK = 'Penyimpanan server hampir penuh, jadi klip belum bisa diunggah. Kabari admin.';
    answer = (c) => (c.method === 'PUT' && c.offset === CHUNK_BYTES && full ? { status: 507, body: { code: 'DISK', message: DISK } } : sim(c));
    const p = await start(video(20 * MiB));
    await until(finished(p));
    expect(p.alert()).toBe(`${DISK} Bagian yang sudah terkirim tetap tersimpan: pilih berkas yang sama nanti untuk melanjutkan.`);
    expect(p.status()).toBe('8,0 dari 20 MB terkirim');
    expect(p.button().disabled).toBe(false);
    expect(puts().map(([o]) => o)).toEqual([0, CHUNK_BYTES]);
    full = false;
    await p.pick(video(20 * MiB));
    await p.send();
    await until(() => p.attach.mock.calls.length > 0);
    expect(posts()).toHaveLength(1); // the upload this page started, not a second one
    expect(calls.filter((c) => c.url.endsWith('/status'))).toHaveLength(1);
    expect(puts().map(([o]) => o)).toEqual([0, CHUNK_BYTES, CHUNK_BYTES, 2 * CHUNK_BYTES]);
    expect(p.attach.mock.calls[0]![0].get('klip')).toBe(K);
  });

  it('puts a finished clip on the frame again when its file is picked again on this page, without sending it twice', async () => {
    const p = await start(video(100));
    await until(finished(p));
    calls = [];
    answer = (c) => (c.url.endsWith('/status') ? { status: 200, body: { status: 'READY', bytes: 100, declaredBytes: 100 } } : { status: 500 });
    await p.pick(video(100));
    await p.send();
    await until(() => p.attach.mock.calls.length === 2);
    expect(calls.map((c) => [c.method, c.url])).toEqual([['GET', `/api/video/${C}/clips/${K}/status`]]);
    expect(p.attach.mock.calls[1]![0].get('klip')).toBe(K);
    expect(p.alert()).toBeNull();
  });

  it('starts a lost upload once more from the first byte, and stops on a second loss', async () => {
    const sim = server(0, [K, K2]);
    let lost = 1;
    answer = (c) => (c.method === 'PUT' && c.url.includes(K) && lost-- > 0 ? { status: 404, body: { code: 'NOT_FOUND', message: 'Klip atau naskah video tidak ditemukan.' } } : sim(c));
    const p = await start(video(100));
    await until(finished(p));
    expect(posts()).toHaveLength(2);
    expect(p.attach.mock.calls[0]![0].get('klip')).toBe(K2);

    calls = [];
    answer = (c) => (c.method === 'POST' ? { status: 201, body: { id: K } } : { status: 404, body: { code: 'NOT_FOUND', message: 'Klip atau naskah video tidak ditemukan.' } });
    const q = await start(video(100));
    await until(finished(q));
    expect(posts()).toHaveLength(2);
    expect(q.alert()).toBe('Klip atau naskah video tidak ditemukan.');
    expect(q.status()).toBeNull();
  });
});

describe('ClipUploader: a dropped connection', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));

  it('waits, asks where the server stands, and resumes from there', async () => {
    const sim = server();
    // The second chunk arrives but its answer is lost; the third drops, then meets a 503, then goes through.
    const plan: Record<number, ('kept' | 'drop' | 503)[]> = { [CHUNK_BYTES]: ['kept'], [2 * CHUNK_BYTES]: ['drop', 503] };
    answer = (c) => {
      const next = c.method === 'PUT' ? plan[c.offset!]?.shift() : undefined;
      if (next === 'kept') {
        sim(c);
        return 'drop';
      }
      if (next === 'drop') return 'drop';
      if (next === 503) return { status: 503, body: {} };
      return sim(c);
    };
    const p = await start(video(20 * MiB));
    await until(finished(p), 1000);
    expect(puts().map(([o]) => o)).toEqual([0, CHUNK_BYTES, 2 * CHUNK_BYTES, 2 * CHUNK_BYTES, 2 * CHUNK_BYTES]);
    expect(calls.filter((c) => c.url.endsWith('/status'))).toHaveLength(3);
    expect(p.attach).toHaveBeenCalledTimes(1);
  });

  it('gives up after 12 tries in a row, and says how to carry on', async () => {
    answer = (c) => (c.method === 'POST' ? { status: 201, body: { id: K } } : 'drop');
    const p = await start(video(100));
    await until(finished(p), 5000);
    expect(p.alert()).toBe('Koneksi terputus terlalu lama. Pilih berkas yang sama untuk melanjutkan unggahan.');
    expect(p.status()).not.toBeNull(); // resumable: the progress stays
    expect(puts()).toHaveLength(13);
    expect(p.attach).not.toHaveBeenCalled();
  });
});

describe('ClipUploader: after a reload', () => {
  const half = (over: Partial<Unfinished> = {}): Unfinished => ({ id: K, name: 'depot.mp4', declared: 20 * MiB, modified: MODIFIED, ...over });

  it('picks up the same file (name, size and its own time) from where the server stands', async () => {
    answer = server(CHUNK_BYTES);
    const p = await start(video(20 * MiB), [half()]);
    await until(finished(p));
    expect(posts()).toHaveLength(0);
    expect(calls[0]!.url).toBe(`/api/video/${C}/clips/${K}/status`);
    expect(puts().map(([o]) => o)).toEqual([CHUNK_BYTES, 2 * CHUNK_BYTES]);
    expect(p.attach.mock.calls[0]![0].get('klip')).toBe(K);
  });

  it('starts from the first byte when the status cannot be read, and the 409 then names the place', async () => {
    const sim = server(CHUNK_BYTES);
    answer = (c) => (c.url.endsWith('/status') ? { status: 503, body: {} } : sim(c));
    const p = await start(video(20 * MiB), [half()]);
    await until(finished(p));
    expect(posts()).toHaveLength(0);
    expect(puts().map(([o]) => o)).toEqual([0, CHUNK_BYTES, 2 * CHUNK_BYTES]);
    expect(p.attach.mock.calls[0]![0].get('klip')).toBe(K);
  });

  it.each<[string, Partial<Unfinished>]>([
    ['another name', { name: 'lain.mp4' }],
    ['another size', { declared: 20 * MiB + 1 }],
    ['another time', { modified: MODIFIED + 1 }],
    ['no time', { modified: null }],
  ])('starts a new upload for a file with %s', async (_n, over) => {
    const p = await start(video(20 * MiB), [half(over)]);
    await until(finished(p));
    expect(posts()).toHaveLength(1);
    expect(puts()[0]).toEqual([0, CHUNK_BYTES]);
  });
});

describe('ClipUploader: putting the clip on the frame', () => {
  it('hands a failed attach to Next first (a redirect passes), then says the clip is uploaded but not on the frame', async () => {
    const boom = new Error('boom');
    const p = await mount([], vi.fn<(f: FormData) => Promise<void>>(async () => Promise.reject(boom)));
    await p.pick(video(100));
    await p.tick();
    await p.send();
    await until(() => p.alert() !== null);
    expect(rethrow).toHaveBeenCalledWith(boom);
    expect(p.alert()).toBe('Klip sudah terunggah, tetapi belum terpasang di frame. Pilih klipnya di daftar klip frame ini, lalu Simpan pilihan.');
    expect(p.status()).toBeNull();
  });

  it('gives its button back when the attach redirects, so the clip can be changed without a reload', async () => {
    const away = new Error('NEXT_REDIRECT');
    rethrow.mockImplementation((e: unknown) => {
      throw e;
    });
    // Next catches the redirect the click handler throws; here nobody does.
    const caught = vi.fn((e: PromiseRejectionEvent | Error) => e);
    process.once('unhandledRejection', caught as never);
    const p = await mount([], vi.fn<(f: FormData) => Promise<void>>(async () => Promise.reject(away)));
    await p.pick(video(100));
    await p.tick();
    await p.send();
    await until(() => rethrow.mock.calls.length > 0 && !p.button().disabled);
    expect(p.button().textContent).toBe('Unggah klip ke frame ini');
    expect(p.status()).toBeNull();
    expect(p.alert()).toBeNull();
    await until(() => caught.mock.calls.length > 0);
    expect(caught.mock.calls[0]![0]).toBe(away);
  });
});
