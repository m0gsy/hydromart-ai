import { beforeEach, describe, expect, it, vi } from 'vitest';

const TOKEN = 't'.repeat(40);
vi.mock('@/lib/events/config', () => ({ n8nConfig: vi.fn(() => ({ origin: 'http://n8n:5678', token: 't'.repeat(40) })) }));
vi.mock('@/lib/db', () => ({ prisma: {} }));
vi.mock('@/lib/approvals/inbox', () => ({ escalateOverdue: vi.fn(async () => ({ escalated: 2 })) }));
import { escalateOverdue } from '@/lib/approvals/inbox';
import { POST } from './route';

const post = (body: unknown, token: string | null = TOKEN) =>
  POST(new Request('http://aiweb:3000/api/internal/n8n/ai-approval-escalate', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body) }));

describe('the approval escalation route', () => {
  beforeEach(() => vi.clearAllMocks());

  it('refuses a missing or wrong token', async () => {
    expect((await post({ eventId: 'ai-approval-escalate:2026-11-27T10' }, null)).status).toBe(401);
    expect((await post({ eventId: 'ai-approval-escalate:2026-11-27T10' }, 'x'.repeat(40))).status).toBe(401);
  });

  it('refuses an event id that is not an hour', async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ eventId: 'ai-approval-escalate:2026-11-27' })).status).toBe(400);
    expect(escalateOverdue).not.toHaveBeenCalled();
  });

  it('answers the count only, and 503 when the work fails', async () => {
    const res = await post({ eventId: 'ai-approval-escalate:2026-11-27T10' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ escalated: 2 });
    vi.mocked(escalateOverdue).mockRejectedValueOnce(new Error('x'));
    expect((await post({ eventId: 'ai-approval-escalate:2026-11-27T11' })).status).toBe(503);
  });
});
