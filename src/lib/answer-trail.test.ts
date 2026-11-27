import { describe, expect, it } from 'vitest';
import { type AnswerTrailEntry, checkAnswerTrailEntry } from './answer-trail';

const entry: AnswerTrailEntry = {
  legalEntityIds: ['3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90'],
  actorId: '9d1b2c3a-4e5f-4a6b-8c7d-0e1f2a3b4c5d',
  actorRole: 'HEAD_OFFICE',
  metricKeys: ['orders.completed', 'revenue_net'],
  outcome: 'ANSWERED',
  model: 'model-x.1:latest',
  tokensIn: 1200,
  tokensOut: 80,
  costMicroIdr: 450_000n,
  latencyMs: 900,
};

// The trail takes no free text: a question or an answer can carry a name or a phone number.
describe('checkAnswerTrailEntry', () => {
  it('takes ids, closed values and numbers', () => {
    expect(() => checkAnswerTrailEntry(entry)).not.toThrow();
    expect(() =>
      checkAnswerTrailEntry({ ...entry, metricKeys: [], outcome: 'REFUSED', model: undefined }),
    ).not.toThrow();
  });

  it.each<[string, Partial<AnswerTrailEntry>]>([
    ['no legal entity', { legalEntityIds: [] }],
    ['a legal entity that is not an id', { legalEntityIds: ['PT Indowater'] }],
    ['an actor that is not an id', { actorId: 'Budi Santoso' }],
    ['a role in free text', { actorRole: 'kepala depot Bandung' }],
    ['a metric key carrying a question', { metricKeys: ['berapa order budi 0812'] }],
    ['a phone number for a metric key', { metricKeys: ['081234567890'] }],
    ['a model id with spaces', { model: 'my model' }],
    ['a fractional token count', { tokensIn: 1.5 }],
    ['a negative latency', { latencyMs: -1 }],
    ['a negative cost', { costMicroIdr: -1n }],
    ['more legal entities than the column holds', { legalEntityIds: Array.from({ length: 65 }, () => entry.legalEntityIds[0]!) }],
    ['more metric keys than the column holds', { metricKeys: Array.from({ length: 33 }, () => 'orders.completed') }],
    ['a metric key carrying a phone number', { metricKeys: ['a081234567890'] }],
    ['a role carrying a phone number', { actorRole: 'A081234567890' }],
  ])('refuses %s', (_name, change) => {
    expect(() => checkAnswerTrailEntry({ ...entry, ...change })).toThrow();
  });
});

describe('the assistant columns (AI-21)', () => {
  it('take an assistant id and a fixed intent key', () => {
    expect(() => checkAnswerTrailEntry({ ...entry, assistant: 'keuangan', intent: 'cash-cod' })).not.toThrow();
    expect(() => checkAnswerTrailEntry({ ...entry, assistant: 'sdm' })).not.toThrow();
  });

  it.each<[string, Partial<AnswerTrailEntry>]>([
    ['a question for an intent', { intent: 'berapa selisih kas Galaxy?' }],
    ['a capital in an assistant', { assistant: 'Keuangan' }],
    ['an intent with a phone number', { intent: '081234567890' }],
    ['an empty assistant', { assistant: '' }],
    ['an assistant longer than the column check', { assistant: `a${'b'.repeat(40)}` }],
  ])('refuses %s', (_name, change) => {
    expect(() => checkAnswerTrailEntry({ ...entry, ...change })).toThrow();
  });
});

