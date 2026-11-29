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

import { claimMark, releaseCap, reserveCap } from './cap';
import { lineOf, waConfig } from './config';
import { interactiveError, paramsError, sendToMeta } from './meta';
import { deliver, queueOutbound } from './send';
import { templateOf, WA2_TEMPLATES } from './templates';
import { parseWebhook } from './webhook';

const CS_ENTITY = '33333333-4444-4555-8666-777777777777';
const SALES_ENTITY = '33333333-4444-4555-8666-777777777778';
const base = (p: 'WA2' | 'WA3', entity: string) => ({
  [`${p}_ENABLED`]: 'true',
  [`${p}_ACCESS_TOKEN`]: 'A'.repeat(40),
  [`${p}_APP_SECRET`]: 's'.repeat(40),
  [`${p}_VERIFY_TOKEN`]: 'v'.repeat(40),
  [`${p}_PHONE_NUMBER_ID`]: '555666777',
  [`${p}_WABA_ID`]: '100200300',
  [`${p}_GRAPH_VERSION`]: 'v21.0',
  [`${p}_LEGAL_ENTITY_ID`]: entity,
});
const WA3 = base('WA3', SALES_ENTITY);

describe('waConfig for the SALES line (number 3)', () => {
  it('is off while everything is blank, and number 2 settings do not switch it on', () => {
    expect(waConfig({}, 'SALES')).toEqual({ ready: false, enabled: false, missing: [] });
    expect(waConfig(base('WA2', CS_ENTITY), 'SALES')).toEqual({ ready: false, enabled: false, missing: [] });
  });
  it('is ready from WA3_ names, carries its line, and leaves number 2 without one', () => {
    const r = waConfig({ ...WA3, ...base('WA2', CS_ENTITY) }, 'SALES');
    expect(r).toMatchObject({ ready: true, line: 'SALES', legalEntityId: SALES_ENTITY, phoneNumberId: '555666777' });
    const cs = waConfig({ ...WA3, ...base('WA2', CS_ENTITY) });
    expect(cs).toMatchObject({ ready: true, legalEntityId: CS_ENTITY });
    expect('line' in cs).toBe(false);
    if (r.ready && cs.ready) expect([lineOf(r), lineOf(cs)]).toEqual(['SALES', 'CS']);
  });
  it.each(Object.keys(WA3).filter((k) => k !== 'WA3_ENABLED'))('names %s when it is missing, and nothing else', (name) => {
    expect(waConfig({ ...WA3, [name]: '' }, 'SALES')).toEqual({ ready: false, enabled: true, missing: [name] });
  });
  it('names WA3_ keys for a bad rotation secret and Graph URL', () => {
    expect(waConfig({ ...WA3, WA3_APP_SECRET_NEXT: 'short', WA3_GRAPH_URL: 'nonsense' }, 'SALES')).toEqual({ ready: false, enabled: true, missing: ['WA3_APP_SECRET_NEXT', 'WA3_GRAPH_URL'] });
  });
  it('refuses the entity of number 2, and an entity other than the lead form when that one is set', () => {
    expect(waConfig({ ...WA3, WA2_LEGAL_ENTITY_ID: SALES_ENTITY.toUpperCase() }, 'SALES')).toEqual({ ready: false, enabled: true, missing: ['WA3_LEGAL_ENTITY_ID'] });
    expect(waConfig({ ...WA3, LEAD_FORM_LEGAL_ENTITY_ID: CS_ENTITY }, 'SALES')).toEqual({ ready: false, enabled: true, missing: ['WA3_LEGAL_ENTITY_ID'] });
    expect(waConfig({ ...WA3, LEAD_FORM_LEGAL_ENTITY_ID: SALES_ENTITY }, 'SALES')).toMatchObject({ ready: true });
  });
  it('does not apply the SALES entity rules to number 2', () => {
    expect(waConfig({ ...base('WA2', CS_ENTITY), WA3_LEGAL_ENTITY_ID: CS_ENTITY, LEAD_FORM_LEGAL_ENTITY_ID: SALES_ENTITY })).toMatchObject({ ready: true });
  });
});

