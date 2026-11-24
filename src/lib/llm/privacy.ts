/**
 * AI-8: no personal data the code can recognise reaches an LLM vendor. Every outgoing text goes
 * through `hidePersonalData`, which leaves a typed placeholder ([TELEPON_1], [EMAIL_1], [NIK_1],
 * [KODE_1], [ANGKA_1]) where it found one; the answer gets the originals back from a mapping that
 * lives in this call's memory only: never in a log, the database or the vendor's hands.
 *
 * - TELEPON: Indonesian numbers as people write them: 0812-3456-7890, +62 812 3456 7890,
 *   +62 (0)812..., 6281234567890 (wa.me), 0062..., (021) 1234 5678, 812-3456-7890.
 * - EMAIL.
 * - NIK: any 16 digits, as a NIK, a KK number or a card number is written, with or without
 *   spaces, dots or dashes between them.
 * - KODE: what looks like a credential: a JWT, or 32 or more letters and digits in one run (an API
 *   key, a token, a hash, an id).
 * - ANGKA: any other run of seven or more digits, which the answer trail refuses for the same
 *   reason (README, "Data"): a phone number written without its prefix, an account number.
 *
 * The text is folded first (NFKC, invisible format characters removed, every dash a hyphen), so
 * full-width digits, non-breaking spaces and the marks a phone's copy and paste leaves around a
 * number change nothing; the vendor gets the folded text.
 *
 * It cannot recognise a name, an address or a story about someone. A request that may hold those
 * says so (`personalData`), and only a vendor on the owner's allowlist takes it. Nor does it catch
 * a phone number of another country, one spelled out in words or emoji, digits of other scripts
 * (Arabic-Indic and the like), or a 15-digit NPWP in its dotted form, except as seven digits in a
 * row. It guards against what people paste by accident, not against someone set on getting
 * a number past it.
 */
export type PersonalKind = 'TELEPON' | 'EMAIL' | 'NIK' | 'KODE' | 'ANGKA';

/** A placeholder as the model may write it back, give or take spaces and case. */
export const PERSONAL_PLACEHOLDER = /\[\s*(TELEPON|EMAIL|NIK|KODE|ANGKA)_(\d{1,4})\s*\]/gi;

/** Told to the model whenever something was hidden. */
export const PLACEHOLDER_NOTE =
  'Teks dalam kurung siku seperti [TELEPON_1] atau [EMAIL_1] menggantikan data pribadi yang ' +
  'disembunyikan. Bila perlu menyebutnya, tulis penanda itu persis sama.';

// Starts only where a run of address characters starts, so a long run without an @ is read once,
// not once from every one of its characters.
const EMAIL = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}/gu;
const JWT = /eyJ[\w-]{4,}\.[\w-]{4,}\.[\w-]*/g;
const TOKEN = /[\w+/=-]{32,}/g;
const NIK = /(?<!\d)\d(?:[ .-]?\d){15}(?!\d)/g;
const DIGITS = /(?<!\d)\d{7,}(?!\d)/g;
/**
 * Where an Indonesian number may start: +62, 0062, 62, an area code in brackets, a 0, or a bare
 * 8xx written in groups. Never inside a run of digits or a formatted amount (1.625.000.000).
 * nationalNumber decides whether one really does.
 */
const PHONE = /(?<![\d+]|\d[.,])(?:\+ ?62|0062|62|\(0\d{1,3}\)|0|8(?=\d{2,3}[ .-]\d))[\d .()-]{3,30}/g;

function fold(text: string): string {
  return text.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/\p{Pd}/gu, '-');
}

