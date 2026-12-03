import type { SuggestionKind } from '@/generated/prisma/client';
// AI-AK8a: the rules that make a suggestion on a calon mitra (Desain Akrab pages 14 and 15). Pure and deterministic: no
// LLM, no clock of their own. The daily job (suggestion-service.ts) feeds them facts and writes what they answer.
import { COOLING_OFF_DAYS } from './stages';
import { addDays, dayMonth } from '@/lib/read/format';

export const KIND_TITLE = 'Saran AI, bukan keputusan';
/** What the system writes in the note when it withdraws a suggestion itself. */
export const WITHDRAWN_NOTE = 'Kondisi sudah tidak berlaku';
export const MAX_DISMISS_NOTE = 280;

export type PicLoad = { id: string; /** Open prospects this account is PIC of. */ load: number };

/** The account with the fewest open prospects; ties go to the smaller id (alphabetical). Null with nobody to pick. */
export function leastLoaded<T extends PicLoad>(people: readonly T[]): T | null {
  return [...people].sort((a, b) => a.load - b.load || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] ?? null;
}

/** Where a PIC's name goes in a stored text: the job cannot list names (hydromart gives them to a signed-in person only), the card fills it in. */
export const PIC_SLOT = '{PIC}';
/** What the card says when the viewer's own PIC list does not hold the account. */
export const PIC_UNKNOWN = 'PIC yang disarankan';
/** A suggestion in plain words for rows that never show a name (history, follow-up note). */
export const PLAIN: Record<SuggestionKind, string> = { ASSIGN_PIC: 'Tugaskan PIC', SEND_AGREEMENT: 'Kirim draf perjanjian', INVITE_MEETING: 'Undang konsultasi tatap muka' };

/** The stored words with the name of the suggested PIC put in; `name` null reads PIC_UNKNOWN. Never a raw id. */
export const fillPic = (w: Words, name: string | null): Words => ({ text: w.text.replaceAll(PIC_SLOT, name ?? PIC_UNKNOWN), basis: w.basis.replaceAll(PIC_SLOT, name ?? PIC_UNKNOWN) });

export type Words = { text: string; basis: string };

/** Rule 1: a lead nobody is in charge of, past its first-contact SLA. `waitedMinutes` is working time. */
export function assignPicWords(waitedMinutes: number, load: number): Words {
  return {
    text: `Tugaskan ke ${PIC_SLOT} (beban paling kecil)`,
    basis: `Lewat SLA kontak pertama ${Math.floor(waitedMinutes / 60)} jam; beban ${PIC_SLOT}: ${load} lead`,
  };
}

/**
 * Rule 2: the 14 days after the prospectus are over and the field survey is verified. `handedOn` is the WIB day of the
 * ACTIVE handover, `verifiedOn` the WIB day of the verification, `today` the WIB day now. Null while either is missing.
 */
export function sendAgreementWords(handedOn: string | null, verifiedOn: string | null, today: string): Words | null {
  if (!handedOn || !verifiedOn) return null;
  const over = addDays(handedOn, COOLING_OFF_DAYS);
  if (over > today) return null;
  return { text: 'Kirim draf perjanjian', basis: `Masa 14 hari selesai ${dayMonth(over)}; survei lokasi terverifikasi ${dayMonth(verifiedOn)}` };
}

/** Rule 3 (AI-AK8b): the lead sits in the kecamatan ranked first on "Kecamatan mana yang paling berpeluang?". */
export const inviteMeetingWords = (kecamatan: string): Words => ({ text: PLAIN.INVITE_MEETING, basis: `Kecamatan peringkat 1: ${kecamatan}` });
