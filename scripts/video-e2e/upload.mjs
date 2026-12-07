// AI-18b in CI: a 150 MB clip sent in 8 MiB chunks through the BUILT standalone server (the image CI publishes), so any body
// cap or request timeout between the browser and the route shows here and not on a phone. Node built-ins only (the image job
// has no node_modules). This script stands in for hydromart-digital: it serves the signing keys and the person's team access,
// and signs the person's session itself. The app must already run with HYDROMART_API_URL at this script's MOCK_PORT.
//   APP_URL=http://localhost:3200 MOCK_PORT=9912 CONTENT_ID=<uuid of a VIDEO draft> node scripts/video-e2e/upload.mjs
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createServer, request } from 'node:http';

const APP = new URL(process.env.APP_URL ?? 'http://localhost:3200');
const PORT = Number(process.env.MOCK_PORT ?? 9912);
const CONTENT = process.env.CONTENT_ID ?? '';
const SUB = process.env.PERSON_ID ?? randomUUID();
const TOTAL = Number(process.env.CLIP_BYTES ?? 150 * 1024 * 1024);
const CHUNK = 8 * 1024 * 1024;
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(CONTENT)) throw new Error('CONTENT_ID must be the uuid of a VIDEO draft');

// hydromart-digital's part: ES256 keys under a kid, and a MARKETING person with read access.
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const KID = 'ci-video';
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: KID, use: 'sig', alg: 'ES256' };
const mock = createServer((req, res) => {
  const json = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  if (req.url === '/auth/api/v1/auth/jwks') return json(200, { keys: [jwk] });
  if (req.url === '/depot/api/v1/ai/team/access') return json(200, { read: true, manage: false, stop: false, role: 'MARKETING' });
  return json(404, {});
});
await new Promise((r) => mock.listen(PORT, '127.0.0.1', r));

