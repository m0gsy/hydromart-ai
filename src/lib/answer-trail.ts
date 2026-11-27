import type { AnswerOutcome, PrismaClient } from '@/generated/prisma/client';
import { withLegalEntities } from './legal-entity-scope';

/**
 * The trail of one answer (Plan Eksekusi AI-4): who asked, about which legal entities, which
 * metrics it was rendered from, how it ended and what it cost. It takes no free text, because a
 * question or an answer can carry a name or a phone number someone typed: every field must have
 * the shape of an id, a role or dictionary key, a model id or a number, and keys may not hold a
 * run of digits a phone number would need. HD-6 closes metric keys to the metric dictionary
 * itself; until then a key is checked by its shape.
 */
export interface AnswerTrailEntry {
  legalEntityIds: string[];
  actorId: string;
  actorRole: string;
  metricKeys: string[];
  outcome: AnswerOutcome;
  model?: string;
  tokensIn?: number;
  tokensOut?: number;
  costMicroIdr?: bigint;
  latencyMs?: number;
  /** AI-21: the role assistant that answered and its fixed intent key; never the question. */
  assistant?: string;
  intent?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** hydromart-digital role names: SUPER_ADMIN, HEAD_OFFICE, a custom role's key. */
const ROLE = /^[A-Z][A-Z0-9_]{0,63}$/;
/** Metric dictionary keys (HD-6): `orders.completed`, `revenue_net`. */
const METRIC = /^[a-z][a-z0-9_.]{0,63}$/;
/** A vendor's model id: `claude-haiku-5-5`, `gpt-5-nano`. */
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
/** An assistant id or an intent key: `supervisor`, `cash-cod`. */
const KEY = /^[a-z][a-z0-9-]{0,39}$/;
/** Seven digits in a row: no role or metric key needs them, and a phone number does. */
const DIGIT_RUN = /\d{7}/;
/** As the CHECK in the migration holds them. */
const MAX_LEGAL_ENTITIES = 64;
const MAX_METRIC_KEYS = 32;

function count(name: string, value: number | undefined): void {
  if (value !== undefined && !(Number.isInteger(value) && value >= 0)) {
    throw new Error(`${name} must be a whole number, zero or more`);
  }
}

/** Refuses anything that is not of its field's shape, so no free text reaches the trail. */
export function checkAnswerTrailEntry(entry: AnswerTrailEntry): void {
  if (entry.legalEntityIds.length === 0 || entry.legalEntityIds.length > MAX_LEGAL_ENTITIES) {
    throw new Error(`an answer names 1 to ${MAX_LEGAL_ENTITIES} legal entities`);
  }
  if (entry.metricKeys.length > MAX_METRIC_KEYS) {
    throw new Error(`an answer names at most ${MAX_METRIC_KEYS} metric keys`);
  }
  for (const id of [...entry.legalEntityIds, entry.actorId]) {
    if (!UUID.test(id.toLowerCase())) throw new Error(`not an id: ${JSON.stringify(id)}`);
  }
  if (!ROLE.test(entry.actorRole) || DIGIT_RUN.test(entry.actorRole)) {
    throw new Error(`not a role: ${JSON.stringify(entry.actorRole)}`);
  }
  const badMetric = entry.metricKeys.find((key) => !METRIC.test(key) || DIGIT_RUN.test(key));
  if (badMetric !== undefined) throw new Error(`not a metric key: ${JSON.stringify(badMetric)}`);
  if (entry.model !== undefined && !MODEL.test(entry.model)) {
    throw new Error(`not a model id: ${JSON.stringify(entry.model)}`);
  }
  for (const key of [entry.assistant, entry.intent]) {
    if (key !== undefined && !KEY.test(key)) throw new Error(`not an assistant or intent key: ${JSON.stringify(key)}`);
  }
  count('tokensIn', entry.tokensIn);
  count('tokensOut', entry.tokensOut);
  count('latencyMs', entry.latencyMs);
  if (entry.costMicroIdr !== undefined && entry.costMicroIdr < 0n) throw new Error('a cost cannot be negative');
}

/** Writes the trail inside the scope of exactly the legal entities it names. */
export async function recordAnswer(db: PrismaClient, entry: AnswerTrailEntry): Promise<string> {
  checkAnswerTrailEntry(entry);
  const legalEntityIds = [...new Set(entry.legalEntityIds.map((id) => id.toLowerCase()))];
  const row = await withLegalEntities(db, legalEntityIds, (tx) =>
    tx.answerTrail.create({
      data: { ...entry, legalEntityIds, actorId: entry.actorId.toLowerCase() },
      select: { id: true },
    }),
  );
  return row.id;
}
