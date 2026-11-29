import { describe, expect, it } from 'vitest';

import { linkUrl, parseToken, sigMatches, signToken } from './link';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const ID = '00000000-0000-4000-8000-000000000001';

describe('document links', () => {
  it('signs and verifies, bound to the id and the version', () => {
    const token = signToken(ID, 1, { DOC_LINK_SECRET: A })!;
    const p = parseToken(token)!;
    expect(p.id).toBe(ID);
    expect(sigMatches(ID, 1, p.sig, { DOC_LINK_SECRET: A })).toBe(true);
    expect(sigMatches(ID, 2, p.sig, { DOC_LINK_SECRET: A })).toBe(false);
    expect(sigMatches('00000000-0000-4000-8000-000000000002', 1, p.sig, { DOC_LINK_SECRET: A })).toBe(false);
    expect(sigMatches(ID, 1, p.sig, { DOC_LINK_SECRET: B })).toBe(false);
  });
  it('refuses a tampered signature and no secret', () => {
    const { sig } = parseToken(signToken(ID, 1, { DOC_LINK_SECRET: A }))!;
    expect(sigMatches(ID, 1, `${sig.slice(0, -1)}${sig.endsWith('x') ? 'y' : 'x'}`, { DOC_LINK_SECRET: A })).toBe(false);
    expect(sigMatches(ID, 1, sig, {})).toBe(false);
    expect(signToken(ID, 1, {})).toBeNull();
  });
  it('rotates: the next secret verifies, signing stays on the first', () => {
    const old = parseToken(signToken(ID, 1, { DOC_LINK_SECRET: A }))!;
    expect(sigMatches(ID, 1, old.sig, { DOC_LINK_SECRET: B, DOC_LINK_SECRET_NEXT: A })).toBe(true);
    expect(signToken(ID, 1, { DOC_LINK_SECRET: B, DOC_LINK_SECRET_NEXT: A })).not.toBe(signToken(ID, 1, { DOC_LINK_SECRET: A }));
  });
  it('parses only well-formed tokens', () => {
    const good = signToken(ID, 1, { DOC_LINK_SECRET: A })!;
    expect(parseToken(good)).not.toBeNull();
    for (const bad of [undefined, 5, '', ID, `${ID}.`, `${ID}.short`, `x.${good.split('.')[1]}`, `${good}.more`, `${good}x`, `${ID}.${'!'.repeat(32)}`]) expect(parseToken(bad), String(bad)).toBeNull();
  });
  it('builds the address from AI_WEB_URL', () => {
    expect(linkUrl(ID, 1, { DOC_LINK_SECRET: A, AI_WEB_URL: 'https://ai.example.test/x' })).toMatch(/^https:\/\/ai\.example\.test\/dok\/p\/[0-9a-f-]{36}\.[A-Za-z0-9_-]{32}$/);
    expect(linkUrl(ID, 1, { DOC_LINK_SECRET: A })).toBeNull();
  });
  it('keeps a quote token and an invoice token apart (AI-25b)', () => {
    const env = { DOC_LINK_SECRET: A };
    const q = parseToken(signToken(ID, 1, env))!;
    const inv = parseToken(signToken(ID, 1, env, 'i'))!;
    expect(inv.sig).not.toBe(q.sig);
    expect(sigMatches(ID, 1, inv.sig, env, 'i')).toBe(true);
    expect(sigMatches(ID, 1, inv.sig, env)).toBe(false);
    expect(sigMatches(ID, 1, q.sig, env, 'i')).toBe(false);
    expect(sigMatches(ID, 2, inv.sig, env, 'i')).toBe(false);
    expect(linkUrl(ID, 1, { ...env, AI_WEB_URL: 'https://ai.example.test' }, 'i')).toMatch(/^https:\/\/ai\.example\.test\/dok\/i\/[0-9a-f-]{36}\.[A-Za-z0-9_-]{32}$/);
  });
});
