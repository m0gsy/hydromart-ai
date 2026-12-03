// AI-30: the content rules in one place, used by the claims registry, the drafts, the Konten agent and the
// approval inbox. Pure: no database. The repo gate forbids spelling the wording of the wrong audience term, so
// the house rules come from agents/text.ts and the banned list below holds nothing the gate forbids.
import { createHash } from 'node:crypto';

import { breaksHouseRules } from '@/lib/agents/text';

/** Promises and testimonials no text of ours may carry. Whole phrases, any case; no testimonial text is ever produced or stored. */
const BANNED_PHRASES = [
  'pasti untung',
  'untung pasti',
  'dijamin',
  'bebas risiko',
  'tanpa risiko',
  'penghasilan pasti',
  'balik modal pasti',
  'kaya raya',
  'passive income',
  'testimoni',
  'kesaksian',
  'kata pelanggan',
  'kata mitra',
];
// Any run of whitespace stands for the space between the words of a phrase, and the text is read in NFKC first
// (a no-break space, a full-width letter or a ligature does not hide a phrase).
const BANNED = new RegExp(`\\b(?:${BANNED_PHRASES.map((p) => p.replace(/ /g, '\\s+')).join('|')})`, 'i');

export const hasBannedPhrase = (text: string): boolean => BANNED.test(text.normalize('NFKC'));
/** The house rules (wording, long dash, emoji) and the banned phrases together. */
export const breaksContentRules = (text: string): boolean => breaksHouseRules(text) || hasBannedPhrase(text);

/** AK-7a: the codes of the automatic checks, which a revision request may name as the rule that failed. */
/** AI-AK7b: a video adds `promise`, `brief`, `label`, `subtitle` and `legal` to the post's own four. */
export const CONTENT_RULE_CODES = ['claims', 'wording', 'numbers', 'fits', 'promise', 'brief', 'label', 'subtitle', 'legal'] as const;
/**
 * AK-7a: a revision note is 1 to 500 characters, keeps the house and banned wording out, and carries no link, handle or run
 * of 7 digits (no personal data: the same plain-text line the video script details hold).
 */
export const revisionNoteOk = (note: string, breaks: (text: string) => boolean = breaksContentRules): boolean =>
  note.length >= 1 && note.length <= 500 && !breaks(note) && !/https?:|www\.|@|(?:\d[\s.\-]?){7}/i.test(note);

/** The last line of every visual brief: a real photo by the team, never AI people, depots or testimonials. */
export const NO_AI_PEOPLE = 'Gunakan foto asli dari tim; tanpa orang, depot, atau testimoni buatan AI.';
export const withBriefRule = (brief: string): string => {
  const b = brief.trim();
  return b.endsWith(NO_AI_PEOPLE) ? b : `${b} ${NO_AI_PEOPLE}`.trim();
};

/** The call to action: fixed text with no digit, the lead form's page only while that form is open (AI-14). */
export const ctaLine = (formOpen: boolean): string =>
  formOpen ? 'Ingin jadi calon mitra Hydromart? Isi formulir di halaman /daftar-mitra.' : 'Hubungi tim kemitraan Hydromart.';

export type CitedClaim = { id: string; text: string; status: 'DRAFT' | 'APPROVED' | 'WITHDRAWN'; validFrom: string; validTo: string | null };

/** A claim may be cited on a day when it is APPROVED and the day lies within its validity. */
export const validOn = (claim: Pick<CitedClaim, 'status' | 'validFrom' | 'validTo'>, day: string): boolean =>
  claim.status === 'APPROVED' && claim.validFrom <= day && (claim.validTo === null || day <= claim.validTo);

const tokensWithDigit = (text: string): string[] =>
  text
    .split(/\s+/)
    .map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase())
    .filter((t) => /\p{N}/u.test(t));

/**
 * Every word of the text that holds a digit must stand in the text of a cited claim; a text with a
 * digit and no cited claim fails. Titles are checked the same way as bodies.
 */