describe('cap SQL keys the line', () => {
  const raw = () => {
    const query = vi.fn<(...a: unknown[]) => Promise<{ messages: number }[]>>(async () => [{ messages: 1 }]);
    const exec = vi.fn<(...a: unknown[]) => Promise<number>>(async () => 1);
    return { query, exec, tx: { $queryRaw: query, $executeRaw: exec } as never };
  };
  const text = (call: unknown[]) => (call[0] as string[]).join('?');
  it.each([
    ['CS', undefined],
    ['SALES', 'SALES'],
  ] as const)('reserve, release and claim pass line %s and read the cap row of that line only', async (line, arg) => {
    const r = raw();
    await reserveCap(r.tx, '2026-11', 'UTILITY', arg);
    await releaseCap(r.tx, '2026-11', 'UTILITY', arg);
    await claimMark(r.tx, '2026-11', 'UTILITY', 'WARN', arg);
    await claimMark(r.tx, '2026-11', 'UTILITY', 'STOP', arg);
    for (const call of [r.query.mock.calls[0]!, r.exec.mock.calls[0]!, r.query.mock.calls[1]!, r.query.mock.calls[2]!]) {
      expect(call).toContain(line);
      expect(text(call)).toMatch(/"line"/);
    }
    expect(text(r.query.mock.calls[0]!)).toContain('ON CONFLICT ("line", "month_key", "category")');
    expect(text(r.query.mock.calls[0]!)).toContain('k."line" = ');
    expect(text(r.query.mock.calls[0]!).match(/k\."line" = c\."line"/g)).toHaveLength(2);
  });
});

describe('parseWebhook button and list replies', () => {
  const ids = { wabaId: '100200300', phoneNumberId: '555666777' };
  const body = (messages: unknown[], waba = ids.wabaId) => ({ object: 'whatsapp_business_account', entry: [{ id: waba, time: 1795000000, changes: [{ field: 'messages', value: { metadata: { phone_number_id: ids.phoneNumberId }, messages } }] }] });
  const m = (extra: Record<string, unknown>) => ({ id: 'wamid.R', from: '6281234567890', timestamp: '1795000000', ...extra });

  it('reads a button reply, a list reply and the legacy button payload as a fixed id, with no text', () => {
    const out = parseWebhook(
      body([
        m({ id: 'wamid.1', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'opt:go', title: 'Lanjut' } } }),
        m({ id: 'wamid.2', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'opt:cap:R100_250M', title: 'Rp 100-250 juta', description: 'x' } } }),
        m({ id: 'wamid.3', type: 'button', button: { payload: 'opt:stop', text: 'Berhenti' } }),
      ]),
      ids,
    )!;
    expect(out.messages.map((x) => [x.wamid, x.text, x.reply])).toEqual([
      ['wamid.1', null, { id: 'opt:go', title: 'Lanjut' }],
      ['wamid.2', null, { id: 'opt:cap:R100_250M', title: 'Rp 100-250 juta' }],
      ['wamid.3', null, { id: 'opt:stop', title: 'Berhenti' }],
    ]);
  });
  it('keeps a reply without a title, strips control characters, and ignores a malformed one', () => {
    const out = parseWebhook(
      body([
        m({ id: 'wamid.4', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'opt:\u0007go' } } }),
        m({ id: 'wamid.5', type: 'interactive', interactive: { type: 'nfm_reply' } }),
        m({ id: 'wamid.6', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'x'.repeat(300), title: 'T' } } }),
      ]),
      ids,
    )!;
    expect(out.messages.map((x) => [x.wamid, x.text, x.reply])).toEqual([
      ['wamid.4', null, { id: 'opt:go', title: null }],
      ['wamid.5', null, undefined],
      ['wamid.6', null, undefined],
    ]);
  });
  it('does not add a reply key to a text message, and drops another WABA', () => {
    const text = parseWebhook(body([m({ type: 'text', text: { body: 'halo' } })]), ids)!.messages[0]!;
    expect('reply' in text).toBe(false);
    expect(parseWebhook(body([m({ type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'a', title: 'b' } } })], '999'), ids)!.messages).toEqual([]);
  });
});

