// AI-17a: the pure rules of lead attribution: the switch, the shape of a tracking tag, the calon mitra referral code
// and the campaign code. No database here (record.ts and the other files of this folder own that).
import { randomInt } from 'node:crypto';

/** Blank = off: nothing is captured, the screens answer 404 (the way META_LEADS_ENABLED works). */
export const attributionOn = (): boolean => ['true', '1'].includes((process.env.ATTRIBUTION_ENABLED ?? '').trim().toLowerCase());

/** The shape of every tracking tag: `?src=`, `utm_*`, the WhatsApp `Kode:` word (the same as SRC_CODE of the public form). */
export const TAG = /^[a-z0-9][a-z0-9._-]{0,63}$/;
/** Six characters with no 0/o/1/l/i look-alikes: 31^6 = 887 million codes. */
export const REF_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
const REF_BODY = /^[23456789abcdefghjkmnpqrstuvwxyz]{6}$/;
/** A tag that belongs to a referral code, a video or an ad variant: a campaign code may never look like one. */
export const RESERVED_TAG = /^(ref|v|a)-[a-z0-9]{6}$/;
export const META_ID = /^[0-9]{5,30}$/;

/** A tracking tag as typed, or null: a bad tag is dropped, never an error (a lead is not lost for a bad tag). */
export function tagOf(raw: unknown): string | null {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return TAG.test(v) ? v : null;
}

/** A referral code as a person types it: any case, spaces, optional `ref-`. The six characters, or null. */
export function refOf(raw: unknown): string | null {
  const v = (typeof raw === 'string' ? raw : '').toLowerCase().replace(/\s+/g, '').replace(/^ref-/, '');
  return REF_BODY.test(v) ? v : null;
}

/** A fresh referral code. The caller retries on a clash (unique per legal entity). */
export const newRefCode = (): string => Array.from({ length: 6 }, () => REF_ALPHABET[randomInt(REF_ALPHABET.length)]).join('');

/** Why a campaign code is refused, or null when it is fine. */
export function campaignCodeError(code: string): 'SHAPE' | 'RESERVED' | null {
  if (!TAG.test(code)) return 'SHAPE';
  return RESERVED_TAG.test(code) ? 'RESERVED' : null;
}

/** A campaign code from its name: lower case words joined by a dash, at most 40 characters; a reserved look is broken with a suffix. */
export function codeFromName(name: string): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
  const code = base || 'kampanye';
  return RESERVED_TAG.test(code) ? `${code}-iklan` : code;
}

/** The `Kode: xxx` tag of a WhatsApp message, or null. A tag, never a command. */
export function kodeFromText(text: string | null): string | null {
  const m = /\bkode\s*:\s*([a-z0-9][a-z0-9._-]{0,63})/i.exec(text ?? '');
  return m ? tagOf(m[1]) : null;
}

/** What the public form sends beside the old fields: each one checked, each dropped silently when bad. */
export function parseTracking(body: Record<string, unknown>): { utmCampaign: string | null; utmContent: string | null; ref: string | null } {
  return { utmCampaign: tagOf(body.utmCampaign), utmContent: tagOf(body.utmContent), ref: refOf(body.ref) };
}

/** Cost per unit in whole rupiah: null (shown "belum ada") when nothing was spent yet or nothing was counted, never 0. */
export const perUnit = (spend: number | null, n: number): number | null => (spend === null || n <= 0 ? null : Math.round(spend / n));

/** A month `YYYY-MM`. */
export const MONTH = /^[0-9]{4}-(0[1-9]|1[0-2])$/;
export const MAX_IDR = 2_000_000_000;
