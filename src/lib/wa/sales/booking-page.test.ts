import { describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';
import { signLink } from './booking';
import { bookingPage, CSP, MESSAGES } from './booking-page';

const SECRET = 'k'.repeat(40);
const ENTITY = '00000000-0000-4000-8000-0000000000e1';
const PROSPECT = '00000000-0000-4000-8000-0000000000a1';
const SLOT = '00000000-0000-4000-8000-0000000000b1';
const NOW = new Date('2026-12-02T03:00:00Z'); // Wed 10:00 WIB
const ENV = { SALES_BOOKING_ENABLED: 'true', SALES_BOOKING_SECRET: SECRET, WA3_LEGAL_ENTITY_ID: ENTITY, AI_WEB_URL: 'https://ai.example' };
const token = signLink(SECRET, PROSPECT, NOW.getTime());

/** A database that answers the one read of the page: the prospect, no live booking, one open slot. `stopped`: Penjadwal's own switch is engaged. */
const fakeDb = (over: { stage?: string; live?: unknown; slots?: unknown[]; stopped?: boolean } = {}) => {
  const tx = {
    $executeRaw: vi.fn(async () => 0),
    // The one statement that takes a slot (bookSlot): no row back reads as taken.
    $queryRaw: vi.fn(async () => []),
    prospect: { findUnique: vi.fn(async () => ({ stage: over.stage ?? 'NEW', picAccountId: '00000000-0000-4000-8000-000000000014' })) },
    salesBooking: { findFirst: vi.fn(async () => over.live ?? null) },
    salesSlot: { findMany: vi.fn(async () => over.slots ?? [{ id: SLOT, startsAt: new Date('2026-12-03T02:00:00Z'), endsAt: new Date('2026-12-03T02:30:00Z'), accountId: ENTITY }]) },
  };
  const killSwitch = { count: vi.fn(async () => (over.stopped ? 1 : 0)) };
  return { db: { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx), killSwitch } as unknown as PrismaClient, tx, killSwitch };
};
let n = 0;
const ask = (path: string, init: RequestInit = {}) => new Request(`https://ai.example${path}`, { ...init, headers: { 'x-forwarded-for': `10.2.0.${++n}`, ...(init.headers as Record<string, string>) } });
const get = (t: string, db: PrismaClient, env: Record<string, string | undefined> = ENV) => bookingPage(ask(`/jadwal/${t}`), t, { db, env, now: () => NOW });