describe('sendToMeta payloads', () => {
  const cfg = { accessToken: 'TOKEN-ABCDEFGHIJKLMNOPQRSTUV', graphUrl: 'https://graph.example', graphVersion: 'v21.0', phoneNumberId: '555666777' };
  const sent = async (payload: Parameters<typeof sendToMeta>[1], line?: 'SALES') => {
    const f = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: 'wamid.OK' }] }), { status: 200 }));
    expect(await sendToMeta(line ? { ...cfg, line } : cfg, payload, f)).toEqual({ kind: 'sent', wamid: 'wamid.OK' });
    return JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string) as Record<string, unknown>;
  };
  it('sends reply buttons', async () => {
    const b = await sent({ to: '62', type: 'interactive', interactive: { type: 'buttons', text: 'Lanjut?', buttons: [{ id: 'opt:go', title: 'Lanjut' }, { id: 'opt:stop', title: 'Berhenti' }] } });
    expect(b).toMatchObject({ type: 'interactive', interactive: { type: 'button', body: { text: 'Lanjut?' }, action: { buttons: [{ type: 'reply', reply: { id: 'opt:go', title: 'Lanjut' } }, { type: 'reply', reply: { id: 'opt:stop', title: 'Berhenti' } }] } } });
  });
  it('sends a list with its rows', async () => {
    const b = await sent({ to: '62', type: 'interactive', interactive: { type: 'list', text: 'Dana?', button: 'Pilih', rows: [{ id: 'a', title: 'A', description: 'd' }, { id: 'b', title: 'B' }] } });
    expect(b).toMatchObject({ interactive: { type: 'list', action: { button: 'Pilih', sections: [{ rows: [{ id: 'a', title: 'A', description: 'd' }, { id: 'b', title: 'B' }] }] } } });
    expect(JSON.stringify(b)).not.toContain('"description":undefined');
  });
  it('sends template parameters as body components, in order, and none when there are none', async () => {
    const b = await sent({ to: '62', type: 'template', template: 'sales_jadwal_konfirmasi', params: ['Senin, 30 November', '10.00'] }, 'SALES');
    expect(b.template).toEqual({ name: 'sales_jadwal_konfirmasi', language: { code: 'id' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Senin, 30 November' }, { type: 'text', text: '10.00' }] }] });
    expect((await sent({ to: '62', type: 'template', template: 'cs_lanjutan' })).template).toEqual({ name: 'cs_lanjutan', language: { code: 'id' } });
  });
  it('never calls Meta for an unknown template (a retry-class error, token never logged)', async () => {
    const f = vi.fn();
    expect(await sendToMeta(cfg, { to: '62', type: 'template', template: 'nope' as never }, f as never)).toEqual({ kind: 'retry', why: 'Error' });
    expect(f).not.toHaveBeenCalled();
    // The line picks the table: number 2 cannot build a sales template, number 3 cannot build a CS one.
    expect(await sendToMeta(cfg, { to: '62', type: 'template', template: 'sales_ringan' }, f as never)).toEqual({ kind: 'retry', why: 'Error' });
    expect(await sendToMeta({ ...cfg, line: 'SALES' }, { to: '62', type: 'template', template: 'cs_lanjutan' }, f as never)).toEqual({ kind: 'retry', why: 'Error' });
    expect(f).not.toHaveBeenCalled();
  });
});

describe('interactiveError and paramsError', () => {
  const btn = (n: number, title = 'Ok') => ({ type: 'buttons' as const, text: 't', buttons: Array.from({ length: n }, (_, i) => ({ id: `b${i}`, title })) });
  it('accepts what fits Meta and refuses what does not', () => {
    expect(interactiveError(btn(3))).toBeNull();
    expect(interactiveError(btn(0))).toBe('BUTTONS');
    expect(interactiveError(btn(4))).toBe('BUTTONS');
    expect(interactiveError(btn(1, 'x'.repeat(21)))).toBe('BUTTONS');
    expect(interactiveError({ ...btn(1), text: '' })).toBe('TEXT');
    expect(interactiveError({ ...btn(1), text: 'x'.repeat(1025) })).toBe('TEXT');
    expect(interactiveError({ type: 'buttons', text: 't', buttons: [{ id: 'a', title: 'A' }, { id: 'a', title: 'B' }] })).toBe('BUTTONS');
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, title: 'R' }));
    expect(interactiveError({ type: 'list', text: 't', button: 'Pilih', rows: rows(10) })).toBeNull();
    expect(interactiveError({ type: 'list', text: 't', button: 'Pilih', rows: rows(11) })).toBe('ROWS');
    expect(interactiveError({ type: 'list', text: 't', button: '', rows: rows(1) })).toBe('BUTTON_LABEL');
    expect(interactiveError({ type: 'list', text: 't', button: 'Pilih', rows: [{ id: 'a', title: 'x'.repeat(25) }] })).toBe('ROWS');
  });
  it('wants exactly the declared number of one-line parameters', () => {
    expect(paramsError([], 0)).toBeNull();
    expect(paramsError(['a', 'b'], 2)).toBeNull();
    expect(paramsError(['a'], 2)).toBe('PARAMS');
    expect(paramsError([], 1)).toBe('PARAMS');
    expect(paramsError(['a\nb'], 1)).toBe('PARAMS');
    expect(paramsError([''], 1)).toBe('PARAMS');
  });
});

