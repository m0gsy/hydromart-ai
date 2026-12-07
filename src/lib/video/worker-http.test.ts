import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// AI-18d: how the web posts a render job, against a stand-in worker on 127.0.0.1 (the queue's own runs go through it on
// Postgres in test/db/ai18d-render.db.test.ts): the job as sent, the answer as read, no redirect followed, an answer with no
// body, a signal that runs out before or after the answer's headers, a hostile answer failing the call without throwing past
// it, and postJob letting go of an answer longer than the 4 KiB it reads.
const sendAlarm = vi.hoisted(() => vi.fn<(text: string) => Promise<boolean>>(async () => true));
vi.mock('@/lib/alarm', () => ({ sendAlarm }));

import { AlarmThrottle } from '@/lib/n8n-failure';

import { postJob, type RenderJob } from './render';
import { workerFetch } from './worker-http';

type Seen = { method: string | undefined; url: string | undefined; headers: IncomingMessage['headers']; body: string };
let answer: (res: ServerResponse) => void = (res) => res.writeHead(200).end('{}');
let seen: Seen[] = [];
let closed: Promise<void> = Promise.resolve();
let server: Server;
let base = '';

beforeAll(async () => {
  server = createServer((req, res) => {
    closed = new Promise((r) => req.socket.once('close', () => r()));
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      answer(res);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});
beforeEach(() => {
  seen = [];
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

/** Eleven characters, twelve bytes. */
const BODY = '{"job":"é"}';
const HEADERS = { authorization: 'Bearer t', 'content-type': 'application/json' };
const post = (init: RequestInit = {}) => workerFetch(new URL('/render', base), { method: 'POST', headers: HEADERS, body: BODY, ...init });
/** Whether the stand-in's end of the last connection closes within `ms`. */
const closesWithin = (ms: number) => Promise.race([closed.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))]);
const failure = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e as Error,
  );

describe('workerFetch', () => {
  it('sends the job as given, its length in bytes, on a connection of its own, and reads the answer back', async () => {
    answer = (res) => res.writeHead(422, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: false, code: 'CLIP_BAD' }));
    // A framing header of the caller's never goes out: the body's own length does.
    const res = await post({ headers: { ...HEADERS, 'transfer-encoding': 'chunked' } });
    expect([res.status, res.headers.get('content-type'), await res.json()]).toEqual([422, 'application/json', { ok: false, code: 'CLIP_BAD' }]);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/render', body: BODY, headers: { ...HEADERS, 'content-length': '12', connection: 'close' } });
    expect(seen[0]!.headers['transfer-encoding']).toBeUndefined();
  });

  it('follows no redirect, and reads an answer without a body as none', async () => {
    answer = (res) => res.writeHead(307, { location: 'http://example.com/render' }).end('moved');
    const moved = await post();
    expect([moved.status, moved.headers.get('location'), await moved.text()]).toEqual([307, 'http://example.com/render', 'moved']);
    expect(seen).toHaveLength(1);
    answer = (res) => res.writeHead(204).end();
    const empty = await post();
    expect([empty.status, empty.body]).toEqual([204, null]);
  });

  it("ends with the signal's own reason when the worker is slower, before the answer's headers or after them", async () => {
    answer = () => undefined;
    expect((await failure(post({ signal: AbortSignal.timeout(100) })))?.name).toBe('TimeoutError');
    // Headers sent, then the body stalls: the body read fails once the signal goes, it never hangs. Aborted by hand after
    // the headers, so a slow machine cannot run the clock out before them.
    answer = (res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{"ok":');
    };
    const stop = new AbortController();
    const res = await post({ signal: stop.signal });
    expect(res.status).toBe(200);
    stop.abort();
    expect(await failure(res.text())).toBeInstanceOf(Error);
  });

  it('fails the call, never throwing past it, on an answer it cannot take: headers too long for node, a status out of range', async () => {
    answer = (res) => res.writeHead(200, { 'x-long': 'x'.repeat(20 * 1024) }).end('{}');
    expect(await failure(post())).toBeInstanceOf(Error);
    // Node reads a status of 600; the Response refuses it inside the call's try.
    answer = (res) => res.writeHead(600, { 'content-type': 'application/json' }).end('{}');
    expect((await failure(post()))?.name).toBe('RangeError');
  });

  it('refuses what it does not send: TLS, a Request, a body that is not a string', async () => {
    await expect(workerFetch('https://127.0.0.1:1/render')).rejects.toThrow('workerFetch speaks plain http only');
    await expect(workerFetch(new Request(`${base}/render`))).rejects.toThrow('workerFetch takes a URL');
    await expect(post({ body: new Uint8Array([1]) })).rejects.toThrow('workerFetch sends a string body');
    expect(seen).toHaveLength(0);
  });
});

describe('postJob over workerFetch', () => {
  const job = JSON.parse(readFileSync('render/fixtures/job.json', 'utf8')) as RenderJob;
  const env = () => ({ RENDER_URL: base, RENDER_TOKEN: 'r'.repeat(40) });

  it('reads a finished video, with the token', async () => {
    answer = (res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, bytes: 4096, durationMs: 5000 }));
    expect(await postJob(job, env(), workerFetch, new AlarmThrottle(3_600_000))).toEqual({ kind: 'done', bytes: 4096, durationMs: 5000 });
    expect(seen.map((s) => [s.url, s.headers.authorization, JSON.parse(s.body) as unknown])).toEqual([['/render', `Bearer ${'r'.repeat(40)}`, job]]);
  });

  it('lets go of an answer longer than the 4 KiB it reads, said up front or streamed, instead of holding the connection', async () => {
    answer = (res) => {
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': '5000' });
      res.write('{"ok":true');
    };
    expect(await postJob(job, env(), workerFetch, new AlarmThrottle(3_600_000))).toEqual({ kind: 'failed', code: 'RENDER_FAILED' });
    expect(await closesWithin(2000)).toBe(true);
    answer = (res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write(`{"ok":true,"pad":"${'x'.repeat(5000)}`);
    };
    expect(await postJob(job, env(), workerFetch, new AlarmThrottle(3_600_000))).toEqual({ kind: 'failed', code: 'RENDER_FAILED' });
    expect(await closesWithin(2000)).toBe(true);
    expect(sendAlarm).not.toHaveBeenCalled();
  });
});
