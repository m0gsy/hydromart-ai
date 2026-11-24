/**
 * AI-8: no personal data the code can recognise reaches an LLM vendor. Every outgoing text goes
 * through `hidePersonalData`, which leaves a typed placeholder ([TELEPON_1], [EMAIL_1], [NIK_1],
 * [KODE_1], [ANGKA_1]) where it found one; the answer gets the originals back from a mapping that
 * lives in this call's memory only: never in a log, the database or the vendor's hands.
 *
 * - TELEPON: Indonesian numbers as people write them: 0812-3456-7890, +62 812 3456 7890,
 *   +62 (0)812..., (0812) 3456 7890, 6281234567890 (wa.me), 0062..., (021) 1234 5678,
 *   812-3456-7890, with a space, hyphen, dot, slash, underscore or comma between the groups.
 * - EMAIL: plain, with a plus tag, quoted local part, IP literal domain, any case, angle brackets.
 * - NIK: any 16 digits, as a NIK, a KK number or a card number is written, in groups of any size
 *   with a space, dot, dash or slash between; a 15-digit NPWP in its dotted form; a card number
 *   of 13 to 19 digits in groups of four or more.
 * - KODE: what looks like a credential: a JWT, or 32 or more letters and digits in one run (an API
 *   key, a token, a hash, an id).
 * - KODE also: the digits after a word for a secret (pin, otp, kode, sandi, password, passcode,
 *   cvv, cvc, token), and ANGKA the digits after a word for an account (rek, rekening, no rek,
 *   norek, va, virtual account, akun), within 20 characters of it: "PIN: 4821", "rek BCA 123 456 7890".
 * - ANGKA: any other run of seven or more digits, which the answer trail refuses for the same
 *   reason (README, "Data"): a phone number written without its prefix, an account number; and
 *   nine or more digits in groups joined by a single space, dot or hyphen ("1234-5678-9012"),
 *   unless it reads as an amount or a date.
 * - A literal "[TELEPON_1]" in the text is turned into "(TELEPON_1)" first, so that it can never
 *   be taken for a placeholder of this call.
 *
 * The text is folded first (NFKC, invisible format characters removed, every dash and the minus
 * sign a hyphen, the middle dot a dot, every Unicode decimal digit an ASCII one), so full-width
 * digits, Arabic-Indic digits, non-breaking spaces and the marks a phone's copy and paste leaves
 * around a number change nothing; the vendor gets the folded text.
 *
 * Every pattern here runs in time linear in the text (privacy.test.ts holds each to 64 KiB of
 * hostile input): a pattern that rescans a run from each of its characters is anchored to where a
 * run starts, and numbers are read by a scan over their digit groups, not by one backtracking
 * pattern.
 *
 * It cannot recognise a name, an address or a story about someone. A request that may hold those
 * says so (`personalData`), and only a vendor on the owner's allowlist takes it. Nor does it
 * catch a phone number of another country, one spelled out in words ("nol delapan satu dua"),
 * an email written "budi [at] contoh [dot] com", a PIN or account number with no word near it and
 * under nine digits, or a number that reads as an amount (812.345.678) or as a date and a time
 * (08 12 34 56 78 90). It guards against what people paste by accident, not against someone set
 * on getting a number past it.
 */
export type PersonalKind = 'TELEPON' | 'EMAIL' | 'NIK' | 'KODE' | 'ANGKA';

/** A placeholder as the model may write it back, give or take spaces and case. */
export const PERSONAL_PLACEHOLDER = /\[\s*(TELEPON|EMAIL|NIK|KODE|ANGKA)_(\d{1,4})\s*\]/gi;

/** Told to the model whenever something was hidden: only the placeholders this call holds. */
export function placeholderNote(placeholders: ReadonlySet<string>): string {
  return (
    `Penanda ${[...placeholders].join(', ')} menggantikan data pribadi yang disembunyikan. ` +
    'Bila perlu menyebutnya, tulis penanda itu persis sama.'
  );
}

/** A placeholder already in the text, which would pass for one of this call's. */
const LITERAL_PLACEHOLDER = /\[(\s*(?:TELEPON|EMAIL|NIK|KODE|ANGKA)_\d{1,4}\s*)\]/gi;
/**
 * The digits after a word for a secret or an account, within 20 characters. Anchored at the word,
 * which must not sit inside a longer one, and bounded, so each word is read once.
 */
const KEYWORD =
  /(?<![\p{L}\p{N}])(?<word>pin|otp|kode|sandi|password|passcode|cvv|cvc|token|rekening|rek|no\.? ?rek|norek|va|virtual account|akun)(?![\p{L}\p{N}])(?! pos(?![\p{L}\p{N}]))[^\d]{0,20}(?<digits>\d+(?:[ .-]\d+)*)/giu;