/** The national number (no 0, no 62) of a written Indonesian phone number, or null. */
function nationalNumber(raw: string): string | null {
  // An amount: 625.000.000, dots between threes, no leading zero.
  if (/^[1-9]\d{0,2}(?:\.\d{3})+$/.test(raw)) return null;
  // A date, 08-11-2026 or 08 11 2026, whatever follows it.
  if (/^0?\d[ .-]\d{1,2}[ .-]\d{2,4}(?!\d)/.test(raw)) return null;
  // A phone's digits come in groups of two or more; "0 5 10 15 20" is a list.
  if (raw.replace('(0)', '').split(/\D+/).some((group) => group.length === 1)) return null;
  const digits = raw.replace(/\D/g, '');
  let national =
    raw.startsWith('+') || raw.startsWith('62')
      ? digits.slice(2)
      : raw.startsWith('0062')
        ? digits.slice(4)
        : /^\(?0/.test(raw)
          ? digits.slice(1)
          : digits;
  if (national.startsWith('0')) national = national.slice(1); // +62 (0)812...
  // Mobile: 8 and 8 to 11 more digits. Fixed line: an area code from 2 to 9, 7 to 11 digits in all.
  return /^(?:8\d{8,11}|[2-79]\d{6,10})$/.test(national) ? national : null;
}

/** The longest start of a candidate, cut where a group of digits ends, that is a phone number. */
function longestPhone(text: string, at: number, candidate: string): { raw: string; national: string } | null {
  const ends = [...candidate.matchAll(/\d(?!\d)/g)].map((d) => (d.index ?? 0) + 1).reverse();
  for (const end of ends) {
    // Never through a run of digits: the candidate may have stopped at its length limit.
    if (/\d/.test(text.charAt(at + end))) continue;
    const raw = candidate.slice(0, end);
    const national = nationalNumber(raw);
    if (national !== null) return { raw, national };
  }
  return null;
}

function hidePhones(text: string, hide: (original: string, national: string) => string): string {
  let out = '';
  let from = 0;
  PHONE.lastIndex = 0;
  for (let m = PHONE.exec(text); m !== null; m = PHONE.exec(text)) {
    const found = longestPhone(text, m.index, m[0]);
    if (found === null) {
      // Not here; a number may still start inside this candidate.
      PHONE.lastIndex = m.index + 1;
      continue;
    }
    out += text.slice(from, m.index) + hide(found.raw, found.national);
    from = m.index + found.raw.length;
    PHONE.lastIndex = from;
  }
  return out + text.slice(from);
}

export interface Hidden {
  /** The texts as they may go out, in the order given. */
  texts: string[];
  /** How many distinct values were hidden. */
  count: number;
  /** Puts the originals back into an answer. */
  restore: (answer: string) => string;
}

/**
 * Hides what it recognises in every text, with one numbering across them: the same value gets
 * the same placeholder wherever it appears (a phone number by its national digits, an email
 * whatever its case).
 */
export function hidePersonalData(texts: readonly string[]): Hidden {
  const byValue = new Map<string, string>();
  const originals = new Map<string, string>();
  const counts = new Map<PersonalKind, number>();
  const hide = (kind: PersonalKind, original: string, key = original): string => {
    let placeholder = byValue.get(`${kind}:${key}`);
    if (placeholder === undefined) {
      const n = (counts.get(kind) ?? 0) + 1;
      counts.set(kind, n);
      placeholder = `[${kind}_${n}]`;
      byValue.set(`${kind}:${key}`, placeholder);
      originals.set(placeholder, original);
    }
    return placeholder;
  };

  const hidden = texts.map((text) => {
    let out = fold(text);
    out = out.replace(EMAIL, (m) => hide('EMAIL', m, m.toLowerCase()));
    out = out.replace(JWT, (m) => hide('KODE', m));
    out = out.replace(TOKEN, (m) => (/\d/.test(m) && /[A-Za-z]/.test(m) ? hide('KODE', m) : m));
    // Phone numbers before NIKs: two numbers in a row hold sixteen digits too.
    out = hidePhones(out, (m, national) => hide('TELEPON', m, national));
    out = out.replace(NIK, (m) => hide('NIK', m, m.replace(/\D/g, '')));
    return out.replace(DIGITS, (m) => hide('ANGKA', m));
  });
  return {
    texts: hidden,
    count: originals.size,
    restore: (answer) =>
      answer.replace(
        PERSONAL_PLACEHOLDER,
        (whole, kind: string, n: string) => originals.get(`[${kind.toUpperCase()}_${n}]`) ?? whole,
      ),
  };
}
