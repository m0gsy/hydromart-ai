// AI-13c: "Saran", the next-step hints on the list and the detail page. Rules only, no LLM.
import type { ProspectStage, ScoreLabel } from '@/generated/prisma/client';
import { addDays, longDate, wibDate } from '@/lib/read/format';

export type AdviceInput = {
  stage: ProspectStage;
  /** The label shown: the manual one when there is one. */
  label: ScoreLabel | null;
  createdAt: Date;
  /** Due times of the follow-ups not yet done. */
  openFollowUps: Date[];
  /** How many follow-ups the prospect ever had, done or not. */
  followUpsEver: number;
  /** WIB day the ACTIVE prospectus was handed over, if any. */
  handedOn: string | null;
};

const DAY = 86_400_000;
const OPEN: ProspectStage[] = ['NEW', 'CONTACTED', 'QUALIFIED', 'CONSULTATION', 'PRESENTATION', 'NEGOTIATION'];

export function advise(p: AdviceInput, now: Date): string[] {
  if (!OPEN.includes(p.stage)) return [];
  const out: string[] = [];
  if ((p.label === 'HOT' || p.label === 'WARM') && p.openFollowUps.length === 0) out.push('Jadwalkan tindak lanjut');
  const overdue = p.openFollowUps.filter((d) => d.getTime() < now.getTime()).sort((a, b) => a.getTime() - b.getTime())[0];
  if (overdue) out.push(`Tindak lanjut terlambat sejak ${longDate(wibDate(overdue))}`);
  if (p.stage === 'NEW' && p.followUpsEver === 0 && now.getTime() - p.createdAt.getTime() >= 2 * DAY) out.push('Belum dihubungi');
  if (p.stage === 'PRESENTATION' && p.handedOn !== null && addDays(p.handedOn, 14) <= wibDate(now)) {
    out.push('Masa 14 hari sudah lewat, lanjutkan negosiasi');
  }
  return out;
}
