import { hidePersonalData, PERSONAL_PLACEHOLDER } from './privacy';

/**
 * AI-8, "angka lewat penanda" (Plan Eksekusi, decision 8): a number in an AI answer always comes
 * from the data the app read, never from the model. The caller hands the numbers over as named
 * slots; the model is shown each slot's placeholder, its label and its value (so it can say
 * which is higher), and must write the placeholder, never a number. `renderNumbers` refuses an
 * answer holding any digit outside a placeholder, then fills every placeholder from the slots.
 *
 * A digit the model writes counts, whatever it is: a year, a percentage it worked out, a value it
 * copied. What the answer needs (a difference, a share) the caller computes and passes as a slot
 * of its own. Numbers spelled out in words are not caught.
 */
export type NumberKind = 'rupiah' | 'jumlah' | 'persen';

export interface NumberSlot {
  value: number;
  kind: NumberKind;
  /** What the number is, in the words the answer may use: "omzet bulan ini". */
  label: string;
}

export type NumberSlots = Readonly<Record<string, NumberSlot>>;

/** Like a metric dictionary key (HD-6): `omzet_bulan_ini`, `orders.completed`. */
const KEY = /^[a-z][a-z0-9_.]{0,63}$/;
/** A placeholder as the model may write it, give or take spaces and case. */
const PLACEHOLDER = /\{\{\s*([A-Za-z][A-Za-z0-9_.]{0,63})\s*\}\}/g;
const KINDS: readonly NumberKind[] = ['rupiah', 'jumlah', 'persen'];

const whole = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });
const tenths = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });
const hundredths = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });

/** As Indonesian text: Rp45.200.000, 1.234,5, 87,5%. */
export function formatNumber(slot: NumberSlot): string {
  switch (slot.kind) {
    case 'rupiah':
      return `${slot.value < 0 ? '-' : ''}Rp${whole.format(Math.abs(slot.value))}`;
    case 'persen':
      return `${tenths.format(slot.value)}%`;
    case 'jumlah':
      return hundredths.format(slot.value);
  }
}

/** Throws on a slot the model could not be shown: a bad key, a value that is not a number. */
export function checkSlots(slots: NumberSlots): void {
  for (const [key, slot] of Object.entries(slots)) {
    if (!KEY.test(key)) throw new Error(`not a number placeholder: ${JSON.stringify(key)}`);
    if (!Number.isFinite(slot.value)) throw new Error(`${key}: not a number`);
    if (!KINDS.includes(slot.kind)) throw new Error(`${key}: not a kind of number: ${JSON.stringify(slot.kind)}`);
    if (!slot.label.trim() || slot.label.length > 200 || /[\r\n]/.test(slot.label)) {
      throw new Error(`${key}: a label is one line of 1 to 200 characters`);
    }
    // Labels are written by the app, and go out without the filter (so that keys keep their
    // digits): one the filter would change holds something personal, or something odd.
    // The refusal shows the label as the filter left it (placeholders in, nothing personal out),
    // so whoever wrote it sees which part matched; an NFKC change (a non-breaking space, an en
    // dash, a superscript) shows up there too: write labels in plain text.
    const hidden = hidePersonalData([slot.label]).texts[0];
    if (hidden !== slot.label) {
      throw new Error(
        `${key}: a label may hold no personal data (a phone, an email, a number, a code); ` +
          `the filter reads it as ${JSON.stringify(hidden)}`,
      );
    }
  }
}

/** The part of the system prompt that lists the slots and sets the rule. */
export function numbersPrompt(slots: NumberSlots): string {
  checkSlots(slots);
  const lines = Object.entries(slots).map(([key, slot]) => `{{${key}}}: ${slot.label}, ${formatNumber(slot)}`);
  if (lines.length === 0) return 'Tidak ada angka untuk jawaban ini: jangan menulis angka apa pun.';
  return [
    'Angka untuk jawaban ini. Tulis penandanya, bukan angkanya; aplikasi yang mengisi angkanya:',
    ...lines,
    'Jangan menulis angka lain di luar penanda itu, termasuk tahun, persen atau hasil hitungan sendiri.',
  ].join('\n');
}

export type Rendered = { ok: true; text: string } | { ok: false; problem: 'stray_number' | 'unknown_placeholder' };

/**
 * The answer with every placeholder filled from the slots, or why it cannot be shown: a digit
 * the model wrote itself (outside a number or personal-data placeholder), or a placeholder no
 * slot fills.
 */
export function renderNumbers(text: string, slots: NumberSlots, own: ReadonlySet<string> = new Set()): Rendered {
  // Only a personal-data placeholder this call put in is one (`own`, from hidePersonalData); a
  // look-alike the model wrote itself stays in the text with its digits, and is refused as a
  // number of its own, so the restore step never fills one it invented.
  const bare = text
    .replace(PERSONAL_PLACEHOLDER, (written, kind: string, n: string) =>
      own.has(`[${kind.toUpperCase()}_${n}]`) ? '' : written,
    )
    .replace(PLACEHOLDER, '');
  // Any number character, in any script and any shape (superscripts, circled digits, roman
  // numeral signs, fractions), as written and as NFKC reads it. Numbers in words are not caught.
  if (/\p{N}/u.test(bare) || /\p{N}/u.test(bare.normalize('NFKC'))) return { ok: false, problem: 'stray_number' };
  let unknown = false;
  const rendered = text.replace(PLACEHOLDER, (written, name: string) => {
    const key = name.toLowerCase();
    const slot = Object.hasOwn(slots, key) ? slots[key] : undefined;
    if (!slot) unknown = true;
    return slot ? formatNumber(slot) : written;
  });
  return unknown ? { ok: false, problem: 'unknown_placeholder' } : { ok: true, text: rendered };
}
