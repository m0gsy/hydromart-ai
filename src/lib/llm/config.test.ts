import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMEOUT_MS, envRoutes, parseRoute, personalDataVendors, readRoutes, timeoutFor, usdIdr, vendorKey } from './config';
import { costMicroIdr, PRICES } from './prices';
import { VENDORS } from './vendors';

describe('parseRoute', () => {
  it('takes a priced vendor:model', () => {
    expect(parseRoute('anthropic:claude-haiku-5-5')).toEqual({
      vendor: 'anthropic',
      model: 'claude-haiku-5-5',
      price: PRICES.anthropic['claude-haiku-5-5'],
    });
    expect(parseRoute('gemini:gemini-3.1-flash-lite').vendor).toBe('gemini');
  });

  it.each([
    ['no vendor', 'claude-haiku-5-5'],
    ['an unknown vendor', 'deepseek:deepseek-chat'],
    ['no model', 'openai:'],
    ['a model with no price', 'openai:gpt-6'],
    ['a name every object has', 'openai:constructor'],
  ])('refuses %s', (_name, route) => {
    expect(() => parseRoute(route)).toThrow();
  });

  // Plan Eksekusi: Claude through the Messages API, never a model that needs 30-day retention.
  it('refuses Claude Fable and Mythos for their retention, before any price is looked up', () => {
    for (const model of ['claude-fable-5-2', 'claude-fable-5-1', 'claude-mythos-5-2', 'claude-mythos-preview']) {
      expect(() => parseRoute(`anthropic:${model}`)).toThrow(/30-day retention/);
    }
  });
});

describe('readRoutes and envRoutes', () => {
  const env = {
    LLM_ROUTES: ' ask=anthropic:claude-haiku-5-5, agent:konten=gemini:gemini-3.1-flash-lite ,*=openai:gpt-5-nano',
  };

  it('reads each purpose, with * for the rest, and no route at all when nothing is set', async () => {
    expect(readRoutes(env)).toEqual(
      new Map([
        ['ask', 'anthropic:claude-haiku-5-5'],
        ['agent:konten', 'gemini:gemini-3.1-flash-lite'],
        ['*', 'openai:gpt-5-nano'],
      ]),
    );
    const routes = envRoutes(env);
    await expect(routes('ask')).resolves.toBe('anthropic:claude-haiku-5-5');
    await expect(routes('agent:riset')).resolves.toBe('openai:gpt-5-nano');
    await expect(envRoutes({ LLM_ROUTES: 'ask=anthropic:claude-haiku-5-5' })('agent:riset')).resolves.toBeUndefined();
    await expect(envRoutes({})('ask')).resolves.toBeUndefined();
  });

  it('with exact, honours only a route that names the purpose, never the * fallback', async () => {
    const exact = envRoutes(env, true);
    await expect(exact('ask')).resolves.toBe('anthropic:claude-haiku-5-5');
    await expect(exact('agent:cs-faq')).resolves.toBeUndefined();
    await expect(envRoutes(env)('agent:cs-faq')).resolves.toBe('openai:gpt-5-nano');
  });

  it.each([
    ['an entry without =', 'anthropic:claude-haiku-5-5'],
    ['a purpose that is not one', 'chat bebas=anthropic:claude-haiku-5-5'],
    ['a purpose named twice', 'ask=anthropic:claude-haiku-5-5,ask=openai:gpt-5-nano'],
    ['a route with no price', 'ask=openai:gpt-6'],
    ['a Fable route', 'ask=anthropic:claude-fable-5-2'],
  ])('refuses the whole list for %s: a typo never sends a call elsewhere', (_name, routes) => {
    expect(() => readRoutes({ LLM_ROUTES: routes })).toThrow();
  });
});

describe('vendorKey', () => {
  it('reads each vendor its own variable, never the names other tools read', () => {
    expect(vendorKey('anthropic', { LLM_ANTHROPIC_API_KEY: 'test-key-0000', ANTHROPIC_API_KEY: 'other' })).toBe(
      'test-key-0000',
    );
    expect(() => vendorKey('anthropic', { ANTHROPIC_API_KEY: 'test-key-0000' })).toThrow(
      'LLM_ANTHROPIC_API_KEY is not set',
    );
    expect(vendorKey('gemini', { LLM_GEMINI_API_KEY: 'test-key-0000' })).toBe('test-key-0000');
  });

  it('refuses a key that could not travel in a header, without quoting it', () => {
    expect(() => vendorKey('openai', { LLM_OPENAI_API_KEY: 'sk test key 0000' })).toThrow(
      /^LLM_OPENAI_API_KEY is not a key/,
    );
    expect(() => vendorKey('openai', { LLM_OPENAI_API_KEY: 'sk test key 0000' })).not.toThrow(/sk test/);
  });
});

