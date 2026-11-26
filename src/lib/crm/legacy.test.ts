import { describe, expect, it, vi } from 'vitest';
import { capitalRangeOf, fetchLegacy, stageOf } from './legacy';

const ID = '3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90';
const app = (over: Record<string, unknown> = {}) => ({
  id: ID,
  stage: 'PENDING',
  applicantName: 'Budi Santoso',
  applicantPhoneE164: '+6281234567890',
  city: 'Bogor',
  province: 'Jawa Barat',
  proposedName: null,
  investmentAmountIdr: 300_000_000,
  firstSource: null,
  privacyConsentVersion: '2026-11-23',
  submittedAt: '2026-11-01T03:00:00.000Z',
  ...over,
});
const answer = (status: number, body: unknown) => vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
const fetchWith = (f: unknown) => fetchLegacy('tok', { apiUrl: 'https://api.example.test/p', fetchImpl: f as typeof fetch });

describe('capitalRangeOf', () => {
  it.each([
    [null, 'UNKNOWN'],
    [-1, 'UNKNOWN'],
    [Number.NaN, 'UNKNOWN'],
    [0, 'UNDER_100M'],
    [99_999_999, 'UNDER_100M'],
    [100_000_000, 'R100_250M'],
    [249_999_999, 'R100_250M'],
    [250_000_000, 'R250_500M'],
    [499_999_999, 'R250_500M'],
    [500_000_000, 'R500M_1B'],
    [1_000_000_000, 'R500M_1B'],
    [1_000_000_001, 'OVER_1B'],
  ])('%s is %s', (amount, range) => expect(capitalRangeOf(amount)).toBe(range));
});

describe('stageOf', () => {
  it('makes PENDING a new lead and the later stages qualified', () => {
    expect([stageOf('PENDING'), stageOf('DOC_VERIFICATION'), stageOf('SURVEY')]).toEqual(['NEW', 'QUALIFIED', 'QUALIFIED']);
  });
});

describe('fetchLegacy', () => {
  it('asks the legacy-applications route once with the person token, keeping a path prefix', async () => {
    const f = answer(200, { applications: [app()] });
    const read = await fetchWith(f);
    expect(read).toMatchObject({ kind: 'ok', dropped: 0, truncated: false, apps: [{ id: ID, applicantPhoneE164: '+6281234567890', investmentAmountIdr: 300_000_000 }] });
    const [url, init] = f.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.href).toBe('https://api.example.test/p/depot/api/v1/ai/crm/legacy-applications');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('says when hydromart sent fewer than it has (truncated), and only for a literal true', async () => {
    expect(await fetchWith(answer(200, { truncated: true, applications: [] }))).toMatchObject({ kind: 'ok', truncated: true });
    for (const truncated of [false, 'true', 1, null, undefined]) expect(await fetchWith(answer(200, { truncated, applications: [] }))).toMatchObject({ kind: 'ok', truncated: false });
  });

  it('keeps the first source, as text, for the note of the import', async () => {
    expect(await fetchWith(answer(200, { applications: [app({ firstSource: 'Instagram' }), app({ id: '4f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b91', firstSource: 5 })] }))).toMatchObject({
      apps: [{ firstSource: 'Instagram' }, { firstSource: null }],
    });
  });

  it('accepts a missing phone and amount, and drops an entry that breaks the contract, counting it', async () => {
    const bad = [app({ id: 'x' }), app({ stage: 'APPROVED' }), app({ applicantName: 5 }), app({ investmentAmountIdr: '300' }), app({ investmentAmountIdr: -5 }), app({ submittedAt: 'soon' }), null, 'junk'];
    const read = await fetchWith(answer(200, { applications: [app({ applicantPhoneE164: null, investmentAmountIdr: null, privacyConsentVersion: null }), ...bad] }));
    expect(read).toMatchObject({ kind: 'ok', dropped: 8, apps: [{ applicantPhoneE164: null, investmentAmountIdr: null, privacyConsentVersion: null }] });
  });

  it('says forbidden for 403, and unavailable for everything else', async () => {
    expect(await fetchWith(answer(403, {}))).toEqual({ kind: 'forbidden' });
    for (const f of [answer(500, {}), answer(404, {}), answer(200, 'junk'), answer(200, {}), answer(200, { applications: 'all' })]) expect(await fetchWith(f)).toEqual({ kind: 'unavailable' });
    expect(await fetchWith(vi.fn(async () => { throw new TypeError('x'); }))).toEqual({ kind: 'unavailable' });
    expect(await fetchLegacy('t', { apiUrl: '' })).toEqual({ kind: 'unavailable' });
  });
});
