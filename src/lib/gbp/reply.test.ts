import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/llm/call', () => ({ askLlm: vi.fn() }));
import { askLlm } from '@/lib/llm/call';

import { draftReply, llmReplyOk, quotesReview, replyTemplate, replyTextOk, reviewVersion } from './reply';

const ENTITY = '00000000-0000-4000-8000-000000000080';
const REVIEW = { rating: 2, comment: 'Airnya terlambat datang dan kurirnya tidak ramah sama sekali, hubungi saya 081234567890' };
const ok = (text: string) => ({ ok: true as const, text, model: 'stand-in-1', usedPercent: 1, warn: false, tokensIn: 1, tokensOut: 1, costMicroIdr: 5n, latencyMs: 1 });
const refused = (reason: string) => ({ ok: false as const, reason, costMicroIdr: 3n }) as never;

beforeEach(() => vi.clearAllMocks());

describe('replyTemplate', () => {
  it.each([1, 2, 3, 4, 5])('a %i star template holds every rule: no digit, no web address, no forbidden wording, at most 3 sentences', (n) => {
    const t = replyTemplate(n);
    expect(replyTextOk(t)).toBe(true);
    expect(llmReplyOk(t, null)).toBe(true);
    expect(t).not.toMatch(/\p{N}/u);
  });

  it('thanks for 4-5, asks what to improve at 3, apologises and points to the app at 1-2', () => {
    expect(replyTemplate(5)).toBe(replyTemplate(4));
    expect(replyTemplate(3)).toContain('tingkatkan');
    expect(replyTemplate(2)).toBe(replyTemplate(1));
    expect(replyTemplate(1)).toMatch(/maaf/i);
    expect(replyTemplate(1)).toContain('aplikasi');
  });
});

describe('the output check', () => {
  it('refuses a digit, a quote of over 20 characters, a fourth sentence, a web address and a phone-like run', () => {
    expect(llmReplyOk('Terima kasih atas ulasannya.', null)).toBe(true);
    expect(llmReplyOk('Kami buka pukul 7 pagi.', null)).toBe(false);
    expect(llmReplyOk('Satu. Dua. Tiga. Empat.', null)).toBe(false);
    expect(llmReplyOk('Kunjungi www.contoh.id ya.', null)).toBe(false);
    expect(llmReplyOk('Mohon maaf, kurirnya tidak ramah sama sekali menurut Anda.', 'Kurirnya tidak ramah sama sekali dan lambat')).toBe(false);
    expect(llmReplyOk('Mohon maaf atas pengalaman Anda.', 'Kurirnya tidak ramah sama sekali dan lambat')).toBe(true);
    expect(llmReplyOk('', null)).toBe(false);
  });

  it('a quote of exactly 20 characters passes and 21 does not', () => {
    const review = 'abcdefghijklmnopqrstuvwxyz';
    expect(quotesReview('xx abcdefghijklmnopqrst yy', review)).toBe(false);
    expect(quotesReview('xx abcdefghijklmnopqrstu yy', review)).toBe(true);
  });

  it('the review version changes with the text and with the update time', () => {
    const t = new Date('2026-12-10T00:00:00Z');
    expect(reviewVersion('a', t)).toBe(reviewVersion('a', new Date(t)));
    expect(reviewVersion('a', t)).not.toBe(reviewVersion('b', t));
    expect(reviewVersion('a', t)).not.toBe(reviewVersion('a', new Date(t.getTime() + 1)));
    expect(reviewVersion(null, t)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('draftReply', () => {
  const db = {} as never;
  const template = replyTemplate(2);

  it('is the template with no route or key, and with no entity for the answer trail', async () => {
    expect(await draftReply(db, REVIEW, null)).toMatchObject({ body: template, author: 'AGENT_TEMPLATE', model: null });
    expect(await draftReply(db, REVIEW, { entityId: null })).toMatchObject({ body: template, why: 'NO_ENTITY' });
    expect(askLlm).not.toHaveBeenCalled();
  });

  it('asks the model as agent:reputasi with personal data allowed to be refused and no number allowed', async () => {
    vi.mocked(askLlm).mockResolvedValueOnce(ok('Mohon maaf atas pengalaman Anda. Silakan hubungi Hydromart lewat aplikasi.'));
    const d = await draftReply(db, REVIEW, { entityId: ENTITY });
    expect(d).toMatchObject({ author: 'AGENT_LLM', model: 'stand-in-1', body: 'Mohon maaf atas pengalaman Anda. Silakan hubungi Hydromart lewat aplikasi.', costMicroIdr: 5n });
    expect(askLlm).toHaveBeenCalledWith(db, expect.objectContaining({ purpose: 'agent:reputasi', personalData: true, numbers: {}, trail: expect.objectContaining({ legalEntityIds: [ENTITY] }) }));
  });

  it.each([['PERSONAL_DATA'], ['STRAY_NUMBER'], ['NOT_CONFIGURED'], ['CAPPED']])('keeps the template when the guard answers %s', async (reason) => {
    vi.mocked(askLlm).mockResolvedValueOnce(refused(reason));
    expect(await draftReply(db, REVIEW, { entityId: ENTITY })).toMatchObject({ body: template, author: 'AGENT_TEMPLATE', model: null, why: reason, costMicroIdr: 3n });
  });

  it('keeps the template when the model writes a digit, quotes the review, runs long, or the call throws', async () => {
    for (const text of ['Kami minta maaf, hubungi kami 24 jam.', 'Airnya terlambat datang dan kurirnya tidak ramah sama sekali, mohon maaf.', 'Satu. Dua. Tiga. Empat.']) {
      vi.mocked(askLlm).mockResolvedValueOnce(ok(text));
      expect(await draftReply(db, REVIEW, { entityId: ENTITY })).toMatchObject({ body: template, author: 'AGENT_TEMPLATE', why: 'RULES' });
    }
    vi.mocked(askLlm).mockRejectedValueOnce(new Error('boom'));
    expect(await draftReply(db, REVIEW, { entityId: ENTITY })).toMatchObject({ body: template, why: 'FAILED' });
  });
});
