// AI-30: what the competitor register may hold and who may write it. Pure, so every rule is tested
// without a database; the database holds the same shapes as CHECK constraints (migration 20261128160000).
import type { TeamAccess } from '@/lib/agents/rules';
import { breaksHouseRules } from '@/lib/agents/text';
import { isDay } from '@/lib/claims/rules';
import { hidePersonalData } from '@/lib/llm/privacy';

export const KINDS = ['DEPOT_ISI_ULANG', 'AGEN_GALON', 'MEREK_GALON', 'ANTAR_ONLINE', 'LAINNYA'] as const;
export const SOURCES = ['LAPANGAN', 'DATA_TERBUKA', 'PUBLIK_DIAMATI_STAF', 'LAINNYA'] as const;
export const PRODUCTS = ['ISI_ULANG_19L', 'GALON_BARU', 'ONGKIR_ANTAR'] as const;
export const MAX_PRICE_IDR = 1_000_000;
/** Fewer sightings than this in a group are counted but their figures are withheld. */
export const MIN_GROUP = 3;

/** A phone (a run of 7 digits), an email or a link: none belongs in a register of public observations. */
export const personal = (text: string): boolean => /[0-9]{7}/.test(text) || text.includes('@') || /http/i.test(text) || hidePersonalData([text]).texts[0] !== text;
/** A public page of a business, not a chat link, an email or an address with a login or a phone number in it. */
export const publicUrl = (url: string): boolean =>
  url.length <= 300 && /^https:\/\/[^\s@]+$/.test(url) && !/[0-9]{7}/.test(url) && !/wa\.me|whatsapp|t\.me|telegram|mailto/i.test(url) && hidePersonalData([url]).texts[0] === url;
const clean = (text: string, max: number): boolean => text.length <= max && !personal(text) && !breaksHouseRules(text);

export type CompetitorInput = { name: string; brand: string; kind: string; kecamatanCode: string; kelurahanCode: string | null; source: string; note: string };
export type CompetitorProblem = 'BAD_NAME' | 'BAD_KIND' | 'BAD_REGION' | 'BAD_NOTE';

export const nameKey = (name: string): string => name.trim().toLowerCase();

export function competitorProblem(c: CompetitorInput): CompetitorProblem | null {
  if (c.name.trim().length < 1 || !clean(c.name, 100) || !clean(c.brand, 60)) return 'BAD_NAME';
  if (!(KINDS as readonly string[]).includes(c.kind) || !(SOURCES as readonly string[]).includes(c.source)) return 'BAD_KIND';
  if (!/^[0-9]{4,10}$/.test(c.kecamatanCode) || (c.kelurahanCode !== null && !/^[0-9]{4,12}$/.test(c.kelurahanCode))) return 'BAD_REGION';
  return clean(c.note, 300) ? null : 'BAD_NOTE';
}

export type SightingInput = { seenOn: string; product: string; priceIdr: number | null; sourceUrl: string | null; note: string };
export type SightingProblem = 'BAD_DAY' | 'BAD_PRODUCT' | 'BAD_PRICE' | 'BAD_URL' | 'BAD_NOTE';

export function sightingProblem(s: SightingInput, today: string): SightingProblem | null {
  if (!isDay(s.seenOn) || s.seenOn > today) return 'BAD_DAY';
  if (!(PRODUCTS as readonly string[]).includes(s.product)) return 'BAD_PRODUCT';
  if (s.priceIdr !== null && (!Number.isInteger(s.priceIdr) || s.priceIdr < 1 || s.priceIdr > MAX_PRICE_IDR)) return 'BAD_PRICE';
  if (s.sourceUrl !== null && !publicUrl(s.sourceUrl)) return 'BAD_URL';
  return clean(s.note, 300) ? null : 'BAD_NOTE';
}

/** Writing the register: Marketing (the Riset Pasar boss) or whoever may manage the team. */
export const mayWriteCompetitor = (a: TeamAccess): boolean => a.manage || a.role === 'MARKETING';
/** Deleting a sighting: aiTeamManage only. */
export const mayDeleteSighting = (a: TeamAccess): boolean => a.manage;
