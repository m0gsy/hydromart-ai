// AI-18d: how the web posts a render job to the worker on the private network. Not the global fetch: undici gives up when an
// answer's headers take more than 300 s, and the worker answers only once the MP4 is made (it ends its own job at 12 minutes,
// the web waits 13; plan section 2). node:http has no such limit, so the caller's signal is the only clock. The shape of fetch,
// so postJob's tests hand it a stand-in the same way. Plain http only: RENDER_URL is a bare http origin on the private network
// (http://render:3100), never a vendor. No redirect is followed (node:http follows none). A new connection per job (one job
// at a time, minutes apart, so no kept-alive socket the worker already closed). The signal ends it with its own reason, as
// fetch does: a TimeoutError after 13 minutes. Whatever the worker answers, it can only fail this call, never throw past it.
import { request } from 'node:http';
import { Readable } from 'node:stream';

/** Statuses whose answer has no body (the Response constructor refuses one). */
const NO_BODY: ReadonlySet<number> = new Set([204, 205, 304]);

export const workerFetch: typeof fetch = (input, init) =>
  new Promise<Response>((resolve, reject) => {
    if (typeof input !== 'string' && !(input instanceof URL)) throw new TypeError('workerFetch takes a URL');
    const url = new URL(input);
    if (url.protocol !== 'http:') throw new TypeError('workerFetch speaks plain http only');
    const body = init?.body ?? '';
    if (typeof body !== 'string') throw new TypeError('workerFetch sends a string body');
    const signal = init?.signal ?? undefined;
    const sent = new Headers(init?.headers);
    // The length is the body's own, in bytes; nothing else frames it.
    sent.delete('transfer-encoding');
    sent.set('content-length', String(Buffer.byteLength(body)));
    const req = request(url, { method: init?.method ?? 'GET', headers: Object.fromEntries(sent), agent: false, signal }, (res) => {
      try {
        const status = res.statusCode ?? 0;
        const headers = new Headers();
        for (const [name, value] of Object.entries(res.headers)) for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) headers.append(name, v);
        if (NO_BODY.has(status)) res.resume();
        resolve(new Response(NO_BODY.has(status) ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), { status, headers }));
      } catch (e) {
        res.destroy();
        reject(e);
      }
    });
    req.on('error', (e) => reject(signal?.aborted ? (signal.reason as unknown) : e));
    req.end(body);
  });