describe('templateOf', () => {
  it('lets each line see only its own templates', () => {
    expect(templateOf('CS', 'cs_lanjutan')).toBe(WA2_TEMPLATES.cs_lanjutan);
    expect(templateOf('CS', 'sales_ringan')).toBeNull();
    expect(templateOf('SALES', 'cs_lanjutan')).toBeNull();
    expect(templateOf('SALES', 'sales_ringan')).toMatchObject({ category: 'MARKETING', bodyParams: 0 });
    expect(templateOf('SALES', 'sales_jadwal_konfirmasi')).toMatchObject({ category: 'UTILITY', bodyParams: 2 });
    expect(templateOf('SALES', 'toString')).toBeNull();
  });
  it('keeps every body free of digits that are not a parameter, and of promises', () => {
    for (const name of ['sales_ringan', 'sales_proposal', 'sales_reengage', 'sales_penawaran', 'sales_upsell', 'sales_jadwal_konfirmasi', 'sales_jadwal_pengingat', 'sales_invoice', 'sales_pengingat_tagihan']) {
      const t = templateOf('SALES', name)!;
      expect(t.text.replace(/\{\{\d\}\}/g, '')).not.toMatch(/\d|pasti untung/i);
      expect([...t.text.matchAll(/\{\{\d\}\}/g)]).toHaveLength(t.bodyParams);
      expect(t.text.length).toBeLessThanOrEqual(1024);
    }
  });
});

