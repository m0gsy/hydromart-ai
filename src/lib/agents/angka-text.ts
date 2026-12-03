// AK-9a: the words of the approval figures, pure, so the live blocks and the kit's samples say the same thing.
import { dayMonth } from '@/lib/read/format';

import { decided, isOftenRejected, movement, TARGET, windows, type AgentApproval, type Trend } from './angka';

export type Cell = { value: string | null; lines: string[]; often: boolean };

/** What the list shows under "Disetujui, 30 hari" for one agent. `approval` null means the decisions could not be read. */
export function approvalCell(a: AgentApproval | null, agent: { built: boolean; off: boolean }): Cell {
  if (!agent.built) return { value: null, lines: ['Tidak berlaku, belum dibangun'], often: false };
  if (agent.off) return { value: null, lines: ['Tidak berlaku, agen mati'], often: false };
  if (!a) return { value: null, lines: ['Belum bisa dibaca, bukan nol'], often: false };
  const n = decided(a.counts);
  if (a.percent === null) return { value: null, lines: ['Data belum cukup', n === 0 ? 'belum ada hasil ditinjau' : `${n} hasil ditinjau`], often: false };
  return { value: `${a.percent}%`, lines: [`${a.counts.approved} dari ${n} hasil`], often: isOftenRejected(a.percent) };
}

/** "19 Okt s.d. 17 Nov": the days the 30-day figure counts. */
export function windowText(now: Date | number): string {
  const w = windows(now).current;
  return `${dayMonth(w.from)} s.d. ${dayMonth(w.to)}`;
}

/** The agent page's card: the figure, the target, the 30 days before and the team's average. */
export function approvalNote(a: AgentApproval, team: AgentApproval | null): string {
  return [`Target ${TARGET}%.`, a.before !== null ? `30 hari sebelumnya ${a.before}%.` : '', team?.percent != null ? `Rata-rata tim ${team.percent}%.` : ''].filter(Boolean).join(' ');
}

/** The KPI of the list: "87%", "197 dari 227 hasil", "Naik 5 poin dari 30 hari sebelumnya". */
export function approvalKpi(team: AgentApproval | null): { value: string; lines: string[] } {
  if (!team) return { value: 'Belum terbaca', lines: ['Bukan nol. Muat ulang sebentar lagi.'] };
  const n = decided(team.counts);
  if (team.percent === null) return { value: 'Data belum cukup', lines: [n === 0 ? 'Belum ada hasil ditinjau' : `${n} hasil ditinjau`] };
  return { value: `${team.percent}%`, lines: [`${team.counts.approved} dari ${n} hasil`, movement(team.percent, team.before)].filter((x): x is string => x !== null) };
}

const VERDICT = { naik: 'Membaik', turun: 'Menurun', datar: 'Datar' } as const;
export const verdictText = (v: NonNullable<Trend['verdict']>): string => VERDICT[v];

/** "Baru 3 minggu ditinjau: 56%, 67%, 71%. Tren dihitung setelah 6 minggu." */
export function trendSentence(t: Trend): string {
  const list = t.weeks.map((w) => `${w.percent}%`).join(', ');
  if (t.enough) return `Dari ${t.weeks[0]?.percent}% ke ${t.weeks[t.weeks.length - 1]?.percent}% dalam ${t.weeks.length} minggu: ${list}.`;
  return t.weeks.length === 0 ? 'Belum ada minggu dengan hasil yang diputuskan. Tren dihitung setelah 6 minggu.' : `Baru ${t.weeks.length} minggu ditinjau: ${list}. Tren dihitung setelah 6 minggu.`;
}

/** The one rule behind more than half of the rejections (a rule is only named on a revision request); null when none is. */
export function mainRejectRule(rules: readonly (string | null)[], total: number): string | null {
  const n = new Map<string, number>();
  for (const r of rules) if (r) n.set(r, (n.get(r) ?? 0) + 1);
  const [top] = [...n].sort((a, b) => b[1] - a[1]);
  return top && top[1] * 2 > total ? top[0] : null;
}
