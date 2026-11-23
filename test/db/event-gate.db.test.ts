import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { parseDelivery } from '@/lib/events/contract';
import { forwardDue, recordDelivery } from '@/lib/events/forward';
import { describeDb, freshDatabase, type FreshDatabase } from './fresh-db';

const N8N = { origin: 'http://n8n.test:5678', token: 't'.repeat(40) };
let db: FreshDatabase;


let n = 0;
function delivery(event = 'franchise.application_submitted') {
  n += 1;
  const app = `3f1e2d4c-8b7a-4f60-9e21-${String(n).padStart(12, '0')}`;
  const parsed = parseDelivery(
    JSON.stringify({
      id: '7d0c8a52-5f5e-4c51-9a4e-2b9e0f6f3a11',
      event,
      occurredAt: '2026-11-23T02:15:00.000Z',
      eventId: `${event}:${app}`,
      data: { applicationId: app, city: 'Bekasi', province: 'Jawa Barat' },
    }),
  );
  if (parsed.kind === 'unusable') throw new Error('test event does not parse');
  return parsed;
}

const answering = (status: number) => vi.fn(async () => new Response(null, { status }));

async function row(eventId: string) {
  const [r] = await db.owner.$queryRaw<
    { state: string; attempts: number; due_in: number | null; last_error: string | null; forwarded: boolean; alerted: boolean }[]
  >`SELECT state::text, attempts, extract(epoch FROM next_attempt_at - now())::float AS due_in, last_error,
           forwarded_at IS NOT NULL AS forwarded, alerted_at IS NOT NULL AS alerted
    FROM hd_events WHERE event_id = ${eventId}`;
  return r;
}

const makeDue = (eventId: string) =>
  db.owner.$executeRaw`UPDATE hd_events SET next_attempt_at = now() - interval '1 second' WHERE event_id = ${eventId}`;