const SECRET_WORDS = new Set(['pin', 'otp', 'kode', 'sandi', 'password', 'passcode', 'cvv', 'cvc', 'token']);

// Starts only where a run of address characters starts, so a long run without an @ is read once,
// not once from every one of its characters. A quoted local part is at most 64 characters.
const EMAIL =
  /(?:"[^"\r\n@]{1,64}"|(?<![\p{L}\p{N}._%+'-])[\p{L}\p{N}._%+'-]+)@(?:\[[0-9A-Fa-f:.]{3,45}\]|[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*\.\p{L}[\p{L}\p{N}-]+)/gu;
// Both start only at the start of a run, for the same reason.
const JWT = /(?<![\w-])eyJ[\w-]{4,}\.[\w-]{4,}\.[\w-]*/g;
const TOKEN = /(?<![\w+/=-])[\w+/=-]{32,}/g;
const DIGITS = /(?<!\d)\d{7,}(?!\d)/g;
/**
 * A stretch that may be a number written in groups: digits with spaces, dots, hyphens, slashes,
 * underscores, commas and brackets between them, from an optional + or ( to a digit or ).
 * Each of its characters is read once: it ends where the class ends.
 */
const CHUNK = /(?:[+(] ?){0,2}\d(?:[\d ()._/,-]*\d)?[)]*/g;
/** What may sit between two groups of one number, brackets aside. */
const JOIN = /^(?: {1,2}| ?[-./_] ?|,)$/;
const NPWP = /^\d{2}[ .-]\d{3}[ .-]\d{3}[ .-]\d[ .-]\d{3}[ .-]\d{3}$/;
/** An amount: 625.000.000, dots between threes, no leading zero. */
const AMOUNT = /^[1-9]\d{0,2}(?:\.\d{3})+$/;
/** A date: 08-11-2026 or 08 11 26, whatever follows it. A third group that is no year (08-12-3456-7890) is a phone number. */
const DATE = /^(?:0?[1-9]|[12]\d|3[01])[ .-](?:0?[1-9]|1[0-2])[ .-](?:(?:19|20)\d{2}|\d{2})(?!\d)/;
/** A national number: mobile is 8 and 8 to 11 more digits; fixed is an area code 2 to 9, 7 to 11 digits in all. */
const NATIONAL = /^(?:8\d{8,11}|[2-79]\d{6,10})$/;

/** The group of digits a sequence of them is read in. */
interface Group {
  digits: string;
  /** Where it starts and ends in the chunk. */
  start: number;
  end: number;
  /** What stood between it and the group before. */
  sep: string;
}

const isDecimalDigit = (code: number): boolean => /^\p{Nd}$/u.test(String.fromCodePoint(code));

/** Decimal digits sit in runs of ten, 0 to 9, each run following the one before. */
function asciiDigit(code: number): string {
  let start = code;
  while (start > 0 && isDecimalDigit(start - 1)) start -= 1;
  return String((code - start) % 10);
}

function foldCharacter(char: string): string {
  const code = char.codePointAt(0) ?? 0;
  if (/^\p{Cf}$/u.test(char)) return '';
  if (/^\p{Pd}$/u.test(char) || code === 0x2212) return '-';
  if (code === 0xb7) return '.';
  if (/^\p{Nd}$/u.test(char)) return asciiDigit(code);
  return char;
}

function fold(text: string): string {
  // Only the characters that change: the minus sign and the middle dot are written out.
  return (
    text
      .normalize('NFKC')
      .replace(/(?![\x00-\x7f])[\p{Cf}\p{Pd}\p{Nd}−·]/gu, foldCharacter)
      // A number broken over a tab or a line ("0812\t3456\t7890") is one number with a space in it.
      .replace(/(?<=\d)[\t\r\n\v\f]+(?=\d)/g, ' ')
  );
}

/** The groups of digits in a chunk; digits split only by brackets ("(0)812") are one group. */
function groupsOf(chunk: string): Group[] {
  const groups: Group[] = [];
  let previousEnd = 0;
  for (const m of chunk.matchAll(/\d+/g)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    const last = groups.at(-1);
    const sep = chunk.slice(previousEnd, start);
    if (last && /^[()]+$/.test(sep)) {
      last.digits += m[0];
      last.end = end;
    } else {
      groups.push({ digits: m[0], start, end, sep: last ? sep : '' });
    }
    previousEnd = end;
  }
  return groups;
}