describe('queueOutbound and deliver on the SALES line', () => {
  const db = {} as PrismaClient;
  const now = new Date('2026-11-29T05:00:00Z');
  const CONV = '00000000-0000-4000-8000-0000000000c1';
  const MSG = '00000000-0000-4000-8000-0000000000a1';
  const alarm = vi.fn<(text: string) => Promise<boolean>>(async () => true);
  const cfg = waConfig(WA3, 'SALES');
  const deps = (extra: Record<string, unknown> = {}) => ({ db, cfg, now: () => now, alarm, ...extra });
  const tpl = (template: string, params?: string[]) => ({ conversationId: CONV, sender: 'SYSTEM' as const, kind: 'TEMPLATE' as const, template: template as never, ...(params ? { params } : {}) });

  beforeEach(() => {
    vi.resetAllMocks();
    alarm.mockResolvedValue(true);
    tx.$executeRaw.mockResolvedValue(1);
    tx.waConversation.findUnique.mockResolvedValue({ id: CONV, legalEntityId: SALES_ENTITY, contact: { phone: '6281234567890' } });
    tx.waCap.findUnique.mockResolvedValue({ monthlyMessages: 10, paused: false });
    tx.waTemplate.findUnique.mockResolvedValue({ status: 'APPROVED', category: 'MARKETING' });
    tx.waOptout.findMany.mockResolvedValue([]);
    tx.waSyncState.findUnique.mockResolvedValue(null);
    tx.waMessage.create.mockResolvedValue({ id: MSG });
    tx.$queryRaw.mockResolvedValue([]);
  });

  it('is the SALES config', () => {
    expect(cfg).toMatchObject({ ready: true, line: 'SALES' });
  });
  it('reads the cap row and the template row of its own line, counts a marketing template as MARKETING, and needs no peer list', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ messages: 1 }]);
    expect(await queueOutbound(deps(), tpl('sales_ringan'))).toEqual({ ok: true, messageId: MSG });
    expect(tx.waCap.findUnique).toHaveBeenCalledWith({ where: { line_category: { line: 'SALES', category: 'MARKETING' } } });
    expect(tx.waTemplate.findUnique).toHaveBeenCalledWith({ where: { line_name_language: { line: 'SALES', name: 'sales_ringan', language: 'id' } }, select: { status: true, category: true } });
    expect(tx.waMessage.create.mock.calls[0]![0].data).toMatchObject({ kind: 'TEMPLATE', category: 'MARKETING', body: '[template:sales_ringan]' });
    expect(tx.waSyncState.findUnique).not.toHaveBeenCalled();
    expect(tx.$queryRaw.mock.calls[0]).toContain('SALES');
  });
  it('stores the template parameters and refuses a wrong count or a multi-line value', async () => {
    tx.waTemplate.findUnique.mockResolvedValue({ status: 'APPROVED', category: 'UTILITY' });
    tx.waCap.findUnique.mockResolvedValue({ monthlyMessages: 10, paused: false });
    tx.$queryRaw.mockResolvedValueOnce([{ messages: 1 }]);
    expect(await queueOutbound(deps(), tpl('sales_jadwal_konfirmasi', ['Senin', '10.00']))).toEqual({ ok: true, messageId: MSG });
    expect(tx.waMessage.create.mock.calls[0]![0].data).toMatchObject({ category: 'UTILITY', params: ['Senin', '10.00'] });
    for (const params of [undefined, ['only one'], ['a\nb', 'c']]) expect(await queueOutbound(deps(), tpl('sales_jadwal_konfirmasi', params))).toEqual({ ok: false, refusal: 'INVALID' });
  });
  it('refuses a template of the other line and a STOP in the local ledger', async () => {
    expect(await queueOutbound(deps(), tpl('cs_lanjutan'))).toEqual({ ok: false, refusal: 'TEMPLATE_NOT_APPROVED' });
    tx.waOptout.findMany.mockResolvedValue([{ seq: 4n, purpose: 'MARKETING', granted: false }]);
    expect(await queueOutbound(deps(), tpl('sales_ringan'))).toEqual({ ok: false, refusal: 'STOPPED' });
  });
  it('refuses a template Meta reclassified, and a missing cap row of that line (fail closed)', async () => {
    tx.waTemplate.findUnique.mockResolvedValue({ status: 'APPROVED', category: 'UTILITY' });
    expect(await queueOutbound(deps(), tpl('sales_ringan'))).toEqual({ ok: false, refusal: 'TEMPLATE_NOT_APPROVED' });
    tx.waCap.findUnique.mockResolvedValue(null);
    expect(await queueOutbound(deps(), tpl('sales_ringan'))).toEqual({ ok: false, refusal: 'CAP' });
  });
  it('number 2 refuses a sales template without reading anything', async () => {
    const cs = waConfig(base('WA2', CS_ENTITY));
    expect(await queueOutbound({ db, cfg: cs, now: () => now, alarm }, tpl('sales_ringan'))).toEqual({ ok: false, refusal: 'TEMPLATE_NOT_APPROVED' });
    expect(tx.waConversation.findUnique).not.toHaveBeenCalled();
  });
  it('queues an interactive message as a service message inside the window and refuses one that breaks the limits', async () => {
    tx.$queryRaw.mockResolvedValueOnce([{ id: MSG }]).mockResolvedValueOnce([{ messages: 1 }]);
    const spec = { type: 'buttons' as const, text: 'Lanjut?', buttons: [{ id: 'opt:go', title: 'Lanjut' }] };
    expect(await queueOutbound(deps(), { conversationId: CONV, sender: 'BOT', kind: 'INTERACTIVE', interactive: spec })).toEqual({ ok: true, messageId: MSG });
    expect(tx.waCap.findUnique).toHaveBeenCalledWith({ where: { line_category: { line: 'SALES', category: 'SERVICE' } } });
    expect(tx.$queryRaw.mock.calls[0]).toEqual(expect.arrayContaining(['INTERACTIVE', JSON.stringify(spec)]));
    expect(await queueOutbound(deps(), { conversationId: CONV, sender: 'BOT', kind: 'INTERACTIVE', interactive: { ...spec, buttons: [] } })).toEqual({ ok: false, refusal: 'INVALID' });
  });
  it('delivers an interactive row and a parameterised template through Meta, and the cap it gives back is the line\'s', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ messages: [{ id: 'wamid.X' }] }), { status: 200 }));
    const spec = { type: 'buttons' as const, text: 'Lanjut?', buttons: [{ id: 'opt:go', title: 'Lanjut' }] };
    const row = (over: Record<string, unknown>) => ({ id: MSG, conversation_id: CONV, kind: 'INTERACTIVE', body: JSON.stringify(spec), category: 'SERVICE', month_key: '2026-11', attempts: 1, created_at: now, params: null, ...over });
    tx.waConversation.findUnique.mockResolvedValue({ windowUntil: new Date(now.getTime() + 3600_000), contact: { phone: '6281234567890' } });
    tx.$queryRaw.mockResolvedValueOnce([row({})]);
    expect(await deliver(deps({ fetchImpl }), MSG)).toBe('SENT');
    expect(JSON.parse((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toMatchObject({ type: 'interactive', interactive: { type: 'button' } });

    tx.$queryRaw.mockResolvedValueOnce([row({ kind: 'TEMPLATE', body: '[template:sales_jadwal_konfirmasi]', category: 'UTILITY', params: ['Senin', '10.00'] })]);
    expect(await deliver(deps({ fetchImpl }), MSG)).toBe('SENT');
    expect(JSON.parse((fetchImpl.mock.calls[1] as unknown as [string, RequestInit])[1].body as string).template.components[0].parameters).toHaveLength(2);

    tx.$queryRaw.mockResolvedValueOnce([row({ body: 'not json' })]);
    tx.$executeRaw.mockClear();
    expect(await deliver(deps({ fetchImpl }), MSG)).toBe('FAILED');
    expect(tx.waMessage.update).toHaveBeenLastCalledWith({ where: { id: MSG }, data: { status: 'FAILED', errorCode: 'INTERACTIVE_UNKNOWN' } });
    expect(tx.$executeRaw.mock.calls[0]).toContain('SALES');
  });
  it('words its token alarm for number 3', async () => {
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 401 }));
    tx.waConversation.findUnique.mockResolvedValue({ windowUntil: new Date(now.getTime() + 3600_000), contact: { phone: '6281234567890' } });
    tx.$queryRaw.mockResolvedValueOnce([{ id: MSG, conversation_id: CONV, kind: 'TEXT', body: 'halo', category: 'SERVICE', month_key: '2026-11', attempts: 1, created_at: now, params: null }]);
    expect(await deliver(deps({ fetchImpl }), MSG)).toBe('RETRY');
    expect(String(alarm.mock.calls[0]![0])).toContain('WA3_ACCESS_TOKEN');
    expect(String(alarm.mock.calls[0]![0])).toContain('nomor 3');
  });
});
