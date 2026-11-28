import type { Category } from '../cap';
import { DONE, ERROR } from '../cs-rules';

/**
 * SA-3: the pure rules of the Sales inbox on number 3 (/calon-mitra/wa): its tabs, its two SLA limits
 * (in working minutes, the same clock as the lead SLA) and the fixed result texts. The result codes are
 * the ones of cs-rules.ts; only the two that name the number are worded for number 3.
 */
export const SALES_TABS = ['antrean', 'saya', 'semua'] as const;
export type SalesTab = (typeof SALES_TABS)[number];
export const SALES_TAB_LABEL: Record<SalesTab, string> = { antrean: 'Antrean', saya: 'Saya', semua: 'Semua' };
export const isSalesTab = (v: unknown): v is SalesTab => typeof v === 'string' && (SALES_TABS as readonly string[]).includes(v);

/** A chat waits for Sales: yellow after 30 working minutes, red after 120 (two hours). */
export const SALES_REMIND_MINUTES = 30;
export const SALES_ESCALATE_MINUTES = 120;
export type SlaLevel = 'GREEN' | 'YELLOW' | 'RED';
export const slaLevel = (minutes: number): SlaLevel => (minutes >= SALES_ESCALATE_MINUTES ? 'RED' : minutes >= SALES_REMIND_MINUTES ? 'YELLOW' : 'GREEN');
export const SLA_TEXT: Record<SlaLevel, string> = { GREEN: 'SLA hijau', YELLOW: 'Kuning: lewat 30 mnt kerja', RED: 'Merah: lewat 2 jam kerja' };
export const SLA_KIND = { GREEN: 'complete', YELLOW: 'attention', RED: 'hold' } as const;

/** The cap categories a line has a row for: number 2 sends no marketing, so it can never be given a cap for it. */
export const CATEGORIES: Record<'CS' | 'SALES', readonly Category[]> = { CS: ['SERVICE', 'UTILITY'], SALES: ['SERVICE', 'UTILITY', 'MARKETING'] };

export const SALES_ERROR = { ...ERROR, NOT_READY: 'Konfigurasi WhatsApp nomor 3 belum lengkap.', OFF: 'WhatsApp nomor 3 belum dibuka.' } as const;
export const SALES_DONE = DONE;

/** Why the SALES line refuses to be ready on its entity (names only), for the settings card; null when the entity is not the reason. */
export function entityRefusal(env: Record<string, string | undefined>): string | null {
  const own = env.WA3_LEGAL_ENTITY_ID?.trim().toLowerCase();
  const other = env.WA2_LEGAL_ENTITY_ID?.trim().toLowerCase();
  const form = env.LEAD_FORM_LEGAL_ENTITY_ID?.trim().toLowerCase();
  if (!own) return null;
  if (own === other) return 'WA3_LEGAL_ENTITY_ID sama dengan badan hukum nomor 2 (WA2_LEGAL_ENTITY_ID). Nomor 3 harus memakai badan hukum lain supaya percakapannya terpisah.';
  if (form && own !== form) return 'WA3_LEGAL_ENTITY_ID berbeda dari LEAD_FORM_LEGAL_ENTITY_ID. Calon mitra nomor 3 dan formulir harus berada di badan hukum yang sama.';
  return null;
}
