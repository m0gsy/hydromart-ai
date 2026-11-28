import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@/generated/prisma/client';

const tx = {
  waConversation: { findUnique: vi.fn(), update: vi.fn() },
  waCap: { findUnique: vi.fn() },
  waTemplate: { findUnique: vi.fn() },
  waOptout: { findMany: vi.fn() },
  waSyncState: { findUnique: vi.fn() },
  waMessage: { create: vi.fn(), update: vi.fn() },
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
};
vi.mock('@/lib/legal-entity-scope', () => ({ withLegalEntities: (_db: unknown, _ids: unknown, work: (t: unknown) => unknown) => work(tx) }));
vi.mock('@/lib/alarm', () => ({ sendAlarm: vi.fn() }));

import { waConfig } from './config';
import { deliver, queueOutbound, sendDue } from './send';

const cfg = waConfig({
  WA2_ENABLED: 'true',
  WA2_ACCESS_TOKEN: 'A'.repeat(40),
  WA2_APP_SECRET: 's'.repeat(40),
  WA2_VERIFY_TOKEN: 'v'.repeat(40),
  WA2_PHONE_NUMBER_ID: '555666777',
  WA2_WABA_ID: '100200300',
  WA2_GRAPH_VERSION: 'v21.0',
  WA2_LEGAL_ENTITY_ID: '33333333-4444-4555-8666-777777777777',
});
const off = waConfig({});
const db = {} as PrismaClient;
const now = new Date('2026-11-29T05:00:00Z');
const CONV = '00000000-0000-4000-8000-0000000000c1';
const MSG = '00000000-0000-4000-8000-0000000000a1';
const alarm = vi.fn<(text: string) => Promise<boolean>>(async () => true);
const deps = (extra: Record<string, unknown> = {}) => ({ db, cfg, now: () => now, alarm, ...extra });
const text = { conversationId: CONV, sender: 'BOT' as const, kind: 'TEXT' as const, text: 'halo' };
const template = { conversationId: CONV, sender: 'CS' as const, kind: 'TEMPLATE' as const, template: 'cs_lanjutan' as const };
const open = { cap: { monthlyMessages: 10, paused: false }, conv: { id: CONV, legalEntityId: '33333333-4444-4555-8666-777777777777', contact: { phone: '6281234567890' } } };

beforeEach(() => {
  vi.resetAllMocks();
  alarm.mockResolvedValue(true);
  tx.$executeRaw.mockResolvedValue(1);
  tx.waConversation.findUnique.mockResolvedValue(open.conv);
  tx.waCap.findUnique.mockResolvedValue(open.cap);
  tx.waTemplate.findUnique.mockResolvedValue({ status: 'APPROVED', category: 'UTILITY' });
  tx.waOptout.findMany.mockResolvedValue([]);
  tx.waSyncState.findUnique.mockResolvedValue({ lastOkAt: new Date(now.getTime() - 30_000) });
  tx.waMessage.create.mockResolvedValue({ id: MSG });
  tx.$queryRaw.mockResolvedValue([]);
});