describeDb('the event gate on Postgres', () => {
  beforeAll(async () => {
    db = await freshDatabase();
  }, 180_000);
  afterAll(async () => db?.drop());
  beforeEach(async () => {
    await db.owner.$executeRawUnsafe('TRUNCATE hd_events');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('records an event once: the repeat is a no-op, as the app role', async () => {
    const parsed = delivery();
    await expect(recordDelivery(db.app, parsed)).resolves.toBe(true);
    await expect(recordDelivery(db.app, parsed)).resolves.toBe(false);
    expect(await row(parsed.envelope.eventId)).toMatchObject({ state: 'PENDING', attempts: 0 });
  });

  it('hands an event to its n8n webhook with the token and exactly its payload, then marks it FORWARDED', async () => {
    const parsed = delivery();
    await recordDelivery(db.app, parsed);
    const fetchImpl = answering(200);
    await expect(forwardDue({ db: db.app, n8n: N8N, fetchImpl, alarm: vi.fn() })).resolves.toEqual({ forwarded: 1, failed: 0 });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://n8n.test:5678/webhook/hd-franchise-application-submitted');
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${N8N.token}`);
    expect(init.redirect).toBe('manual');
    expect(JSON.parse(String(init.body))).toEqual({
      eventId: parsed.envelope.eventId,
      event: 'franchise.application_submitted',
      occurredAt: '2026-11-23T02:15:00.000Z',
      data: parsed.kind === 'known' ? parsed.payload : null,
    });
    expect(await row(parsed.envelope.eventId)).toMatchObject({ state: 'FORWARDED', forwarded: true, last_error: null });
    await expect(forwardDue({ db: db.app, n8n: N8N, fetchImpl, alarm: vi.fn() })).resolves.toEqual({ forwarded: 0, failed: 0 });
  });

  it('backs off after a failure, keeps the reason without the body, and alarms once at the third try', async () => {
    const parsed = delivery();
    const id = parsed.envelope.eventId;
    await recordDelivery(db.app, parsed);
    const alarm = vi.fn(async () => true);
    const failing = answering(500);

    await forwardDue({ db: db.app, n8n: N8N, fetchImpl: failing, alarm });
    let r = await row(id);
    expect(r).toMatchObject({ state: 'PENDING', attempts: 1, last_error: 'n8n answered HTTP 500', alerted: false });
    expect(r?.due_in).toBeGreaterThan(25);
    expect(r?.due_in).toBeLessThanOrEqual(30);
    // Not due yet: nothing is claimed.
    await expect(forwardDue({ db: db.app, n8n: N8N, fetchImpl: failing, alarm })).resolves.toEqual({ forwarded: 0, failed: 0 });

    await makeDue(id);
    await forwardDue({ db: db.app, n8n: N8N, fetchImpl: failing, alarm });
    expect((await row(id))?.due_in).toBeGreaterThan(55);
    expect(alarm).not.toHaveBeenCalled();

    await makeDue(id);
    await forwardDue({ db: db.app, n8n: N8N, fetchImpl: failing, alarm });
    r = await row(id);
    expect(r).toMatchObject({ attempts: 3, alerted: true });
    expect(alarm).toHaveBeenCalledTimes(1);
    expect(alarm).toHaveBeenCalledWith(expect.stringContaining(`1 event(s) have not reached n8n after 3 or more tries`));
    expect(alarm).toHaveBeenCalledWith(expect.stringContaining(id));

    await makeDue(id);
    await forwardDue({ db: db.app, n8n: N8N, fetchImpl: failing, alarm });
    expect(alarm).toHaveBeenCalledTimes(1);

    // The tries go on at the longest interval, never giving up.
    for (const attempts of [5, 6, 7]) {
      await makeDue(id);
      await forwardDue({ db: db.app, n8n: N8N, fetchImpl: failing, alarm });
      r = await row(id);
      expect(r?.attempts).toBe(attempts);
    }
    expect(r?.due_in).toBeGreaterThan(895);

    await makeDue(id);
    await forwardDue({ db: db.app, n8n: N8N, fetchImpl: answering(204), alarm });
    expect(await row(id)).toMatchObject({ state: 'FORWARDED', alerted: true });
    expect(alarm).toHaveBeenLastCalledWith(`1 event(s) went through to n8n after on-call was told they were stuck: ${id}`);
  });

  it('tells on-call again on the next failure when the alarm itself did not go out', async () => {
    const parsed = delivery();
    const id = parsed.envelope.eventId;
    await recordDelivery(db.app, parsed);
    await db.owner.$executeRaw`UPDATE hd_events SET attempts = 2 WHERE event_id = ${id}`;
    const down = vi.fn(async () => false);
    await forwardDue({ db: db.app, n8n: N8N, fetchImpl: answering(502), alarm: down });
    expect(await row(id)).toMatchObject({ attempts: 3, alerted: false });
    await makeDue(id);
    const up = vi.fn(async () => true);
    await forwardDue({ db: db.app, n8n: N8N, fetchImpl: answering(502), alarm: up });
    expect(up).toHaveBeenCalledTimes(1);
    expect(await row(id)).toMatchObject({ attempts: 4, alerted: true });
  });

  it('names a timeout and an unreachable n8n without their messages', async () => {
    const parsed = delivery();
    const id = parsed.envelope.eventId;
    await recordDelivery(db.app, parsed);
    const timeout = vi.fn(async () => {
      throw Object.assign(new Error('signal timed out, body: secret'), { name: 'TimeoutError' });
    });
    await forwardDue({ db: db.app, n8n: N8N, fetchImpl: timeout, alarm: vi.fn() });
    expect((await row(id))?.last_error).toBe('no answer from n8n within 60 s');
    await makeDue(id);
    const refused = vi.fn(async () => {
      throw new TypeError('fetch failed: connect ECONNREFUSED 10.0.0.9:5678');
    });
    await forwardDue({ db: db.app, n8n: N8N, fetchImpl: refused, alarm: vi.fn() });
    expect((await row(id))?.last_error).toBe('n8n could not be reached (TypeError)');
  });

  it('leases a claimed event: a second sweep cannot send it while the first is still waiting on n8n', async () => {
    const parsed = delivery();
    await recordDelivery(db.app, parsed);
    let release: (r: Response) => void = () => undefined;
    const slow = vi.fn(() => new Promise<Response>((resolve) => (release = resolve)));
    const first = forwardDue({ db: db.app, n8n: N8N, fetchImpl: slow, alarm: vi.fn() });
    await vi.waitFor(() => expect(slow).toHaveBeenCalledTimes(1));
    const second = answering(200);
    await expect(forwardDue({ db: db.app, n8n: N8N, fetchImpl: second, alarm: vi.fn() })).resolves.toEqual({ forwarded: 0, failed: 0 });
    expect(second).not.toHaveBeenCalled();
    release(new Response(null, { status: 200 }));
    await expect(first).resolves.toEqual({ forwarded: 1, failed: 0 });
  });

  it('claims one event at a time, so a slow hand-over leaves the next event to another sweep', async () => {
    const a = delivery();
    const b = delivery();
    for (const p of [a, b]) await recordDelivery(db.app, p);
    let release: (r: Response) => void = () => undefined;
    const slow = vi.fn(() => new Promise<Response>((resolve) => (release = resolve)));
    const first = forwardDue({ db: db.app, n8n: N8N, fetchImpl: slow, alarm: vi.fn() }, { limit: 1 });
    await vi.waitFor(() => expect(slow).toHaveBeenCalledTimes(1));
    // The first sweep holds a's lease only; b was never claimed, so a second sweep takes it.
    const second = answering(200);
    await expect(forwardDue({ db: db.app, n8n: N8N, fetchImpl: second, alarm: vi.fn() })).resolves.toEqual({ forwarded: 1, failed: 0 });
    expect(JSON.parse(String((second.mock.calls[0] as unknown as [string, RequestInit])[1].body)).eventId).toBe(b.envelope.eventId);
    release(new Response(null, { status: 200 }));
    await expect(first).resolves.toEqual({ forwarded: 1, failed: 0 });
  });

  it('tells on-call about every newly stuck event in one alarm per sweep', async () => {
    const events = [delivery(), delivery(), delivery()];
    for (const p of events) {
      await recordDelivery(db.app, p);
      await db.owner.$executeRaw`UPDATE hd_events SET attempts = 2 WHERE event_id = ${p.envelope.eventId}`;
    }
    const alarm = vi.fn(async () => true);
    await expect(forwardDue({ db: db.app, n8n: N8N, fetchImpl: answering(503), alarm })).resolves.toEqual({ forwarded: 0, failed: 3 });
    expect(alarm).toHaveBeenCalledTimes(1);
    const [text] = alarm.mock.calls[0] as unknown as [string];
    expect(text).toContain('3 event(s) have not reached n8n');
    for (const p of events) expect(text).toContain(p.envelope.eventId);
    for (const p of events) expect(await row(p.envelope.eventId)).toMatchObject({ attempts: 3, alerted: true });

    // All three go through in the next sweep: one alarm says so.
    for (const p of events) await makeDue(p.envelope.eventId);
    await forwardDue({ db: db.app, n8n: N8N, fetchImpl: answering(200), alarm });
    expect(alarm).toHaveBeenCalledTimes(2);
    expect(alarm).toHaveBeenLastCalledWith(expect.stringContaining('3 event(s) went through to n8n'));
  });

  it('forwards only the named event when asked, and never an ignored one', async () => {
    const a = delivery();
    const b = delivery();
    const ignored = delivery('delivery.delivered');
    for (const p of [a, b, ignored]) await recordDelivery(db.app, p);
    const fetchImpl = answering(200);
    await forwardDue({ db: db.app, n8n: N8N, fetchImpl, alarm: vi.fn() }, { eventId: b.envelope.eventId });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect((await row(a.envelope.eventId))?.state).toBe('PENDING');
    expect((await row(b.envelope.eventId))?.state).toBe('FORWARDED');
    await forwardDue({ db: db.app, n8n: N8N, fetchImpl, alarm: vi.fn() });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(await row(ignored.envelope.eventId)).toMatchObject({ state: 'IGNORED', attempts: 0 });
  });

  it('lets the app role add and update events but never delete or truncate them', async () => {
    const parsed = delivery();
    await recordDelivery(db.app, parsed);
    await expect(db.app.$executeRawUnsafe('DELETE FROM hd_events')).rejects.toThrow(/permission denied/);
    await expect(db.app.$executeRawUnsafe('TRUNCATE hd_events')).rejects.toThrow(/permission denied/);
    const grants = await db.superuser.$queryRaw<{ privileges: string }[]>`
      SELECT string_agg(privilege_type, ',' ORDER BY privilege_type) AS privileges
      FROM information_schema.role_table_grants WHERE grantee = 'ai_test_app' AND table_name = 'hd_events'`;
    expect(grants[0]?.privileges).toBe('INSERT,SELECT,UPDATE');
  });

  it('holds the table to its shape whoever writes', async () => {
    const parsed = delivery();
    await recordDelivery(db.app, parsed);
    const id = parsed.envelope.eventId;
    await expect(db.owner.$executeRaw`UPDATE hd_events SET state = 'FORWARDED' WHERE event_id = ${id}`).rejects.toThrow(/hd_events_shape/);
    await expect(db.owner.$executeRaw`UPDATE hd_events SET data = '[]'::jsonb WHERE event_id = ${id}`).rejects.toThrow(/hd_events_shape/);
    await expect(db.owner.$executeRaw`UPDATE hd_events SET attempts = -1 WHERE event_id = ${id}`).rejects.toThrow(/hd_events_shape/);
  });
});