describe('the public booking page', () => {
  it('is a body-less 404 while off (blank switch, short secret, no entity)', async () => {
    const { db } = fakeDb();
    for (const env of [{}, { ...ENV, SALES_BOOKING_ENABLED: '' }, { ...ENV, SALES_BOOKING_SECRET: 'short' }, { ...ENV, WA3_LEGAL_ENTITY_ID: '' }]) {
      const res = await get(token, db, env);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe('Not Found');
    }
  });

  it('answers a wrong, tampered or expired token with the same 404 page, and reads nothing', async () => {
    const { db, tx } = fakeDb();
    const old = signLink(SECRET, PROSPECT, NOW.getTime() - 8 * 86_400_000);
    for (const t of ['x', `${token}0`, old, signLink('z'.repeat(40), PROSPECT, NOW.getTime())]) {
      const res = await get(t, db);
      expect(res.status).toBe(404);
      expect(await res.text()).toContain('tidak berlaku');
    }
    expect(tx.prospect.findUnique).not.toHaveBeenCalled();
  });

  it('shows the open slots grouped by day, with no script, strict headers and a style that matches its hash', async () => {
    const { db } = fakeDb();
    const res = await get(token, db);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('Kamis 3 Des');
    expect(body).toContain(`name="slot" value="${SLOT}"`);
    expect(body).toContain('09.00 WIB');
    expect(body).not.toMatch(/<script|<a |http-equiv/i);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(res.headers.get('content-security-policy')).toBe(CSP);
    expect(CSP).toMatch(/^default-src 'none'; style-src 'sha256-[A-Za-z0-9+/=]+'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'$/);
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('shows the live booking with a cancel button instead of slots, and says so for a closed prospect with the same 404', async () => {
    const live = { id: 'x', state: 'CONFIRMED', createdAt: NOW, slot: { id: SLOT, startsAt: new Date('2026-12-03T03:00:00Z'), accountId: ENTITY } };
    const body = await (await get(token, fakeDb({ live }).db)).text();
    expect(body).toContain('Kamis 3 Des pukul 10.00 WIB');
    expect(body).toContain('value="batal"');
    expect(body).not.toContain('name="slot"');
    expect((await get(token, fakeDb({ stage: 'LOST' }).db)).status).toBe(404);
  });

  it('lists no slot while Penjadwal is stopped, asking only its own switch, and still shows a live booking with its cancel button', async () => {
    const { db, killSwitch } = fakeDb({ stopped: true });
    const res = await get(token, db);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('Belum ada jadwal kosong');
    expect(body).not.toContain('name="slot"');
    expect(killSwitch.count).toHaveBeenCalledWith({ where: { scope: 'agent:penjadwal', engaged: true } });
    const live = { id: 'x', state: 'CONFIRMED', createdAt: NOW, slot: { id: SLOT, startsAt: new Date('2026-12-03T03:00:00Z'), accountId: ENTITY } };
    const held = await (await get(token, fakeDb({ stopped: true, live }).db)).text();
    expect(held).toContain('Kamis 3 Des pukul 10.00 WIB');
    expect(held).toContain('value="batal"');
  });

  it('limits one address to 60 reads an hour', async () => {
    const { db } = fakeDb();
    const same = () => bookingPage(new Request(`https://ai.example/jadwal/${token}`, { headers: { 'x-forwarded-for': '10.9.9.9' } }), token, { db, env: ENV, now: () => NOW });
    for (let i = 0; i < 60; i++) expect((await same()).status).toBe(200);
    const res = await same();
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  describe('POST', () => {
    const form = (fields: Record<string, string>, headers: Record<string, string> = {}) =>
      ask(`/jadwal/${token}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(fields).toString() });
    const post = (req: Request, db: PrismaClient) => bookingPage(req, token, { db, env: ENV, now: () => NOW });

    it('refuses another origin, another content type and a big body before touching the database', async () => {
      const { db, tx } = fakeDb();
      expect((await post(form({ aksi: 'pesan', slot: SLOT }, { origin: 'https://evil.example' }), db)).status).toBe(403);
      // No Origin: refused unless the browser says same-origin.
      expect((await post(form({ aksi: 'pesan', slot: SLOT }), db)).status).toBe(403);
      expect((await post(form({ aksi: 'pesan', slot: SLOT }, { 'sec-fetch-site': 'cross-site' }), db)).status).toBe(403);
      expect((await post(ask(`/jadwal/${token}`, { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }, body: '{}' }), db)).status).toBe(415);
      expect((await post(form({ aksi: 'pesan', slot: 'x'.repeat(5000) }, { 'sec-fetch-site': 'same-origin' }), db)).status).toBe(413);
      expect(tx.salesBooking.findFirst).not.toHaveBeenCalled();
    });

    it('takes no slot while Penjadwal is stopped and says so, and takes it again once the agent is on', async () => {
      const same = { 'sec-fetch-site': 'same-origin' };
      const stopped = fakeDb({ stopped: true });
      const body = await (await post(form({ aksi: 'pesan', slot: SLOT }, same), stopped.db)).text();
      expect(body).toContain(MESSAGES.closed);
      expect(body).toContain('Belum ada jadwal kosong');
      expect(body).not.toContain('name="slot"');
      expect(stopped.tx.$queryRaw).not.toHaveBeenCalled();
      const on = fakeDb();
      await post(form({ aksi: 'pesan', slot: SLOT }, same), on.db);
      expect(on.tx.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it('an unknown action or a malformed slot books nothing and says it failed', async () => {
      const { db } = fakeDb();
      for (const fields of [{ aksi: 'hapus' }, { aksi: 'pesan', slot: 'not-a-uuid' }, {}] as Record<string, string>[]) {
        const body = await (await post(form(fields, { 'sec-fetch-site': 'same-origin' }), db)).text();
        expect(body).toContain(MESSAGES.failed);
      }
    });
  });
});