describe('queueOutbound', () => {
  it('writes and reads nothing while off or incomplete', async () => {
    expect(await queueOutbound({ db, cfg: off }, text)).toEqual({ ok: false, refusal: 'OFF' });
    expect(await queueOutbound({ db, cfg: waConfig({ WA2_ENABLED: 'true' }) }, template)).toEqual({ ok: false, refusal: 'OFF' });
    expect(tx.waConversation.findUnique).not.toHaveBeenCalled();
    expect(tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('queues a free-form text inside the window and reserves the cap once', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: MSG }]).mockResolvedValueOnce([{ messages: 1 }]);
    expect(await queueOutbound(deps(), text)).toEqual({ ok: true, messageId: MSG });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2);
    expect(alarm).not.toHaveBeenCalled();
  });

  it.each([
    ['no conversation', () => tx.waConversation.findUnique.mockResolvedValue(null), 'NO_CONVERSATION'],
    ['no cap row (fail closed)', () => tx.waCap.findUnique.mockResolvedValue(null), 'CAP'],
    ['a paused category (the kill switch)', () => tx.waCap.findUnique.mockResolvedValue({ monthlyMessages: 10, paused: true }), 'PAUSED'],
    ['a closed window (the insert returns no row)', () => tx.$queryRaw.mockResolvedValueOnce([]), 'WINDOW_CLOSED'],
  ] as const)('refuses a text for %s', async (_name, arrange, refusal) => {
    arrange();
    expect(await queueOutbound(deps(), text)).toEqual({ ok: false, refusal });
    expect(tx.waMessage.create).not.toHaveBeenCalled();
  });

  it('cancels the row and refuses CAP when the reservation finds the month full', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: MSG }]).mockResolvedValueOnce([]);
    expect(await queueOutbound(deps(), text)).toEqual({ ok: false, refusal: 'CAP' });
    expect(tx.waMessage.update).toHaveBeenCalledWith({ where: { id: MSG }, data: { status: 'CANCELLED', errorCode: 'CAP' } });
  });

  it('alarms once at 80 % and once at the cap, only for the caller that wins the mark', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: MSG }]).mockResolvedValueOnce([{ messages: 8 }]).mockResolvedValueOnce([{ 1: 1 }]);
    await queueOutbound(deps(), text);
    expect(alarm).toHaveBeenCalledTimes(1);
    expect(String(alarm.mock.calls[0]![0])).toContain('80%');
    alarm.mockClear();
    tx.$queryRaw.mockResolvedValueOnce([{ id: MSG }]).mockResolvedValueOnce([{ messages: 10 }]).mockResolvedValueOnce([{ 1: 1 }]).mockResolvedValueOnce([]);
    await queueOutbound(deps(), text);
    expect(alarm).toHaveBeenCalledTimes(1);
    expect(String(alarm.mock.calls[0]![0])).toContain('tercapai');
    alarm.mockClear();
    tx.$queryRaw.mockResolvedValueOnce([{ id: MSG }]).mockResolvedValueOnce([{ messages: 8 }]).mockResolvedValueOnce([]);
    await queueOutbound(deps(), text);
    expect(alarm).not.toHaveBeenCalled();
  });

  describe('a template', () => {
    beforeEach(() => tx.$queryRaw.mockResolvedValueOnce([{ messages: 1 }]));
    it('is queued when approved as UTILITY, nobody stopped and the peer list is fresh', async () => {
      expect(await queueOutbound(deps(), template)).toEqual({ ok: true, messageId: MSG });
      expect(tx.waMessage.create.mock.calls[0]![0].data).toMatchObject({ kind: 'TEMPLATE', category: 'UTILITY', body: '[template:cs_lanjutan]' });
    });
    it.each([
      ['not approved', () => tx.waTemplate.findUnique.mockResolvedValue({ status: 'SUBMITTED', category: 'UTILITY' }), 'TEMPLATE_NOT_APPROVED'],
      ['unknown to us', () => tx.waTemplate.findUnique.mockResolvedValue(null), 'TEMPLATE_NOT_APPROVED'],
      ['reclassified as marketing (blocked until the owner decides)', () => tx.waTemplate.findUnique.mockResolvedValue({ status: 'APPROVED', category: 'MARKETING' }), 'TEMPLATE_NOT_APPROVED'],
      ['to a number that said STOP here', () => tx.waOptout.findMany.mockResolvedValue([{ seq: 4n, purpose: 'UTILITY', granted: false }]), 'STOPPED'],
      ['to a number that said STOP on number 1', () => tx.waOptout.findMany.mockResolvedValue([{ seq: 4n, purpose: 'MARKETING', granted: false }]), 'STOPPED'],
      ['with a peer list older than the limit', () => tx.waSyncState.findUnique.mockResolvedValue({ lastOkAt: new Date(now.getTime() - 181_000) }), 'PEER_STOP_UNKNOWN'],
      ['with a peer list never read', () => tx.waSyncState.findUnique.mockResolvedValue(null), 'PEER_STOP_UNKNOWN'],
    ] as const)('is refused %s', async (_name, arrange, refusal) => {
      arrange();
      expect(await queueOutbound(deps(), template)).toEqual({ ok: false, refusal });
      expect(tx.waMessage.create).not.toHaveBeenCalled();
    });
    it('is allowed again after MULAI (the newest row wins)', async () => {
      tx.waOptout.findMany.mockResolvedValue([
        { seq: 4n, purpose: 'UTILITY', granted: false },
        { seq: 9n, purpose: 'UTILITY', granted: true },
      ]);
      expect((await queueOutbound(deps(), template)).ok).toBe(true);
    });
  });
});

