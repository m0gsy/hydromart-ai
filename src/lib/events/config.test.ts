import { afterEach, describe, expect, it, vi } from 'vitest';
import { eventGateConfig, n8nConfig, readEventGateConfig, readN8nConfig } from './config';

const S = 'a'.repeat(32);

afterEach(() => vi.restoreAllMocks());

describe('readEventGateConfig', () => {
  it('takes the current secret, then the next one during a rotation', () => {
    expect(readEventGateConfig({ HD_EVENT_SECRET: S })).toEqual({ secrets: [S] });
    expect(readEventGateConfig({ HD_EVENT_SECRET: S, HD_EVENT_SECRET_NEXT: 'b'.repeat(64) })).toEqual({
      secrets: [S, 'b'.repeat(64)],
    });
  });

  it('refuses a secret hydromart-digital would never issue', () => {
    for (const bad of [undefined, '', 'a'.repeat(31), 'a'.repeat(201), `${'a'.repeat(31)} `, `${'a'.repeat(32)}é`]) {
      expect(() => readEventGateConfig({ HD_EVENT_SECRET: bad })).toThrow(/HD_EVENT_SECRET must be/);
    }
    expect(() => readEventGateConfig({ HD_EVENT_SECRET: S, HD_EVENT_SECRET_NEXT: 'short' })).toThrow(/HD_EVENT_SECRET_NEXT/);
  });
});

describe('readN8nConfig', () => {
  it('takes an origin and the shared token', () => {
    expect(readN8nConfig({ N8N_URL: 'http://n8n:5678', N8N_TOKEN: S })).toEqual({ origin: 'http://n8n:5678', token: S });
    expect(readN8nConfig({ N8N_URL: 'http://n8n:5678/', N8N_TOKEN: S }).origin).toBe('http://n8n:5678');
  });

  it('refuses anything but an origin', () => {
    for (const url of [undefined, 'n8n:5678', 'ftp://n8n', 'http://u:p@n8n:5678', 'http://n8n:5678/webhook', 'http://n8n:5678/?a=1', 'not a url']) {
      expect(() => readN8nConfig({ N8N_URL: url, N8N_TOKEN: S })).toThrow(/N8N_URL/);
    }
  });

  it('refuses a short token', () => {
    expect(() => readN8nConfig({ N8N_URL: 'http://n8n:5678', N8N_TOKEN: 'short' })).toThrow(/N8N_TOKEN/);
  });
});

describe('the logging wrappers', () => {
  it('answer null and log the reason instead of throwing', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubEnv('HD_EVENT_SECRET', '');
    vi.stubEnv('N8N_URL', '');
    expect(eventGateConfig()).toBeNull();
    expect(n8nConfig()).toBeNull();
    expect(log).toHaveBeenCalledTimes(2);
    vi.unstubAllEnvs();
  });

  it('answer the settings when they are good', () => {
    vi.stubEnv('HD_EVENT_SECRET', S);
    vi.stubEnv('HD_EVENT_SECRET_NEXT', '');
    vi.stubEnv('N8N_URL', 'http://n8n:5678');
    vi.stubEnv('N8N_TOKEN', S);
    expect(eventGateConfig()).toEqual({ secrets: [S] });
    expect(n8nConfig()).toEqual({ origin: 'http://n8n:5678', token: S });
    vi.unstubAllEnvs();
  });
});
