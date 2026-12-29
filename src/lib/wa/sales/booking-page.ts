import { createHash } from 'node:crypto';

import type { PrismaClient } from '@/generated/prisma/client';
import { isAgentStopped } from '@/lib/agents/stopped';
import { readBody } from '@/lib/http-body';
import { clientIp, Limits } from '@/lib/leads/limits';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { waConfig } from '../config';
import { bookingEntity, bookingOn, bookingSecret, bookSlot, cancelBooking, checkLink, clockOf, confirmBooking, dateOf, liveBooking, openSlots } from './booking';
import { CLOSED_STAGES } from './gate';
import { SALES_SYSTEM_ACTOR } from './inbound';

/**
 * SA-6: the public booking page, /jadwal/<token>. HTML by hand (no framework page: its headers are set here, like the
 * site's handlers), no script, no third party: the CSP allows one inline style by its hash and a form that posts to this
 * origin. The token is the only credential (an HMAC of the prospect and an expiry); a wrong, expired or foreign token is
 * the same 404, a switch that is off is a body-less 404. Per-IP limits, no-store, noindex. Every word is fixed.
 */
const STYLE =
  'body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:24px;color:#10161f;background:#f2f4f7}main{max-width:36rem;margin:0 auto}h1{font-size:1.4rem}h2{font-size:1rem;margin:1.5rem 0 .5rem}button{font:inherit;padding:.6rem 1rem;margin:0 .5rem .5rem 0;min-height:48px;border:2px solid #0066cc;background:#FFFFFF;color:#0066cc;border-radius:6px;cursor:pointer}button:focus-visible{outline:3px solid #0066cc;outline-offset:2px}.note{padding:.75rem 1rem;border:2px solid #10161f;border-radius:6px;background:#ffffff}';
export const CSP = `default-src 'none'; style-src 'sha256-${createHash('sha256').update(STYLE).digest('base64')}'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`;
const HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};
const MAX_BODY = 2 * 1024;
const LISTED = 60;
const limits = new Limits();

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const html = (status: number, body: string, extra: Record<string, string> = {}): Response =>
  new Response(
    `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Jadwal ngobrol dengan Sales Hydromart</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`,
    { status, headers: { ...HEADERS, ...extra } },
  );
const TITLE = '<h1>Jadwal ngobrol dengan Sales</h1>';
const gone = (): Response => html(404, `${TITLE}<p class="note">Tautan ini tidak berlaku atau sudah kedaluwarsa. Minta tautan baru lewat WhatsApp Hydromart.</p>`);
const off = (): Response => new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

export type PageDeps = { db: PrismaClient; env?: Record<string, string | undefined>; now?: () => Date; later?: (work: () => Promise<unknown>) => void };
export const MESSAGES = {
  booked: 'Jadwal sudah dikonfirmasi.',
  cancelled: 'Jadwal dibatalkan. Kamu bisa memilih jadwal lain di bawah.',
  taken: 'Jadwal itu baru saja diambil, pilih yang lain.',
  has: 'Kamu sudah punya jadwal. Batalkan dulu jika ingin menggantinya.',
  failed: 'Jadwal belum bisa dipesan. Coba lagi atau pilih jadwal lain.',
  closed: 'Jadwal belum bisa dipesan saat ini.',
} as const;

/** `stopped`: Penjadwal was stopped by a person (/tim-ai), so no slot is listed, as in the chat; a live booking is still shown and can be cancelled. */
async function view(base: { db: PrismaClient; entity: string; prospectId: string; now: Date; stopped: boolean }, notice: string | null): Promise<Response | null> {
  const found = await withLegalEntities(base.db, [base.entity], async (tx) => {
    const p = await tx.prospect.findUnique({ where: { id: base.prospectId }, select: { stage: true, picAccountId: true } });
    if (!p || CLOSED_STAGES.includes(p.stage)) return null;
    const live = await liveBooking(tx, base.prospectId);
    return { live, slots: live || base.stopped ? [] : await openSlots(tx, p.picAccountId, base.now, LISTED) };
  });
  if (!found) return null;
  const head = TITLE + (notice ? `<p class="note" role="status">${esc(notice)}</p>` : '');
  if (found.live) {
    const at = found.live.slot.startsAt;
    return html(
      200,
      `${head}<p>Jadwal kamu: <strong>${esc(dateOf(at))} pukul ${esc(clockOf(at))} WIB</strong>.</p><form method="post"><input type="hidden" name="aksi" value="batal"><button type="submit">Batalkan jadwal</button></form>`,
    );
  }
  if (found.slots.length === 0) return html(200, `${head}<p>Belum ada jadwal kosong. Sales akan menghubungimu untuk menentukan waktu.</p>`);
  const days = new Map<string, { id: string; at: Date }[]>();
  for (const s of found.slots) days.set(dateOf(s.startsAt), [...(days.get(dateOf(s.startsAt)) ?? []), { id: s.id, at: s.startsAt }]);
  const list = [...days].map(([day, slots]) => `<h2>${esc(day)}</h2>${slots.map((s) => `<button type="submit" name="slot" value="${esc(s.id)}">${esc(clockOf(s.at))} WIB</button>`).join('')}`).join('');
  return html(200, `${head}<p>Pilih satu waktu, 30 menit. Semua jam dalam WIB.</p><form method="post"><input type="hidden" name="aksi" value="pesan">${list}</form>`);
}