export function numbersFromClaims(text: string, cited: readonly Pick<CitedClaim, 'text'>[]): boolean {
  const allowed = new Set(cited.flatMap((c) => tokensWithDigit(c.text)));
  return tokensWithDigit(text).every((t) => allowed.has(t));
}

/** `fits` exists for a video only: the narration is short enough to be spoken in its duration. */
export type ContentChecks = { claims: boolean; wording: boolean; numbers: boolean; fits?: boolean };
/** `extraText` and `durationSec` are a video's shot list with its on-screen text, and its length (AI-18). */
export type ContentCheckInput = { title: string; body: string; scheduledOn: string; topic: string; visualBrief?: string | null; extraText?: string | null; durationSec?: number | null };

/** About 150 words a minute, 15 characters a second. */
export const narrationFits = (body: string, durationSec: number): boolean => body.length <= durationSec * 15;
/** The shot list's own "Adegan N:" numbers are scene numbers, not figures. */
const withoutSceneNumbers = (text: string): string => text.replace(/^[ ]*Adegan[ ]+[0-9]+[ ]*:/gim, 'Adegan:');

/** The brief without its fixed last line (which names the testimonials it bans), as the words to check. */
export const briefWords = (brief: string | null | undefined): string => (brief ?? '').replace(NO_AI_PEOPLE, '');

/**
 * The three automatic checks of a post, recomputed whenever they are needed (on submit, on approve,
 * and every time the inbox is read): every cited claim approved and valid on the day, no forbidden
 * wording, no number that is not from a cited claim. A news post (KABAR_HYDROMART) with no digit
 * may cite nothing; any other needs at least one claim.
 */
export function contentChecks(item: ContentCheckInput, cited: readonly CitedClaim[]): ContentChecks {
  const text = `${item.title}\n${item.body}\n${briefWords(item.visualBrief)}${item.extraText ? `\n${withoutSceneNumbers(item.extraText)}` : ''}`;
  const newsWithoutNumber = item.topic === 'KABAR_HYDROMART' && !/\p{N}/u.test(text);
  return {
    claims: cited.every((c) => validOn(c, item.scheduledOn)) && (cited.length > 0 || newsWithoutNumber),
    wording: !breaksContentRules(text),
    numbers: numbersFromClaims(text, cited),
    ...(item.durationSec == null ? {} : { fits: narrationFits(item.body, item.durationSec) }),
  };
}

/** What the approver saw: the post and the state of the claims it cites. Approval is refused when it changed since. */
export const contentVersion = (item: ContentCheckInput & { channel: string; status: string; submittedAt: Date | null }, cited: readonly CitedClaim[]): string =>
  createHash('sha256')
    .update(JSON.stringify([item.title, item.body, item.visualBrief ?? '', item.extraText ?? '', item.durationSec ?? null, item.scheduledOn, item.channel, item.topic, item.status, item.submittedAt?.toISOString() ?? null, cited.map((c) => [c.id, c.status, c.validFrom, c.validTo]).sort()]))
    .digest('hex')
    .slice(0, 16);

export const checksPass = (c: ContentChecks): boolean => c.claims && c.wording && c.numbers && c.fits !== false;

/** The claim categories a topic may draw from (3.5). */
export const TOPIC_CATEGORIES: Record<string, readonly string[]> = {
  EDUKASI_AIR: ['PRODUK'],
  LAYANAN_DEPOT: ['PRODUK', 'DUKUNGAN'],
  PROSES_KEMITRAAN: ['KEMITRAAN', 'KEUANGAN'],
  KABAR_HYDROMART: ['PRODUK', 'HARGA', 'KEMITRAAN', 'DUKUNGAN', 'KEUANGAN', 'LAINNYA'],
};

/** A video post's checked words: the item with its shot list and on-screen text, and its duration (AI-18). */
export const withVideo = <T extends object>(item: T, asset: { shotList: string; onScreenText: string; durationSec: number } | null | undefined): T & Pick<ContentCheckInput, 'extraText' | 'durationSec'> =>
  asset ? { ...item, extraText: `${asset.shotList}\n${asset.onScreenText}`, durationSec: asset.durationSec } : item;
