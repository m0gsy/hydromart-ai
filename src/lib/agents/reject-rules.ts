// AK-9b: what an agent's rejected work says about it. The reject rule of a post or an ad (the codes of RULE_TEXT) is counted
// over the last 30 days; the one seen most often is what the agent's own suggestion and the Kepala Tim's playbook proposal
// answer, with a fixed sentence per rule code (no LLM: a sentence the code wrote is a sentence a person can check).
import type { PrismaClient } from '@/generated/prisma/client';
import { RULE_TEXT } from '@/lib/content/labels';
import { addDays } from '@/lib/read/format';

import { decided, isOftenRejected, windows } from './angka';
import { mainRejectRule } from './angka-text';
import type { TimRow } from './tim-load';

/**
 * Per reject rule code: `fix` is the sentence added to the playbook (and the agent's suggestion), `cause` the short phrase after
 * "sebagian besar karena", `reason` the sentence the briefing gives ("Alasan terbanyak: ..."). Plain words that pass the house rules.
 * A code without `cause` or `reason` falls back to its RULE_TEXT label. `frequency` is not a code of the reject list of AI-AK7a (it
 * is the Tindak Lanjut agent's, which is not built yet): it is only worded here, no rejection can name it yet.
 */
export type RuleWords = { fix: string; cause?: string; reason?: string; /** What a proposal to switch the agent on says it adds: "dengan <limit>?". */ limit?: string };
export const RULE_WORDS: Record<string, RuleWords> = {
  claims: { fix: 'Kutip hanya klaim yang sudah disetujui dan masih berlaku pada tanggal tayang.' },
  wording: { fix: 'Periksa teks dengan daftar kata terlarang sebelum diajukan.' },
  numbers: { fix: 'Cocokkan versi prospektus otomatis sebelum draft masuk inbox.', cause: 'versi prospektus', reason: 'angka biaya tidak diambil dari prospektus versi aktif' },
  fits: { fix: 'Pastikan narasi muat dalam durasi video sebelum diajukan.' },
  promise: { fix: 'Jangan menjanjikan hasil atau imbal hasil.' },
  label: { fix: 'Nyalakan label AI bawaan platform saat mengunggah konten bersuara AI.' },
  subtitle: { fix: 'Letakkan subtitle di zona aman layar.' },
  legal: { fix: 'Cantumkan nama badan usaha dan nomor STPW.' },
  limits: { fix: 'Patuhi batas panjang teks sebelum diajukan.' },
  brief: { fix: 'Akhiri brief visual dengan aturan foto asli tanpa orang buatan AI.' },
  destination: { fix: 'Pakai hanya tujuan iklan yang bisa dipakai sekarang.' },
  frequency: { fix: 'Kirim paling banyak 1 pesan per 48 jam per lead.', limit: 'batas 1 pesan per 48 jam per lead', cause: 'pesan terlalu sering ke lead yang sama', reason: 'pesan dikirim lebih dari sekali dalam 24 jam ke lead yang sama' },
};
/** The rule added to the playbook, per reject rule code. */
export const RULE_FIX: Record<string, string> = Object.fromEntries(Object.entries(RULE_WORDS).map(([k, v]) => [k, v.fix]));

/** Rejections of one rule within the window needed before anything is suggested. */
export const MIN_REJECTIONS = 3;

export type RejectStats = { rule: string; n: number; of: number; from: string; to: string };

/**
 * The reject rule named most often on an agent's rejected or revised work over the 30 complete days before today (konten and iklan only:
 * the two agents whose results carry a recorded decision), with how many such rejections there were in all. Null when none names a rule.
 */
export async function rejectStats(db: Pick<PrismaClient, 'contentItem' | 'adVariant'>, agentId: string, now: Date | number): Promise<RejectStats | null> {
  if (agentId !== 'konten' && agentId !== 'iklan') return null;
  const w = windows(now).current;
  const where = { status: { in: ['REVISI' as const, 'REJECTED' as const] }, author: { not: 'PERSON' as const }, decidedAt: { gte: new Date(`${w.from}T00:00:00+07:00`), lt: new Date(`${addDays(w.to, 1)}T00:00:00+07:00`) } };
  const rows = agentId === 'konten' ? await db.contentItem.findMany({ where, select: { rejectRule: true } }) : await db.adVariant.findMany({ where, select: { rejectRule: true } });
  const n = new Map<string, number>();
  for (const r of rows) if (r.rejectRule && RULE_FIX[r.rejectRule]) n.set(r.rejectRule, (n.get(r.rejectRule) ?? 0) + 1);
  const [top] = [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return top ? { rule: top[0], n: top[1], of: rows.length, from: w.from, to: w.to } : null;
}

export const ruleName = (code: string): string => (RULE_WORDS[code]?.cause ?? RULE_TEXT[code] ?? code).toLowerCase();

/** For an agent flagged "Sering ditolak": its rejections over 30 days and the rule most of them name (posts and ads only; a failed read leaves the cause out). */
export async function rejectionOf(db: Pick<PrismaClient, 'contentItem' | 'adVariant'>, r: TimRow, now: Date): Promise<{ n: number; of: number; cause: string | null; reason: string | null } | undefined> {
  const a = r.approval;
  if (!a || !r.built || r.status === 'MATI' || !isOftenRejected(a.percent)) return undefined;
  const n = a.counts.rejected + a.counts.revisi;
  const w = windows(now).current;
  const where = { status: 'REVISI' as const, decidedAt: { gte: new Date(`${w.from}T00:00:00+07:00`), lt: new Date(`${addDays(w.to, 1)}T00:00:00+07:00`) } };
  const rules =
    r.id === 'konten' ? await db.contentItem.findMany({ where: { ...where, author: { not: 'PERSON' } }, select: { rejectRule: true } }).catch(() => null)
    : r.id === 'iklan' ? await db.adVariant.findMany({ where: { ...where, author: { not: 'PERSON' } }, select: { rejectRule: true } }).catch(() => null)
    : null;
  const top = rules ? mainRejectRule(rules.map((x) => x.rejectRule), n) : null;
  return { n, of: decided(a.counts), cause: top ? (RULE_WORDS[top]?.cause ?? RULE_TEXT[top] ?? null) : null, reason: top ? (RULE_WORDS[top]?.reason ?? (RULE_TEXT[top] ? RULE_TEXT[top].toLowerCase() : null)) : null };
}