/** Whether the groups may belong to one number: only a plain separator between them. */
const joined = (group: Group): boolean => JOIN.test(group.sep.replace(/[()]/g, ''));

/** The national number (no 0, no 62) of the written digits, or null when they do not start like one. */
function nationalOf(digits: string, plus: boolean, bare: boolean): string | null {
  let national: string;
  if (plus) {
    if (!digits.startsWith('62')) return null;
    national = digits.slice(2);
  } else if (digits.startsWith('0062')) national = digits.slice(4);
  else if (digits.startsWith('62')) national = digits.slice(2);
  else if (digits.startsWith('0')) national = digits.slice(1);
  else if (bare && digits.startsWith('8')) national = digits;
  else return null;
  return national.startsWith('0') ? national.slice(1) : national; // +62 (0)812...
}

interface Found {
  /** The index of its last group. */
  end: number;
  kind: 'TELEPON' | 'NIK' | 'ANGKA' | 'SKIP';
  /** What makes two writings of it the same number. */
  key: string;
  /** A card number of 13 to 19 digits, which a phone number of that extent outranks. */
  card?: boolean;
}

/** The longest start of the groups from `from`, cut where a group ends, that is a phone number. */
function phoneAt(chunk: string, groups: Group[], from: number, lead: string): Found | null {
  const first = groups[from];
  if (!first || first.digits.length > 16) return null;
  const plus = from === 0 && lead.includes('+');
  // 8xx written in groups, with no 0 or 62 before it: 812 3456 7890.
  const next = groups[from + 1];
  const bare = first.digits.length >= 3 && first.digits.length <= 4 && next !== undefined && /^[ .-]$/.test(next.sep);
  let digits = '';
  let single = false;
  let best: Found | null = null;
  for (let j = from; j < groups.length && j - from < 20; j += 1) {
    const group = groups[j]!;
    if (j > from && !joined(group)) break;
    digits += group.digits;
    if (digits.length > 16) break;
    single = single || group.digits.length === 1;
    if (digits.length < 4) continue;
    const head = nationalOf(digits, plus, bare);
    // Early out: a national number starts 2 to 9, and with one-digit groups it can only be a
    // mobile, which starts 8 ("0 5 10 15 20" is a list).
    if (head === null) return best;
    if (head === '') continue; // 0062 so far
    if (!/^[2-9]/.test(head) || (single && !head.startsWith('8'))) return best;
    if (digits.length < 8 || !NATIONAL.test(head)) continue;
    const raw = chunk.slice(first.start, group.end);
    if (AMOUNT.test(raw)) continue;
    if (DATE.test(raw)) continue;
    best = { end: j, kind: 'TELEPON', key: head };
  }
  return best;
}

/** 16 digits in any groups, a dotted NPWP, or a card number of 13 to 19 digits in groups of four or more. */
function longAt(chunk: string, groups: Group[], from: number): Found | null {
  let total = 0;
  let big = true;
  let digits = '';
  let card: Found | null = null;
  for (let j = from; j < groups.length && j - from < 19; j += 1) {
    const group = groups[j]!;
    if (j > from && !joined(group)) break;
    total += group.digits.length;
    if (total > 19) break;
    digits += group.digits;
    big = big && group.digits.length >= 4;
    if (total === 15 && NPWP.test(chunk.slice(groups[from]!.start, group.end))) return { end: j, kind: 'NIK', key: digits };
    if (total === 16) return { end: j, kind: 'NIK', key: digits };
    // Contiguous digits are not read here: ANGKA takes them, and a 13-digit 62812... is a phone.
    if (j > from && total >= 13 && big) card = { end: j, kind: 'NIK', key: digits, card: true };
  }
  return card;
}

/** A date as ISO writes it: 2026-11-24, whatever follows it. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}/;

/**
 * Nine or more digits in groups joined by a single space, dot or hyphen, at least one group of
 * three: "1234-5678-9012", "123 456 7890". Not an amount (1.250.000.000), a date (24-11-2026 08.30)
 * or an ISO date: the chain stops where one of those is complete.
 */
function chainAt(chunk: string, groups: Group[], from: number): Found | null {
  let total = 0;
  let wide = false;
  let digits = '';
  let best: Found | null = null;
  for (let j = from; j < groups.length && j - from < 19; j += 1) {
    const group = groups[j]!;
    if (j > from && !/^[ .-]$/.test(group.sep)) break;
    total += group.digits.length;
    if (total > 24) break;
    digits += group.digits;
    wide = wide || group.digits.length >= 3;
    const raw = chunk.slice(groups[from]!.start, group.end);
    // An amount or a date is read as one whole, not from the middle of it.
    if (AMOUNT.test(raw) || DATE.test(raw) || ISO_DATE.test(raw)) return best ?? { end: j, kind: 'SKIP', key: '' };
    if (total >= 9 && wide) best = { end: j, kind: 'ANGKA', key: digits };
  }
  return best;
}

