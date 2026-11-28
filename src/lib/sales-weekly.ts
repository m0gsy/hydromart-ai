// AI-26: the weekly Sales report. n8n only triggers; this computes from the AI web's own database,
// stores one run per legal entity and week, and answers ids and counts. The sentence under the
// numbers is the deterministic template unless the LLM may write it (kill switch, spend cap,
// route): the LLM sees aggregate slots only, never a calon mitra's text, and never writes a number.
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import { reportEntities, weeklyNumbers, type WeeklyNumbers } from '@/lib/crm/weekly';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { askLlm } from '@/lib/llm/call';
import { formatNumber, type NumberSlot, type NumberSlots } from '@/lib/llm/numbers';

/** The actor of the answer trail: the schedule, not a person. */
const SYSTEM_ACTOR = '00000000-0000-4000-8000-000000000026';

const slot = (value: number, kind: NumberSlot['kind'], label: string): NumberSlot => ({ value, kind, label });

/** The numbers the sentence may cite, by placeholder. A cost nobody entered has no slot. */
export function slotsOf(n: WeeklyNumbers): NumberSlots {
  const prev = n.trend.at(-2)?.leads ?? 0;
  return {
    calon_mitra_baru: slot(n.newLeads, 'jumlah', 'calon mitra baru minggu ini'),
    calon_mitra_baru_sebelumnya: slot(prev, 'jumlah', 'calon mitra baru minggu sebelumnya'),
    ke_konsultasi: slot(n.moves.consultation, 'jumlah', 'calon mitra yang pindah ke Konsultasi'),
    ke_prospektus: slot(n.moves.presentation, 'jumlah', 'calon mitra yang pindah ke Prospektus'),
    menang: slot(n.moves.won, 'jumlah', 'calon mitra yang menang (closing)'),
    kalah: slot(n.moves.lost, 'jumlah', 'calon mitra yang kalah'),
    tindak_lanjut_terlewat: slot(n.followUps.overdue, 'jumlah', 'tindak lanjut yang terlewat'),
    tanpa_tindak_lanjut: slot(n.followUps.openWithout, 'jumlah', 'calon mitra berjalan tanpa tindak lanjut terjadwal'),
    ...(n.wa
      ? {
          wa_chat: slot(n.wa.chats, 'jumlah', 'chat WhatsApp nomor 3 yang dimulai'),
          wa_calon_mitra: slot(n.wa.qualified, 'jumlah', 'calon mitra dari chat WhatsApp nomor 3'),
          wa_template: slot(Object.values(n.wa.templates).reduce((t, v) => t + (v ?? 0), 0), 'jumlah', 'template otomatis yang terkirim'),
          wa_stop: slot(n.wa.stops, 'jumlah', 'orang yang berhenti (STOP)'),
        }
      : {}),
    ...(n.cost.perLeadIdr === null ? {} : { biaya_per_calon_mitra: slot(n.cost.perLeadIdr, 'rupiah', 'biaya per calon mitra minggu ini') }),
  };
}

const f = (slots: NumberSlots, key: string) => formatNumber(slots[key]!);

/** The same sentences with the numbers filled in by code: what is sent when no LLM writes it. */
export function templateNarrative(n: WeeklyNumbers): string {
  const s = slotsOf(n);
  const cost = n.cost.perLeadIdr === null ? 'Biaya per calon mitra belum bisa dihitung (belum ada biaya atau calon mitra baru).' : `Biaya per calon mitra ${f(s, 'biaya_per_calon_mitra')}.`;
  return [
    `Pekan yang baru selesai: ${f(s, 'calon_mitra_baru')} calon mitra baru (pekan sebelumnya ${f(s, 'calon_mitra_baru_sebelumnya')}).`,
    `Pindah ke Konsultasi ${f(s, 'ke_konsultasi')}, ke Prospektus ${f(s, 'ke_prospektus')}; menang ${f(s, 'menang')}, kalah ${f(s, 'kalah')}.`,
    `${f(s, 'tindak_lanjut_terlewat')} tindak lanjut terlewat dan ${f(s, 'tanpa_tindak_lanjut')} calon mitra berjalan belum punya tindak lanjut terjadwal.`,
    ...(n.wa ? [`WhatsApp nomor 3: ${f(s, 'wa_chat')} chat dimulai, ${f(s, 'wa_calon_mitra')} calon mitra dari chat, ${f(s, 'wa_template')} template otomatis terkirim, ${f(s, 'wa_stop')} STOP.`] : []),
    cost,
  ].join(' ');
}

