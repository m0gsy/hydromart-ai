import type { PrismaClient } from '@/generated/prisma/client';
import { KEY_SLOTS, type KeySlot, SLOT_ENV } from './vendors';

/**
 * AI-LLM2: which of the two Anthropic keys serves a call. The primary is a setting SUPER_ADMIN
 * makes (llm_key_settings, SUBSCRIPTION until then). A key that answers "out of credit" rests for
 * an hour while the other serves; this memory is per process, and a restart forgets it (the next
 * call learns it again in one request). Each move is one llm_key_switches row: slot names, a fixed
 * reason and the purpose, never a key and never a prompt.
 */
export const REST_MS = 60 * 60_000;
export const OUT_OF_CREDIT = 'kredit habis';
const PRIMARY_CACHE_MS = 30_000;

export interface KeySwitch {
  from: KeySlot;
  to: KeySlot;
  purpose: string;
}

const restingUntil = new Map<KeySlot, number>();
let cached: { primary: KeySlot; until: number } | undefined;

/** For tests: forget what the process learned. */
export function forgetKeyState(): void {
  restingUntil.clear();
  cached = undefined;
}

export const restKey = (slot: KeySlot, nowMs: number): void => void restingUntil.set(slot, nowMs + REST_MS);

/** The configured slots in the order to try them: the primary first, a resting key after the others. */
export function orderSlots(configured: readonly KeySlot[], primary: KeySlot, nowMs: number): KeySlot[] {
  const wanted = [primary, primary === 'PAYG' ? 'SUBSCRIPTION' : 'PAYG'].filter((s): s is KeySlot =>
    configured.includes(s as KeySlot),
  );
  const awake = (s: KeySlot) => (restingUntil.get(s) ?? 0) <= nowMs;
  return [...wanted.filter(awake), ...wanted.filter((s) => !awake(s))];
}

/** The primary from the database, read at most every 30 seconds; SUBSCRIPTION when it cannot be read. */
export async function primaryOf(db: PrismaClient, nowMs = Date.now()): Promise<KeySlot> {
  if (cached && cached.until > nowMs) return cached.primary;
  try {
    const row = await db.llmKeySettings.findUnique({ where: { id: 1 } });
    cached = { primary: row?.primary ?? 'SUBSCRIPTION', until: nowMs + PRIMARY_CACHE_MS };
    return cached.primary;
  } catch {
    console.error('llm: the primary Anthropic key setting is unreadable, using SUBSCRIPTION');
    return 'SUBSCRIPTION';
  }
}

/** The page changed the setting: the next call reads it afresh. */
export const forgetPrimary = (): void => {
  cached = undefined;
};

export const recordSwitch = (db: PrismaClient, s: KeySwitch) =>
  db.llmKeySwitch.create({ data: { ...s, reason: OUT_OF_CREDIT } });

/** What the SUPER_ADMIN page shows: names only. A key resting is read off the last switch, which holds on any server process. */
export async function keyState(db: PrismaClient, env: Record<string, string | undefined>, nowMs = Date.now()) {
  const [row, switches] = await Promise.all([
    db.llmKeySettings.findUnique({ where: { id: 1 } }),
    db.llmKeySwitch.findMany({ orderBy: { at: 'desc' }, take: 20 }),
  ]);
  const last = switches[0];
  const until = last ? last.at.getTime() + REST_MS : 0;
  return {
    installed: Object.fromEntries(KEY_SLOTS.map((s) => [s, Boolean(env[SLOT_ENV[s]])])) as Record<KeySlot, boolean>,
    primary: row?.primary ?? ('SUBSCRIPTION' as KeySlot),
    resting: last && until > nowMs ? { slot: last.from, until: new Date(until) } : null,
    switches,
  };
}