/** The found number, unless a phone number starts inside it: then the scan goes on to that group. */
function withoutPhoneInside(chunk: string, groups: Group[], from: number, found: Found | null): Found | null {
  if (found === null || found.kind === 'SKIP') return found;
  for (let k = from + 1; k <= found.end; k += 1) if (phoneAt(chunk, groups, k, '') !== null) return null;
  return found;
}

function recognise(chunk: string, groups: Group[], from: number, lead: string): Found | null {
  const group = groups[from]!;
  // The third group of an amount: 1.625.000.000.
  if ((group.sep === '.' || group.sep === ',') && group.digits.length === 3) return null;
  const phone = phoneAt(chunk, groups, from, lead);
  const long = longAt(chunk, groups, from);
  if (long === null) return phone ?? withoutPhoneInside(chunk, groups, from, chainAt(chunk, groups, from));
  if (long.card && phone && phone.end >= long.end) return phone;
  // A phone number inside the sixteen digits wins over them: two phones in a row hold sixteen
  // digits too, and so do a date and a phone. Read from the first group, a phone is the first
  // one to end, otherwise the scan goes on to the group where one starts.
  if (phone && phone.end < long.end && phoneAt(chunk, groups, phone.end + 1, '') !== null) return phone;
  return phone === null ? withoutPhoneInside(chunk, groups, from, long) : long;
}

type Hide = (kind: PersonalKind, original: string, key?: string) => string;

/** Hides the phone numbers, NIKs and cards among the digits of one chunk. */
function hideInChunk(chunk: string, hide: Hide): string {
  const groups = groupsOf(chunk);
  const lead = chunk.slice(0, groups[0]?.start ?? 0);
  let out = '';
  let from = 0;
  let i = 0;
  while (i < groups.length) {
    const found = recognise(chunk, groups, i, lead);
    if (found === null) {
      i += 1;
      continue;
    }
    // A number that opens the chunk with a + takes it along.
    if (found.kind === 'SKIP') {
      i = found.end + 1;
      continue;
    }
    const start = i === 0 && lead.includes('+') ? 0 : groups[i]!.start;
    const end = groups[found.end]!.end;
    out += chunk.slice(from, start) + hide(found.kind, chunk.slice(start, end), found.key);
    from = end;
    i = found.end + 1;
  }
  return out + chunk.slice(from);
}

function hideNumbers(text: string, hide: Hide): string {
  return text.replace(CHUNK, (chunk) => hideInChunk(chunk, hide));
}

export interface Hidden {
  /** The texts as they may go out, in the order given. */
  texts: string[];
  /** How many distinct values were hidden. */
  count: number;
  /** The placeholders put in, as `[TELEPON_1]`: the only ones this call's answer may use. */
  placeholders: ReadonlySet<string>;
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
  const hide: Hide = (kind, original, key = original) => {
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
    // A placeholder written in the text itself is made a lookalike, so that restore() never fills it.
    let out = fold(text).replace(LITERAL_PLACEHOLDER, '($1)');
    out = out.replace(EMAIL, (m) => hide('EMAIL', m, m.toLowerCase()));
    out = out.replace(JWT, (m) => hide('KODE', m));
    out = out.replace(TOKEN, (m) => (/\d/.test(m) && /[A-Za-z]/.test(m) ? hide('KODE', m) : m));
    out = out.replace(KEYWORD, (m, ...rest) => {
      const { word, digits } = rest.at(-1) as { word: string; digits: string };
      // A PIN of four digits is the shortest there is: fewer is a quantity ("kode 2").
      if (digits.replace(/\D/g, '').length < 4) return m;
      const kind = SECRET_WORDS.has(word.toLowerCase()) ? 'KODE' : 'ANGKA';
      return m.slice(0, m.length - digits.length) + hide(kind, digits);
    });
    out = hideNumbers(out, hide);
    return out.replace(DIGITS, (m) => hide('ANGKA', m));
  });
  return {
    texts: hidden,
    count: originals.size,
    placeholders: new Set(originals.keys()),
    restore: (answer) =>
      answer.replace(
        PERSONAL_PLACEHOLDER,
        (whole, kind: string, n: string) => originals.get(`[${kind.toUpperCase()}_${n}]`) ?? whole,
      ),
  };
}
