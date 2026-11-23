import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendAlarm } from './alarm';

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

const URL = 'https://hooks.example.test/x';

describe('sendAlarm', () => {
  it('posts text and content, prefixed, on one line', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    await expect(sendAlarm('first\nsecond\tthird', { env: { ALERT_WEBHOOK_URL: URL }, fetchImpl })).resolves.toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(URL);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      text: '[AI web] first second third',
      content: '[AI web] first second third',
    });
  });

  it('cuts a long alarm to what Discord takes', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    await sendAlarm('x'.repeat(5000), { env: { ALERT_WEBHOOK_URL: URL }, fetchImpl });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect((JSON.parse(String(init.body)) as { text: string }).text).toHaveLength(1800);
  });

  it('answers false with no channel, a refusing channel or an unreachable one', async () => {
    await expect(sendAlarm('x', { env: {}, fetchImpl: vi.fn() })).resolves.toBe(false);
    await expect(
      sendAlarm('x', { env: { ALERT_WEBHOOK_URL: URL }, fetchImpl: vi.fn(async () => new Response(null, { status: 500 })) }),
    ).resolves.toBe(false);
    await expect(
      sendAlarm('x', {
        env: { ALERT_WEBHOOK_URL: URL },
        fetchImpl: vi.fn(async () => {
          throw new TypeError('fetch failed');
        }),
      }),
    ).resolves.toBe(false);
  });

  it('always writes the alarm to the log, channel or not', async () => {
    await sendAlarm('to the log', { env: {}, fetchImpl: vi.fn() });
    expect(console.error).toHaveBeenCalledWith('alarm: [AI web] to the log');
  });
});
