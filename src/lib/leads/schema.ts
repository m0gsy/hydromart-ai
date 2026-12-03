import type { CapitalRange, LocationOwnership, StartPlan } from '@/generated/prisma/client';
import { toE164 } from '@/lib/crm/phone';
import { CAPITAL, OWNERSHIP, START_PLAN } from '@/lib/crm/labels';
import { FORM_CONSENT_VERSION } from './consent-text';

/** What the public form sends, checked on the server (AI-14). Every message is the text the page shows. */

// The twin of PLACE_NAME_PATTERN in hydromart-digital (apps/web waralaba page, depot-service,
// crm-service): a place name, never a link. schema.test.ts pins the source string.
export const PLACE_NAME = /^(?=.*\p{L})(?!.*\.[\p{L}\p{M}]{2})[\p{L}\p{M} .,'’()-]+$/u;
export const SRC_CODE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export type LeadInput = {
  fullName: string;
  /** E.164. */
  phone: string;
  city: string;
  province: string;
  /** AK-5b: the one place field of the site form; the intake matches it to city, province and kecamatan. Null = the older city and province fields. */
  locationText?: string | null;
  capitalRange: CapitalRange;
  locationOwnership: LocationOwnership;
  startPlan: StartPlan;
  src: string | null;
};

export type LeadErrors = Partial<
  Record<'fullName' | 'phone' | 'city' | 'province' | 'locationText' | 'capitalRange' | 'locationOwnership' | 'startPlan' | 'src' | 'consent' | 'consentVersion', string>
>;

const trimmed = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
// control and invisible format characters
const HIDDEN = /[\p{Cc}\p{Cf}]/u;

/** A full name as the form and the WhatsApp flow take it: 2 to 120 characters, nothing hidden, no link or address. */
export const nameOk = (v: string): boolean => v.length >= 2 && v.length <= 120 && !HIDDEN.test(v) && !/https?:|www\.|@/i.test(v);
/** A place name as the form and the WhatsApp flow take it: 1 to 80 characters, letters and place punctuation. */
export const placeOk = (v: string): boolean => v.length >= 1 && v.length <= 80 && PLACE_NAME.test(v);

function place(v: unknown, label: string): { value: string; error?: string } {
  const value = trimmed(v);
  if (value.length < 1 || value.length > 80) return { value, error: `${label} wajib diisi, paling banyak 80 huruf.` };
  if (!PLACE_NAME.test(value)) return { value, error: `${label} hanya boleh berisi huruf dan tanda baca nama tempat.` };
  return { value };
}

function pick<T extends string>(table: Record<string, string>, v: unknown, fallback: T): T | null {
  if (v === undefined || v === null || v === '') return fallback;
  return typeof v === 'string' && Object.hasOwn(table, v) ? (v as T) : null;
}

export function parseLead(body: Record<string, unknown>): { ok: true; value: LeadInput } | { ok: false; errors: LeadErrors } {
  const errors: LeadErrors = {};
  const fullName = trimmed(body.fullName);
  if (!nameOk(fullName)) {
    errors.fullName = 'Nama lengkap wajib diisi (2 sampai 120 huruf), tanpa tautan.';
  }
  const phone = typeof body.phone === 'string' ? toE164(body.phone) : null;
  if (!phone) errors.phone = 'Nomor HP harus nomor seluler Indonesia, misalnya 0812 3456 7890.';
  const locationText = trimmed(body.locationText);
  let city: { value: string } = { value: '' };
  let province: { value: string } = { value: '' };
  if (body.locationText !== undefined) {
    if (locationText.length < 3 || locationText.length > 120 || !PLACE_NAME.test(locationText)) {
      errors.locationText = 'Isi kecamatan dan kota rencana depot, 3 sampai 120 huruf, misalnya Setu, Kab. Bekasi.';
    }
    // Provisional: the intake replaces both with the BPS match (or keeps the text after the last comma as the city).
    city = { value: locationText.slice(locationText.lastIndexOf(',') + 1).trim().slice(0, 80) };
  } else {
    const c = place(body.city, 'Kota');
    if (c.error) errors.city = c.error;
    city = c;
    const pr = place(body.province, 'Provinsi');
    if (pr.error) errors.province = pr.error;
    province = pr;
  }
  const capitalRange = pick<CapitalRange>(CAPITAL, body.capitalRange, 'UNKNOWN');
  if (!capitalRange) errors.capitalRange = 'Pilihan dana tidak dikenali.';
  const locationOwnership = pick<LocationOwnership>(OWNERSHIP, body.locationOwnership, 'UNKNOWN');
  if (!locationOwnership) errors.locationOwnership = 'Pilihan lokasi usaha tidak dikenali.';
  // The site form asks for it (a radio group); the older forms leave it open.
  else if (body.locationText !== undefined && locationOwnership === 'UNKNOWN') errors.locationOwnership = 'Pilih salah satu keadaan lokasi depot.';
  const startPlan = pick<StartPlan>(START_PLAN, body.startPlan, 'UNDECIDED');
  if (!startPlan) errors.startPlan = 'Pilihan rencana mulai tidak dikenali.';
  const rawSrc = trimmed(body.src).toLowerCase();
  if (rawSrc && !SRC_CODE.test(rawSrc)) errors.src = 'Kode tautan tidak dikenali.';
  if (body.consent !== true) errors.consent = 'Centang persetujuan untuk melanjutkan.';
  if (body.consentVersion !== FORM_CONSENT_VERSION) errors.consentVersion = 'Teks persetujuan sudah berubah. Muat ulang halaman ini.';
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      fullName,
      phone: phone!,
      city: city.value,
      province: province.value,
      locationText: body.locationText !== undefined ? locationText : null,
      capitalRange: capitalRange!,
      locationOwnership: locationOwnership!,
      startPlan: startPlan!,
      src: rawSrc || null,
    },
  };
}
