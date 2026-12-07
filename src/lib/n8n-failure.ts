import { createHash, timingSafeEqual } from 'node:crypto';

/** Whether an Authorization header carries exactly `Bearer <token>`. Constant time. */
export function bearerMatches(header: string | null, token: string): boolean {
  if (!header || !/^bearer /i.test(header)) return false;
  // Hashed first, so the comparison is between equal lengths whatever was sent.
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(header.slice('bearer '.length).trim()), digest(token));
}

/** What n8n's alarm workflow sends (n8n/workflows/alarm-on-failure.json). */
export type WorkflowFailure = {
  workflow: string;
  executionId: string | null;
  node: string | null;
  message: string | null;
};

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return clean ? clean.slice(0, max) : null;
}

/** Reads the report, or null when it is not one. */
export function readFailure(body: unknown): WorkflowFailure | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const workflow = text(b.workflow, 120);
  if (!workflow) return null;
  return {
    workflow,
    executionId: text(b.executionId, 40),
    node: text(b.node, 120),
    // n8n's own words for the error: a node's message and a status, at most 300 characters.
    message: text(b.message, 300),
  };
}

export function failureAlarm(f: WorkflowFailure, suppressed: number): string {
  const where = f.node ? ` at node "${f.node}"` : '';
  const which = f.executionId ? ` (execution ${f.executionId})` : '';
  const more = suppressed > 0 ? ` (${suppressed} more failure(s) of it since the last alarm)` : '';
  return `n8n workflow "${f.workflow}" failed${where}${which}: ${f.message ?? 'no message'}${more}`;
}

/**
 * One alarm per workflow per window: a workflow that fails on every event would otherwise page
 * once per event. What was held back is counted into the next alarm that goes out.
 */
export class AlarmThrottle {
  private readonly last = new Map<string, { at: number; suppressed: number }>();

  constructor(
    private readonly windowMs = 10 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Null to hold this one back, else how many were held back before it. */
  admit(key: string): number | null {
    const seen = this.last.get(key);
    const now = this.now();
    if (seen && now - seen.at < this.windowMs) {
      seen.suppressed += 1;
      return null;
    }
    const suppressed = seen?.suppressed ?? 0;
    this.last.set(key, { at: now, suppressed: 0 });
    return suppressed;
  }

  /** The alarm did not go out: let the next report try again, with this one and those held back while it was sent counted. */
  undo(key: string, suppressed: number): void {
    const meanwhile = this.last.get(key)?.suppressed ?? 0;
    this.last.set(key, { at: Number.NEGATIVE_INFINITY, suppressed: meanwhile + suppressed + 1 });
  }
}

/**
 * Sends `text` through `send` unless `throttle` holds `key` back; the presses held back are counted into the one that goes
 * out, and one that did not go out (false or a throw) is tried again at the next call. Never throws.
 */
export async function throttledAlarm(throttle: AlarmThrottle, key: string, text: string, send: (text: string) => Promise<boolean>): Promise<void> {
  const held = throttle.admit(key);
  if (held === null) return;
  const sent = await send(held > 0 ? `${text} (${held} more time(s) since the last alarm)` : text).catch(() => false);
  if (!sent) throttle.undo(key, held);
}