describe('personalDataVendors and usdIdr', () => {
  it('approves no vendor for personal data unless named', () => {
    expect(personalDataVendors({})).toEqual(new Set());
    expect(personalDataVendors({ LLM_PERSONAL_DATA_VENDORS: 'anthropic, gemini' })).toEqual(
      new Set(['anthropic', 'gemini']),
    );
    expect(() => personalDataVendors({ LLM_PERSONAL_DATA_VENDORS: 'deepseek' })).toThrow();
  });

  it('takes whole rupiah per dollar and nothing else', () => {
    expect(usdIdr({ LLM_USD_IDR: '16500' })).toBe(16_500n);
    for (const bad of [undefined, '', '16.500', '16500.5', '0', '999', 'abc', '16500000']) {
      expect(() => usdIdr({ LLM_USD_IDR: bad })).toThrow();
    }
  });
});

describe('prices', () => {
  it('prices every listed model above zero, for a vendor this app speaks to', () => {
    for (const vendor of VENDORS) {
      for (const price of Object.values(PRICES[vendor])) {
        expect(price.inputUsdPerMTok).toBeGreaterThan(0);
        expect(price.outputUsdPerMTok).toBeGreaterThan(0);
      }
    }
  });

  it('turns tokens into micro-rupiah exactly, rounding up only at the end', () => {
    // 1,000 in at $0.10 and 200 out at $0.50 a million, at Rp16.500: Rp1,65 + Rp1,65.
    expect(costMicroIdr(PRICES.anthropic['claude-haiku-5-5']!, 1000, 200, 16_500n)).toBe(3_300_000n);
    // One token at $0.05 a million is 825 micro-rupiah at Rp16.500, and 825,05 at Rp16.501.
    expect(costMicroIdr(PRICES.openai['gpt-5-nano']!, 1, 0, 16_500n)).toBe(825n);
    expect(costMicroIdr(PRICES.openai['gpt-5-nano']!, 1, 0, 16_501n)).toBe(826n);
    expect(costMicroIdr(PRICES.openai['gpt-5-nano']!, 0, 0, 16_500n)).toBe(0n);
  });

  it('adds up many tiny calls to what they cost: each rounds up once, by under one micro-rupiah, with no price step', () => {
    const price = PRICES.openai['gpt-5-nano']!;
    const exact = (tokens: number) => costMicroIdr(price, tokens, 0, 16_500n);
    // One token costs 825 micro-rupiah, so 1,000 calls of one token cost 825,000: no minimum charge.
    expect(Array.from({ length: 1000 }, () => exact(1)).reduce((a, b) => a + b, 0n)).toBe(exact(1000));
    // A cost that does not divide evenly rounds up by less than one micro-rupiah per call.
    const odd = costMicroIdr(price, 3, 7, 16_501n);
    expect(odd * 1_000_000n - (3n * 50_000n + 7n * 400_000n) * 16_501n).toBeLessThan(1_000_000n);
  });
});

describe('timeoutFor', () => {
  it('is two minutes unless told otherwise, per purpose, with * for the rest', () => {
    expect(DEFAULT_TIMEOUT_MS).toBe(120_000);
    expect(timeoutFor('ask', {})).toBe(120_000);
    const env = { LLM_TIMEOUTS: 'ask=45, agent:konten=300, *=90' };
    expect(timeoutFor('ask', env)).toBe(45_000);
    expect(timeoutFor('agent:konten', env)).toBe(300_000);
    expect(timeoutFor('agent:lain', env)).toBe(90_000);
    expect(timeoutFor('eval', env)).toBe(90_000);
  });

  it.each(['ask', 'ask=', 'ask=0', 'ask=1.5', 'ask=abc', 'chat=10', 'ask=10,ask=20', '=10'])(
    'refuses %j rather than guess',
    (LLM_TIMEOUTS) => {
      expect(() => timeoutFor('ask', { LLM_TIMEOUTS })).toThrow();
    },
  );
});
