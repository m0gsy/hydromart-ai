import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forwardDue, webhookPath, type ForwardDeps } from './forward';

// The SQL itself is tested on Postgres (test/db/event-gate.db.test.ts); this is what happens
// around it when the database fails half way through a sweep.
const N8N = { origin: 'http://n8n:5678', token: 't'.repeat(40) };
const row = (id: string) => ({ event_id: id, event: 'franchise.application_submitted', occurred_at: new Date(0), data: {} });

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

describe('forwardDue', () => {
  it('still tells on-call what it learned when the database fails half way through', async () => {
    const answers: unknown[] = [
      [row('e:1')], // claim
      [{ alerted_at: new Date() }], // FORWARDED, and on-call had been told it was stuck
    ];
    const $queryRaw = vi.fn(async () => {
      if (answers.length === 0) throw new Error('db down');
      return answers.shift();
    });
    const alarm = vi.fn(async () => true);
    const deps = {
      db: { $queryRaw } as unknown as ForwardDeps['db'],
      n8n: N8N,
      fetchImpl: vi.fn(async () => new Response(null, { status: 200 })),
      alarm,
    };
    await expect(forwardDue(deps)).rejects.toThrow('db down');
    expect(alarm).toHaveBeenCalledWith('1 event(s) went through to n8n after on-call was told they were stuck: e:1');
  });

  it('names at most five events in one alarm and counts the rest', async () => {
    const ids = ['e:1', 'e:2', 'e:3', 'e:4', 'e:5', 'e:6', 'e:7'];
    const answers: unknown[] = ids.flatMap((id) => [[row(id)], [{ attempts: 3, alerted_at: null }]]);
    answers.push([], []); // no more due events, then the alerted_at update
    const $queryRaw = vi.fn(async () => answers.shift() ?? []);
    const alarm = vi.fn(async () => true);
    await forwardDue({
      db: { $queryRaw } as unknown as ForwardDeps['db'],
      n8n: N8N,
      fetchImpl: vi.fn(async () => new Response(null, { status: 502 })),
      alarm,
    });
    expect(alarm).toHaveBeenCalledTimes(1);
    expect(alarm).toHaveBeenCalledWith(expect.stringContaining('7 event(s) have not reached n8n'));
    expect(alarm).toHaveBeenCalledWith(expect.stringContaining('e:1, e:2, e:3, e:4, e:5 and 2 more'));
  });

  it('posts to the event webhook path n8n listens on', () => {
    expect(webhookPath('franchise.application_submitted')).toBe('/webhook/hd-franchise-application-submitted');
  });
});