const ownOrigin = (env: Record<string, string | undefined>): string | null => {
  try {
    return new URL(env.AI_WEB_URL ?? '').origin;
  } catch {
    return null;
  }
};

/** GET shows the page; POST books ("pesan") or cancels ("batal") and shows the page again with the outcome. */
export async function bookingPage(req: Request, token: string, deps: PageDeps): Promise<Response> {
  const env = deps.env ?? process.env;
  const secret = bookingSecret(env);
  const entity = bookingEntity(env);
  if (!bookingOn(env) || !secret || !entity) return off();
  const now = deps.now?.() ?? new Date();
  const post = req.method === 'POST';
  const key = `jadwal:${post ? 'post' : 'get'}:${clientIp(req.headers)}`;
  const wait = Math.ceil(limits.wait(key, post ? 20 : 60, 3_600_000) / 1000);
  if (wait > 0) return html(429, `${TITLE}<p class="note">Terlalu banyak permintaan. Coba lagi nanti.</p>`, { 'Retry-After': String(wait) });
  limits.add(key);
  const prospectId = checkLink(secret, token, now.getTime());
  if (!prospectId) return gone();
  const base = { db: deps.db, entity, prospectId, now };
  // The link is no way round the agent's own switch (the chat asks it in bookingTurn): asked once the token and the request are in order.
  const stopped = () => isAgentStopped(deps.db, 'penjadwal');
  if (!post) return (await view({ ...base, stopped: await stopped() }, null)) ?? gone();

  // The form is posted from this very page: a request that names another origin is not.
  const origin = req.headers.get('origin');
  // No Origin header: only a browser that says it is the same site (Sec-Fetch-Site) is let through.
  if (origin ? origin !== ownOrigin(env) : req.headers.get('sec-fetch-site') !== 'same-origin') return html(403, `${TITLE}<p class="note">Permintaan ditolak.</p>`);
  if (!(req.headers.get('content-type') ?? '').startsWith('application/x-www-form-urlencoded')) return html(415, `${TITLE}<p class="note">Permintaan ditolak.</p>`);
  const raw = await readBody(req, MAX_BODY);
  if (raw === null) return html(413, `${TITLE}<p class="note">Permintaan terlalu besar.</p>`);
  const form = new URLSearchParams(raw.toString('utf8'));
  const actor = { db: deps.db, entity, actor: SALES_SYSTEM_ACTOR, now };
  const paused = await stopped();
  let notice: string = MESSAGES.failed;
  if (form.get('aksi') === 'batal') {
    notice = (await cancelBooking(actor, { prospectId }, 'PROSPECT')).ok ? MESSAGES.cancelled : MESSAGES.failed;
  } else if (form.get('aksi') === 'pesan' && paused) {
    notice = MESSAGES.closed;
  } else if (form.get('aksi') === 'pesan') {
    const r = await bookSlot(actor, prospectId, form.get('slot') ?? '', 'LINK');
    notice = r.ok ? MESSAGES.booked : r.error === 'TAKEN' ? MESSAGES.taken : r.error === 'HAS_BOOKING' ? MESSAGES.has : MESSAGES.failed;
    // The WhatsApp confirmation goes after the answer, and only to a person who wrote on number 3 (never to a form lead).
    const cfg = r.ok ? waConfig(env, 'SALES') : null;
    if (r.ok && cfg?.ready && deps.later) {
      const bookingId = r.bookingId;
      deps.later(() => confirmBooking({ db: deps.db, cfg }, bookingId).catch((e: unknown) => console.error('wa booking: confirmation failed', (e as Error)?.name)));
    }
  }
  return (await view({ ...base, stopped: paused }, notice)) ?? gone();
}