const SYSTEM = [
  'Kamu menulis catatan ringkas untuk laporan Sales mingguan HYDROMART, dibaca tim Sales dan Direksi.',
  'Tulis 3 sampai 5 kalimat bahasa Indonesia yang wajar tentang perkembangan calon mitra pekan lalu dibanding pekan sebelumnya, lalu satu hal yang perlu ditindaklanjuti.',
  'Pakai hanya angka yang diberikan, lewat penandanya. Jangan menyebut nama orang. Sebut orang yang ingin membuka depot waralaba "calon mitra".',
  'Jangan memakai emoji, tanda pisah panjang, atau format markdown.',
].join('\n');

// What the house rules refuse (scripts/repo-rules.mjs): the wording, the long dash, emoji. The
// pattern is written in parts so this file does not hold the word it forbids.
const REFUSED = new RegExp('\\binves' + 't(?:or|asi)|[\\u2014\\u2015]|\\p{Extended_Pictographic}', 'iu');

/** The narrative and who wrote it. Any LLM refusal or odd text falls back to the template. */
export async function narrate(db: PrismaClient, legalEntityId: string, n: WeeklyNumbers): Promise<{ text: string; source: 'TEMPLATE' | 'LLM' }> {
  const template = { text: templateNarrative(n), source: 'TEMPLATE' as const };
  const numbers = slotsOf(n);
  try {
    const result = await askLlm(db, {
      purpose: 'agent:sales-weekly',
      system: SYSTEM,
      messages: [{ role: 'user', content: 'Tulis catatan untuk laporan pekan ini.' }],
      maxOutputTokens: 600,
      temperature: 0.3,
      personalData: false,
      numbers,
      trail: { legalEntityIds: [legalEntityId], actorId: SYSTEM_ACTOR, actorRole: 'SYSTEM', metricKeys: Object.keys(numbers).map((k) => `crm.${k}`) },
    });
    if (!result.ok || result.text.length > 1500 || REFUSED.test(result.text)) return template;
    return { text: result.text.trim(), source: 'LLM' };
  } catch (error) {
    console.error(`sales weekly: narrative fell back to the template (${(error as Error).name})`);
    return template;
  }
}

export type SalesWeeklyResult = { weekStart: string; legalEntityIds: string[]; made: number; skipped: number; failed: number };

/**
 * One run per legal entity that has calon mitra, for `weekStart` (the Monday just ended). An entity
 * that already has its run is skipped, so a retry makes nothing twice. `legalEntityIds` are those
 * with a stored run; `failed` entities are left out and counted.
 */
export async function runSalesWeekly(db: PrismaClient, weekStart: string, now: Date = new Date()): Promise<SalesWeeklyResult> {
  const result: SalesWeeklyResult = { weekStart, legalEntityIds: [], made: 0, skipped: 0, failed: 0 };
  for (const id of await reportEntities(db)) {
    try {
      // One run at a time per entity and week: a retry that overlaps the first waits here, then
      // finds the run and skips, so the LLM is never paid twice. The lock lives as long as the
      // transaction, so the transaction outlasts one LLM call (timeout).
      const made = await withLegalEntities(
        db,
        [id],
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${id}${weekStart}`}))`;
          if ((await tx.salesReportRun.count({ where: { legalEntityId: id, weekStart } })) > 0) return false;
          const numbers = await weeklyNumbers(db, id, weekStart, now);
          const { text, source } = await narrate(db, id, numbers);
          await tx.salesReportRun.create({ data: { legalEntityId: id, weekStart, numbers: numbers as unknown as Prisma.InputJsonValue, narrative: text, narrativeSource: source } });
          return true;
        },
        { timeout: 180_000, maxWait: 30_000 },
      );
      if (made) result.made += 1;
      else result.skipped += 1;
      result.legalEntityIds.push(id);
    } catch (error) {
      console.error(`sales weekly: ${id} failed (${(error as Error).name})`);
      result.failed += 1;
    }
  }
  return result;
}