const b64 = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const head = b64({ alg: 'ES256', kid: KID, typ: 'JWT' });
const body = b64({ iss: 'hydromart-auth', aud: 'hydromart-ai', sub: SUB, role: 'MARKETING', depotId: null, iat: now, nbf: now - 5, exp: now + 900 });
const jwt = `${head}.${body}.${sign('sha256', Buffer.from(`${head}.${body}`), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
// http://localhost: not secure, so the cookie has no __Host- prefix (src/lib/auth/login.ts cookieNames).
const COOKIE = `hm_ai_session=${jwt}`;

/** One HTTP call with any header (Origin included), the answer's status, headers and body. */
function call(method, path, { headers = {}, data } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(new URL(path, APP), { method, headers: { cookie: COOKIE, ...headers, ...(data ? { 'content-length': data.byteLength } : {}) } }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
    });
    req.on('error', reject);
    req.end(data);
  });
}
const fail = (why, r) => {
  console.error(`FAIL: ${why}${r ? ` (HTTP ${r.status}: ${r.body.toString('utf8').slice(0, 300)})` : ''}`);
  process.exit(1);
};

/** The file's bytes, made chunk by chunk (never 150 MB at once): an MP4 header, then a counter pattern. */
function bytesAt(offset, length) {
  const b = Buffer.alloc(length);
  for (let i = 0; i < length; i += 1) b[i] = (offset + i) % 251;
  const header = Buffer.from([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]); // ....ftypisom
  if (offset < header.length) header.copy(b, 0, offset, Math.min(header.length, offset + length));
  return b;
}

const origin = { origin: APP.origin };
const started = Date.now();
const begin = await call('POST', `/api/video/${CONTENT}/clips`, { headers: { ...origin, 'content-type': 'application/json' }, data: Buffer.from(JSON.stringify({ name: 'ci-150mb.mp4', size: TOTAL, type: 'video/mp4', attest: true })) });
if (begin.status !== 201) fail('POST clips', begin);
const clip = JSON.parse(begin.body.toString('utf8')).id;

// The origin is checked before anything is read: a chunk from elsewhere is refused.
const foreign = await call('PUT', `/api/video/${CONTENT}/clips/${clip}?offset=0`, { headers: { origin: 'https://elsewhere.example' }, data: bytesAt(0, 16) });
if (foreign.status !== 403) fail('a chunk from another origin must be 403', foreign);

const digest = createHash('sha256');
const put = (at, data) => call('PUT', `/api/video/${CONTENT}/clips/${clip}?offset=${at}`, { headers: { ...origin, 'content-type': 'application/octet-stream' }, data });
/** A chunk whose connection drops halfway through its body, as a phone that loses signal mid-chunk. */
const cut = (at, data) =>
  new Promise((resolve) => {
    const req = request(new URL(`/api/video/${CONTENT}/clips/${clip}?offset=${at}`, APP), { method: 'PUT', headers: { cookie: COOKIE, ...origin, 'content-type': 'application/octet-stream', 'content-length': data.byteLength } });
    req.on('error', () => undefined); // the drop itself
    req.write(data.subarray(0, data.byteLength / 2), () => {
      req.destroy();
      setTimeout(resolve, 1000); // time for the server to see the drop
    });
  });
for (let at = 0, n = 0; at < TOTAL; n += 1) {
  const piece = bytesAt(at, Math.min(CHUNK, TOTAL - at));
  if (n === 3) {
    // Mid-upload, as a phone that lost an answer or skipped ahead: the chunk sent again and a chunk past the place are both
    // refused with where the upload stands, nothing is written, and the status call says the same.
    for (const wrong of [at - CHUNK, at + 1]) {
      const r = await put(wrong, bytesAt(wrong, CHUNK));
      const a = JSON.parse(r.body.toString('utf8'));
      if (r.status !== 409 || a.code !== 'OFFSET' || a.bytes !== at) fail(`a chunk at ${wrong} while the upload stands at ${at} must be 409 OFFSET with ${at}`, r);
    }
    const st = await call('GET', `/api/video/${CONTENT}/clips/${clip}/status`);
    const b = JSON.parse(st.body.toString('utf8'));
    if (st.status !== 200 || b.status !== 'UPLOADING' || b.bytes !== at || b.declaredBytes !== TOTAL) fail('status mid-upload', st);
  }
  if (n === 5) {
    // Half a chunk then a dropped connection: none of it is kept, and the same chunk then goes in whole (the put below).
    await cut(at, piece);
    const st = await call('GET', `/api/video/${CONTENT}/clips/${clip}/status`);
    if (st.status !== 200 || JSON.parse(st.body.toString('utf8')).bytes !== at) fail(`status after a chunk cut halfway at ${at}`, st);
  }
  digest.update(piece);
  const r = await put(at, piece);
  if (r.status !== 200) fail(`chunk at ${at}`, r);
  const a = JSON.parse(r.body.toString('utf8'));
  if (a.bytes !== at + piece.byteLength) fail(`chunk at ${at} answered bytes ${a.bytes}`);
  at = a.bytes;
  if (at === TOTAL && a.status !== 'READY') fail(`the last chunk answered ${a.status}, not READY`);
}
console.log(`sent ${TOTAL} bytes in ${Math.ceil(TOTAL / CHUNK)} chunks in ${((Date.now() - started) / 1000).toFixed(1)} s`);

// A chunk sent again after the end is refused with where the upload stands (the browser then stops).
const again = await call('PUT', `/api/video/${CONTENT}/clips/${clip}?offset=0`, { headers: { ...origin }, data: bytesAt(0, 16) });
if (again.status !== 409 || JSON.parse(again.body.toString('utf8')).bytes !== TOTAL) fail('a chunk after READY must be 409 with the full size', again);

const status = await call('GET', `/api/video/${CONTENT}/clips/${clip}/status`);
const s = JSON.parse(status.body.toString('utf8'));
if (status.status !== 200 || s.status !== 'READY' || s.bytes !== TOTAL) fail('status after the last chunk', status);

// The player's ranges: the first bytes, and the last ones, as the browser asks for them.
const first = await call('GET', `/api/video/${CONTENT}/clips/${clip}`, { headers: { range: 'bytes=0-11' } });
if (first.status !== 206 || first.headers['content-range'] !== `bytes 0-11/${TOTAL}` || !first.body.equals(bytesAt(0, 12))) fail('range 0-11', first);
const last = await call('GET', `/api/video/${CONTENT}/clips/${clip}`, { headers: { range: 'bytes=-100' } });
if (last.status !== 206 || !last.body.equals(bytesAt(TOTAL - 100, 100))) fail('range -100', last);
if (first.headers['content-type'] !== 'video/mp4' || first.headers['x-content-type-options'] !== 'nosniff') fail('clip headers', first);
const outside = await call('GET', `/api/video/${CONTENT}/clips/${clip}`, { headers: { range: `bytes=${TOTAL}-` } });
if (outside.status !== 416) fail('a range past the end must be 416', outside);

// The whole file, read back, is the file that was sent.
const whole = await call('GET', `/api/video/${CONTENT}/clips/${clip}`);
if (whole.status !== 200 || whole.body.byteLength !== TOTAL || createHash('sha256').update(whole.body).digest('hex') !== digest.digest('hex')) fail('the whole clip read back differs', whole);

console.log(`clip ${clip} READY, ranges and the whole file read back`);
mock.close();
