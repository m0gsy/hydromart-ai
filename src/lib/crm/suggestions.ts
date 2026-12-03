// AI-AK8a: the rules that make a suggestion on a calon mitra (Desain Akrab pages 14 and 15). Pure and deterministic: no
// LLM, no clock of their own. The daily job (suggestion-service.ts) feeds them facts and writes what they answer.
import { COOLING_OFF_DAYS } from './stages';
import { addDays, dayMonth } from '@/lib/read/format';

export const KIND_TITLE = 'Saran AI, bukan keputusan';
/** What the system writes in the note when it withdraws a suggestion itself. */
export const WITHDRAWN_NOTE = 'Kondisi sudah tidak berlaku';
export const MAX_DISMISS_NOTE = 280;

export type PicLoad = { id: string; name: string; /** Open prospects this account is PIC of. */ load: number };

/** The account with the fewest open prospects; ties go to the smaller id (alphabetical). Null with nobody to pick. */
export function leastLoaded(people: readonly PicLoad[]): PicLoad | null {
  return [...people].sort((a, b) => a.load - b.load || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))[0] ?? null;
}

export type Words = { text: string; basis: string };

/** Rule 1: a lead nobody is in charge of, past its first-contact SLA. `waitedMinutes` is working time. */
export function assignPicWords(waitedMinutes: number, pic: PicLoad): Words {
  return {
    text: `Tugaskan ke ${pic.name} (beban paling kecil)`,
    basis: `Lewat SLA kontak pertama ${Math.floor(waitedMinutes / 60)} jam; beban ${pic.name}: ${pic.load} lead`,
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