describe('deliver', () => {
  const claimed = (over: Record<string, unknown> = {}) => ({ id: MSG, conversation_id: CONV, kind: 'TEXT', body: 'halo', category: 'SERVICE', month_key: '2026-11', attempts: 1, created_at: new Date(now.getTime() - 5_000), ...over });
  const arrange = (row: Record<string, unknown> | null, conv: Record<string, unknown> | null = { windowUntil: new Date(now.getTime() + 3_600_000), contact: { phone: '6281234567890' } }) => {
    tx.$queryRaw.mockResolvedValueOnce(row ? [row] : []);
    tx.waConversation.findUnique.mockResolvedValue(conv);
  };
  const meta = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

  it('skips while off, and when another worker holds the lease', async () => {
    const f = meta(200, {});
    expect(await deliver({ db, cfg: off, fetchImpl: f }, MSG)).toBe('SKIPPED');
    arrange(null);
    expect(await deliver(deps({ fetchImpl: f }), MSG)).toBe('SKIPPED');
    expect(f).not.toHaveBeenCalled();
  });

  it('sends and settles SENT with Meta\'s id', async () => {
    arrange(claimed());
    const f = meta(200, { messages: [{ id: 'wamid.OUT' }] });
    expect(await deliver(deps({ fetchImpl: f }), MSG)).toBe('SENT');
    expect(tx.waMessage.update).toHaveBeenCalledWith({ where: { id: MSG }, data: { status: 'SENT', metaMessageId: 'wamid.OUT', sentAt: now } });
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it('cancels a text whose window closed while it waited, gives the cap back and never calls Meta', async () => {
    arrange(claimed(), { windowUntil: new Date(now.getTime() - 1), contact: { phone: '6281234567890' } });
    const f = meta(200, {});
    expect(await deliver(deps({ fetchImpl: f }), MSG)).toBe('CANCELLED');
    expect(tx.waMessage.update).toHaveBeenCalledWith({ where: { id: MSG }, data: { status: 'CANCELLED', errorCode: 'WINDOW_CLOSED' } });
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
    expect(f).not.toHaveBeenCalled();
  });

  it('cancels a template when a STOP was recorded between queueing and the call (Meta is never called)', async () => {
    arrange(claimed({ kind: 'TEMPLATE', body: '[template:cs_lanjutan]', category: 'UTILITY' }));
    tx.waOptout.findMany.mockResolvedValue([{ seq: 12n, purpose: 'UTILITY', granted: false }]);
    const f = meta(200, {});
    expect(await deliver(deps({ fetchImpl: f }), MSG)).toBe('CANCELLED');
    expect(tx.waMessage.update).toHaveBeenCalledWith({ where: { id: MSG }, data: { status: 'CANCELLED', errorCode: 'STOPPED' } });
    expect(f).not.toHaveBeenCalled();
  });

  it('alarms once an hour when Meta refuses the token (401/403), without the token in it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (let i = 0; i < 3; i += 1) {
      arrange(claimed());
      expect(await deliver(deps({ fetchImpl: meta(401, { error: { code: 190 } }) }), MSG)).toBe('RETRY');
    }
    expect(alarm).toHaveBeenCalledOnce();
    expect(String(alarm.mock.calls[0]![0])).toContain('WA2_ACCESS_TOKEN');
    log.mockRestore();
  });

  it('fails a permanent refusal for good and gives the cap back', async () => {
    arrange(claimed());
    expect(await deliver(deps({ fetchImpl: meta(400, { error: { code: 131026 } }) }), MSG)).toBe('FAILED');
    expect(tx.waMessage.update).toHaveBeenCalledWith({ where: { id: MSG }, data: { status: 'FAILED', errorCode: '131026' } });
    expect(tx.$executeRaw).toHaveBeenCalledOnce();
  });

  it('leaves a transient answer QUEUED for the next sweep, then gives up after 3 tries or 15 minutes', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    arrange(claimed());
    expect(await deliver(deps({ fetchImpl: meta(503, {}) }), MSG)).toBe('RETRY');
    expect(tx.waMessage.update).not.toHaveBeenCalled();
    arrange(claimed({ attempts: 3 }));
    expect(await deliver(deps({ fetchImpl: meta(503, {}) }), MSG)).toBe('FAILED');
    arrange(claimed({ created_at: new Date(now.getTime() - 16 * 60_000) }));
    expect(await deliver(deps({ fetchImpl: meta(429, {}) }), MSG)).toBe('FAILED');
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });
});

describe('sendDue', () => {
  it('does nothing while off, and otherwise tries every due row', async () => {
    expect(await sendDue({ db, cfg: off })).toBe(0);
    expect(tx.$queryRaw).not.toHaveBeenCalled();
    tx.$queryRaw.mockResolvedValueOnce([{ id: MSG }]).mockResolvedValueOnce([]);
    expect(await sendDue(deps())).toBe(1);
  });
});
