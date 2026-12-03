// The kit's Tim AI screens (Desain Akrab pages 20 to 25) with the PDF's own texts: the stored briefing (06.30), the Kepala Tim's
// proposals among the decisions, the cost per lead, the two questions that stay closed (reviews, Kepala Tim) and the agent's own
// suggestion (AI-AK9b), with the approval figures of AI-AK9a. They are drawn by the same layouts and views as the live pages
// (app/tim-ai/*): only the view models are made up here.
import { Chip } from '@/components/data-state';
import { CheckCircleIcon } from '@/components/icons';
import { Shell } from '@/components/shell';
import { Link, Switch } from '@/components/ui';
import { agentHeadline, breakdown, capPercent, listHeadline, matches, NEAR_CAP, paceOf, sortAgents, STATUS, type CheckReason, type StatusId } from '@/lib/agents/tim';
import { approvalCell, trendSentence } from '@/lib/agents/angka-text';
import type { AgentApproval, Trend } from '@/lib/agents/angka';
import { rupiah } from '@/lib/read/format';

import { AlertsView, Counters, DataBar, DecisionsView, Sentence, type AlertRow, type DecisionRow } from '../ringkasan/views';
import { AgentLayout, BriefingLayout, TimListLayout } from '../tim-ai/compose';
import { SWITCH_CAPTION } from '../tim-ai/questions';
import { AgentHead, AnchorTabs, ApprovalView, CostView, ExamplesView, FilterBar, KpiStrip, ListCard, ListHeading, LogView, OffAgentsView, PlaybookView, ResultsView, SuggestionView, TeamList, TrendView, type AgentRowView } from '../tim-ai/views';
import { FLAGS, KIT_NOW } from './screens';
import { HREF } from './samples';

const NOW = new Date(KIT_NOW);
// The PDF's three weeks: fewer than six, so the card says "Data belum cukup" and gives the weeks that exist.
const TREND: Trend = { weeks: [56, 67, 71].map((percent, i) => ({ monday: ['2026-11-02', '2026-11-09', '2026-11-16'][i] as string, percent, of: 8 })), enough: false, verdict: null };

const DECISIONS: DecisionRow[] = [
  { key: 'video', title: 'Setujui draft video franchise 15 detik untuk Reels dan TikTok?', body: 'Diajukan agen Konten; 1 butir aturan iklan belum lolos (nomor STPW).', meta: 'Agen Konten, atasan Rina', action: { label: 'Buka di inbox', href: HREF } },
  { key: 'plafon', title: 'Naikkan plafon agen Iklan dari Rp1,5 jt ke Rp1,8 jt untuk sisa November?', body: 'Usulan agen Kepala Tim, bukan keputusan. Iklan sudah 95% plafon dan diperkirakan melewatinya 19 Nov.', meta: 'Agen Iklan, atasan Rina', action: { label: 'Buka di inbox', href: HREF } },
  { key: 'nyalakan', title: 'Nyalakan lagi agen Tindak Lanjut dengan batas 1 pesan per 48 jam per lead?', body: 'Dijeda Dimas 17 Nov. Usulan aturan baru dari agen Kepala Tim, bukan keputusan.', meta: 'Agen Tindak Lanjut, atasan Dimas', action: { label: 'Buka di inbox', href: HREF } },
];

const ATTENTION: AlertRow[] = [
  {
    key: 'iklan',
    title: 'Agen Iklan di 95% plafon bulan ini',
    body: 'Rp1,42 jt dari Rp1,5 jt per 17 Nov. Dengan laju 7 hari terakhir, plafon terlewati sekitar 19 Nov dan agen berhenti otomatis.',
    source: 'Sumber: log biaya platform agen. Data per 06.30 WIB.',
    action: { label: 'Iklan', href: HREF },
  },
  {
    key: 'tindak-lanjut',
    title: 'Agen Tindak Lanjut: 10 dari 24 hasil ditolak dalam 30 hari',
    body: 'Alasan terbanyak dari Dimas: pesan dikirim lebih dari sekali dalam 24 jam ke lead yang sama.',
    source: 'Sumber: inbox persetujuan. 19 Okt s.d. 17 Nov. Data per 06.30 WIB.',
    action: { label: 'Tindak Lanjut', href: HREF },
  },
  {
    key: 'konten',
    title: 'Agen Konten: 9 dari 25 hasil ditolak dalam 30 hari',
    body: 'Alasan terbanyak: angka biaya tidak diambil dari prospektus versi aktif.',
    source: 'Sumber: inbox persetujuan. 19 Okt s.d. 17 Nov. Data per 06.30 WIB.',
    action: { label: 'Konten', href: HREF },
  },
];

export function BriefingScreen({ navLabel }: { navLabel: string }) {
  return (
    <Shell title="Tim AI" embedded sample now={KIT_NOW} path="/briefing" flags={FLAGS} crm="full" role="DIREKTUR" inbox={3} navLabel={navLabel}>
      <BriefingLayout
        headline={<Sentence sentence="Tiga hal menunggu keputusan Anda pagi ini. Dari 7 lead kemarin, 5 dikontak dalam 2 jam kerja." />}
        bar={<DataBar stale={false} short="Data per 06.30 WIB, sudah 3 jam" label="Data per 06.30 WIB, sudah 3 jam. Disusun agen Kepala Tim dari CRM, inbox persetujuan, dan platform agen." />}
        counters={
          <Counters
            items={[
              { value: 3, label: 'Perlu keputusan Anda' },
              { value: 3, label: 'Agen perlu dicek', warn: true },
              { value: 7, label: 'Lead baru kemarin', short: 'Lead kemarin', tone: 'ink' },
              { value: '5 dari 7', label: 'Dikontak dalam 2 jam kerja', hideOnPhone: true, tone: 'ink' },
            ]}
          />
        }
        decide={<DecisionsView inline rows={DECISIONS} title="Perlu keputusan Anda" link={{ label: 'Lihat inbox', href: HREF }} />}
        attention={<AlertsView linked rows={ATTENTION} title="Agen yang perlu dicek" link={{ label: 'Lihat tim agen', href: HREF }} />}
        results={
          <ResultsView
            caption="Selasa, 17 Nov. Pembanding: Selasa sebelumnya atau target."
            rows={[
              { key: 'skor', icon: 'tray', title: 'Lead baru disaring dan diberi skor', value: '7 lead', compare: 'Selasa lalu 5 lead', source: 'Penerima Lead · CRM, 17 Nov' },
              { key: 'kontak', icon: 'clock', title: 'Kontak pertama dalam 2 jam kerja', value: '5 dari 7', compare: '71%; target 90%', source: 'Penerima Lead dan Sales · CRM, 17 Nov' },
              { key: 'konten', icon: 'file', title: 'Konten disetujui untuk terbit', value: '2 dari 3 draf', compare: '1 diminta revisi; Selasa lalu 1 dari 2', source: 'Konten · inbox persetujuan, 17 Nov' },
              { key: 'ulasan', icon: 'file', title: 'Ulasan dijawab', value: 'Belum dibuka', chip: true, compare: 'Ulasan Google belum dibuka: dibuka setelah Google Business Profile aktif.', source: 'Reputasi · Google Business Profile, belum dibuka' },
              { key: 'proposal', icon: 'file', title: 'Proposal terkirim', value: '1 proposal', compare: '1 ditarik; Selasa lalu 0 proposal', source: 'Proposal · CRM, 17 Nov' },
              { key: 'perlead', icon: 'coins', title: 'Biaya per lead iklan', value: 'Rp160.000', compare: 'Okt rata-rata Rp142.000', source: 'Iklan · CRM dan biaya iklan mingguan, 17 Nov' },
              { key: 'biaya', icon: 'coins', title: 'Biaya tim agen kemarin', value: 'Rp310.000', compare: 'Rata-rata harian Nov Rp293.000', source: 'Log biaya platform agen, 17 Nov' },
            ]}
          />
        }
        other={
          <OffAgentsView
            rows={[{ id: 'keuangan', name: 'Keuangan', text: 'Agen ini dimatikan Hadi (Keuangan) sejak 12 Nov, menunggu aturan penagihan baru.' }]}
            info={[
              { key: 'ulasan', question: 'Apa isi ulasan yang diteruskan ke CS?', chip: 'Ulasan Google belum dibuka', text: 'Dibuka setelah Google Business Profile aktif. Isi dan nama pengulas tetap disembunyikan dari briefing.' },
              { key: 'kepala-tim', question: 'Pertanyaan untuk agen Kepala Tim', chip: 'Belum aktif', text: 'Tanya jawab dengan Kepala Tim belum aktif. Angka di briefing ini tetap bisa dipakai.' },
            ]}
          />
        }
      />
    </Shell>
  );
}

type Sample = {
  id: string;
  name: string;
  boss: string;
  status: StatusId;
  last: string | null;
  /** The sentence of the last work, as the PDF writes it. */
  text?: string;
  /** Approved, decided: the last 30 days. */
  ok?: [number, number];
  spent: number;
  cap: number | null;
  reasons: CheckReason[];
  lock?: string;
  /** The last line holds names: the reader sees only that it is hidden. */
  hidden?: string;
};
const approvalOf = (s: Sample): AgentApproval | null =>
  s.ok ? { counts: { approved: s.ok[0], rejected: s.ok[1] - s.ok[0], revisi: 0 }, percent: s.ok[1] < 5 ? null : Math.round((s.ok[0] / s.ok[1]) * 100), before: null } : null;
// The registry as the migrations seed it (ids, names, boss roles, sort order); the numbers are made up, the PDF's mapped on the closest agent.
const SAMPLES: Sample[] = [
  { id: 'kepala-tim', name: 'Kepala Tim', boss: 'Direktur', status: 'BERJALAN', last: '18 Nov 06.30 WIB', text: 'Menyusun briefing pagi 18 Nov', ok: [17, 17], spent: 520_000, cap: 600_000, reasons: [] },
  { id: 'keuangan', name: 'Keuangan', boss: 'Keuangan', status: 'MATI', last: '12 Nov 16.00 WIB', hidden: 'Memuat nama mitra dan tagihan; hanya Keuangan yang melihat.', ok: [9, 10], spent: 40_000, cap: 300_000, reasons: [], lock: 'Keuangan' },
  { id: 'riset-pasar', name: 'Riset Pasar', boss: 'Pemasaran', status: 'BERJALAN', last: '18 Nov 06.10 WIB', text: 'Memperbarui model wilayah, 7 kecamatan', ok: [12, 13], spent: 410_000, cap: 800_000, reasons: [] },
  { id: 'konten', name: 'Konten', boss: 'Pemasaran', status: 'BERJALAN', last: '18 Nov 08.45 WIB', text: 'Mengirim draft video franchise v2 ke inbox', ok: [16, 25], spent: 1_180_000, cap: 1_500_000, reasons: [{ kind: 'approval', percent: 64 }] },
  { id: 'iklan', name: 'Iklan', boss: 'Pemasaran', status: 'BERJALAN', last: '18 Nov 07.55 WIB', text: 'Menyiapkan 3 variasi iklan untuk uji A/B', ok: [15, 17], spent: 1_420_000, cap: 1_500_000, reasons: [{ kind: 'cost', percent: 95 }] },
  { id: 'penerima-lead', name: 'Penerima Lead', boss: 'Pemasaran', status: 'BERJALAN', last: '18 Nov 09.12 WIB', text: 'Menyaring 4 lead baru dan memberi skor saran', ok: [63, 65], spent: 150_000, cap: 400_000, reasons: [] },
  { id: 'tindak-lanjut', name: 'Tindak Lanjut', boss: 'Pemasaran', status: 'DIJEDA', last: '17 Nov 16.00 WIB', text: 'Dijeda Dimas: pesan terlalu sering ke lead yang sama', ok: [14, 24], spent: 260_000, cap: 400_000, reasons: [{ kind: 'approval', percent: 58 }] },
  { id: 'penjadwal', name: 'Penjadwal Konsultasi', boss: 'Pemasaran', status: 'GAGAL', last: '18 Nov 07.40 WIB', text: 'Gagal: versi prospektus di template tidak sama dengan versi aktif', ok: [13, 16], spent: 380_000, cap: 600_000, reasons: [{ kind: 'failed' }] },
  { id: 'stok-depot', name: 'Stok Depot', boss: 'Keuangan', status: 'BELUM_DIBANGUN', last: null, spent: 0, cap: null, reasons: [] },
  { id: 'sdm-ops', name: 'SDM dan Operasional', boss: 'Kantor pusat', status: 'BELUM_DIBANGUN', last: null, spent: 0, cap: null, reasons: [] },
  { id: 'layanan-pelanggan', name: 'Layanan Pelanggan', boss: 'Kantor pusat', status: 'BERJALAN', last: '18 Nov 08.20 WIB', text: 'Menyusun checklist onboarding Joko Santoso', ok: [0, 0], spent: 90_000, cap: 300_000, reasons: [] },
  { id: 'kepatuhan', name: 'Kepatuhan', boss: 'Direktur', status: 'BELUM_DIBANGUN', last: null, spent: 0, cap: null, reasons: [] },
  { id: 'reputasi', name: 'Reputasi', boss: 'Pemasaran', status: 'BERJALAN', last: '18 Nov 08.40 WIB', text: 'Menjawab 6 ulasan; 2 keluhan rasa air diteruskan ke CS', ok: [38, 40], spent: 220_000, cap: 500_000, reasons: [] },
  { id: 'cs-faq', name: 'Asisten CS', boss: 'Kantor pusat', status: 'BERJALAN', last: '18 Nov 07.15 WIB', text: 'Menyiapkan ringkasan bulanan untuk 6 mitra waralaba', ok: [9, 10], spent: 310_000, cap: 500_000, reasons: [] },
  { id: 'sales-asisten', name: 'Asisten Sales', boss: 'Pemasaran', status: 'BERJALAN', last: '18 Nov 09.00 WIB', text: 'Menyiapkan 3 draf balasan untuk lead baru', ok: [11, 12], spent: 120_000, cap: 400_000, reasons: [] },
];

const rowView = (s: Sample): AgentRowView => {
  const run = paceOf(s.spent, s.cap, NOW);
  return {
    id: s.id,
    name: s.name,
    boss: s.boss,
    status: s.status,
    lastAt: s.last,
    lastText: s.hidden ? null : (s.text ?? null),
    lastHidden: s.hidden ?? null,
    approval: approvalCell(approvalOf(s), { built: s.status !== 'BELUM_DIBANGUN', off: s.status === 'MATI' }),
    needsCheck: s.reasons.length > 0,
    nearCap: (capPercent(s.spent, s.cap) ?? 0) >= NEAR_CAP,
    spent: rupiah(s.spent),
    cap: s.cap === null ? null : rupiah(s.cap),
    percent: capPercent(s.spent, s.cap),
    pacePct: run && s.cap ? (run.runningCap / s.cap) * 100 : null,
    control: <Switch isSelected={s.status !== 'DIJEDA' && s.status !== 'MATI'} locked={s.lock}>{s.status === 'DIJEDA' ? 'Dijeda' : s.status === 'MATI' ? 'Mati' : 'Aktif'}</Switch>,
  };
};

export function TimListScreen({ navLabel }: { navLabel: string }) {
  const listed = SAMPLES.map((s) => ({ ...s, built: s.status !== 'BELUM_DIBANGUN', needsCheck: s.reasons.length > 0 }));
  const builtRows = listed.filter((s) => s.built);
  const run = paceOf(4_980_000, 7_400_000, NOW);
  const check = listed.filter((s) => s.needsCheck);
  return (
    <Shell title="Tim AI" embedded sample now={KIT_NOW} path="/tim-ai" flags={FLAGS} crm="full" role="DIREKTUR" inbox={3} navLabel={navLabel}>
      <TimListLayout
        headline={<Sentence sentence={listHeadline(listed)} />}
        kpis={
          <>
            <KpiStrip
              items={[
                { question: 'Berapa biaya tim agen bulan ini?', icon: 'coins', value: 'Rp4,98 jt', lines: ['67% dari plafon Rp7,40 jt', `${run?.over ? 'Di atas' : 'Di bawah'} laju plafon berjalan ${rupiah(run?.runningCap ?? 0)}`], warn: run?.over, short: 'Biaya bulan ini', detail: '67% dari plafon Rp7,40 jt' },
                { question: 'Seberapa sering hasil agen disetujui?', icon: 'check', value: '87%', lines: ['197 dari 227 hasil', 'Naik 5 poin dari 30 hari sebelumnya'], short: 'Hasil disetujui', detail: '197 dari 227, 30 hari' },
                { question: 'Berapa agen yang bekerja normal?', icon: 'play', value: `${builtRows.filter((s) => s.status === 'BERJALAN').length} dari ${builtRows.length}`, lines: [breakdown(listed), `${listed.length - builtRows.length} agen belum dibangun`, `Kemarin 8 dari ${builtRows.length}`], short: 'Agen berjalan', detail: `Kemarin 8 dari ${builtRows.length}` },
                { question: 'Agen mana yang perlu dicek?', icon: 'warning', value: `${check.length} agen`, lines: [check.map((s) => s.name).join(', '), 'Lihat daftar di bawah'], warn: true, short: 'Perlu dicek', detail: check.map((s) => s.name).join(', ') },
              ]}
            />
            <p className="type-caption mt-2 text-text-2">Biaya: log platform agen, tanpa belanja iklan, 1 s.d. 18 Nov (hari ini belum lengkap). Persetujuan: inbox, 19 Okt s.d. 17 Nov. Data per 10.00 WIB.</p>
          </>
        }
        list={
          <>
          <ListHeading />
          <ListCard label={`Agen (${navLabel})`}
            bar={
              <FilterBar label={`Saring agen (${navLabel})`}
                counts={{ semua: listed.length, dicek: listed.filter((s) => matches(s, 'dicek')).length, dijeda: listed.filter((s) => s.status === 'DIJEDA' || s.status === 'MATI').length }}
                current="semua"
                stopAll={
                  <Link variant="secondary" href={HREF}>
                    Hentikan semua agen
                  </Link>
                }
              />
            }
          >
            <TeamList rows={sortAgents(SAMPLES.map((s) => ({ s, built: s.status !== 'BELUM_DIBANGUN', status: s.status, reasons: s.reasons }))).map((x) => rowView(x.s))} />
          </ListCard>
          </>
        }
        more={
          <section className="rounded-hm bg-paper p-4 @min-[64rem]:hidden">
            <h2 className="type-h2">Perlu menghentikan semua agen?</h2>
            <p className="mt-2">Setiap agen dimatikan lewat saklarnya sendiri. Tanya AI tetap berjalan. Anda akan diminta konfirmasi sekali lagi.</p>
            <div className="mt-3">
              <Link variant="secondary" href={HREF}>
                Hentikan semua agen
              </Link>
            </div>
          </section>
        }
        assistants={null}
      />
    </Shell>
  );
}

export function AgentScreen({ navLabel }: { navLabel: string }) {
  const run = paceOf(1_180_000, 1_500_000, NOW);
  return (
    <Shell title="Agen Konten" embedded sample now={KIT_NOW} path="/tim-ai/konten" flags={FLAGS} crm="full" role="DIREKTUR" inbox={3} navLabel={navLabel} back={{ href: HREF, label: 'Tim agen AI' }}>
      <AgentLayout
        head={
          <AgentHead
            id="konten"
            crumb={
              <>
                <Link href={HREF}>Tim agen AI</Link> / Agen Konten
              </>
            }
            name="Konten"
            description="Draf konten untuk disetujui manusia."
            boss="Pemasaran"
            chips={
              <>
                <Chip kind={STATUS.BERJALAN.kind}>{STATUS.BERJALAN.text}</Chip>
                <Chip kind="attention">Perlu dicek</Chip>
                <Chip kind="rejected">Sering ditolak</Chip>
              </>
            }
            headline={agentHeadline({ name: 'Konten', status: 'BERJALAN', percent: 79, lastAt: '18 Nov 08.45 WIB', rejection: { n: 9, of: 25, cause: 'versi prospektus' } })}
            control={<Switch isSelected>Aktif</Switch>}
            caption={SWITCH_CAPTION}
          />
        }
        suggestion={
          <SuggestionView
            title="Saran agen Konten, bukan keputusan"
            text="Cocokkan versi prospektus otomatis sebelum draft masuk inbox."
            basis="Dasar: 6 dari 9 penolakan dalam 30 hari karena versi prospektus. Sumber: inbox persetujuan, data per 09.30 WIB."
            approver="Direktur"
          >
            <Link variant="primary" href={HREF} className="gap-2">
              <CheckCircleIcon className="size-5" />
              Terima
            </Link>
            <Link variant="secondary" href={HREF}>
              Abaikan
            </Link>
          </SuggestionView>
        }
        tabs={<AnchorTabs label={`Bagian halaman (${navLabel})`} tabs={[{ id: 'ringkasan', label: 'Ringkasan' }, { id: 'log', label: 'Log kerja' }, { id: 'playbook', label: 'Playbook' }, { id: 'contoh', label: 'Contoh hasil' }]} />}
        cost={
          <CostView
            m={{
              spent: 'Rp1,18 jt',
              cap: 'Rp1,50 jt',
              percent: 79,
              pacePct: run && 100 ? (run.runningCap / 1_500_000) * 100 : null,
              lastMonth: 'Okt periode sama Rp0,94 jt.',
              runningCap: rupiah(run?.runningCap ?? 0),
              over: run?.over ?? null,
              upTo: '17 Nov',
              today: '18 Nov',
              source: 'Log biaya platform agen, 1 s.d. 18 Nov. Data per 10.00 WIB.',
            }}
          />
        }
        approval={
          <ApprovalView
            m={{ value: '64%', lines: ['16 dari 25 hasil'], often: true, note: 'Target 85%. 30 hari sebelumnya 71%. Rata-rata tim 87%.', source: 'Inbox persetujuan, 19 Okt s.d. 17 Nov.' }}
          />
        }
        trend={<TrendView m={{ enough: TREND.enough, verdict: null, sentence: trendSentence(TREND), source: 'Inbox persetujuan. Data per 09.30 WIB.' }} />}
        log={
          <LogView
            stamp="Log kerja platform agen, 6 entri terakhir. Data per 09.30 WIB."
            hidden={1}
            rows={[
              { id: '1', at: '18 Nov 08.45 WIB', text: 'Mengirim draft video franchise v2 ke inbox', sources: ['Prospektus versi [VERSI PROSPEKTUS]', 'storyboard v2'], dataAt: '08.40 WIB', outcome: { kind: 'waiting', text: 'Menunggu persetujuan' } },
              { id: '2', at: '18 Nov 08.10 WIB', text: 'Merevisi draft video v1 menjadi v2 sesuai catatan Rina', sources: ['Catatan revisi 17 Nov 17.05'], dataAt: '08.05 WIB', outcome: { kind: 'complete', text: 'Selesai' } },
              { id: '3', at: '17 Nov 15.20 WIB', text: 'Draft iklan feed Paket [NAMA PAKET 1]', sources: ['Prospektus versi lama [VERSI LAMA]'], dataAt: '15.10 WIB', outcome: { kind: 'rejected', text: 'Ditolak' } },
              { id: '4', at: '17 Nov 11.02 WIB', text: 'Jadwal konten 7 hari, 18 s.d. 24 Nov', sources: ['Kalender konten', 'wilayah peluang versi 17 Nov'], dataAt: '10.55 WIB', outcome: { kind: 'complete', text: 'Disetujui' } },
            ]}
          />
        }
        playbook={
          <PlaybookView
            agent="Konten"
            empty={null}
            rows={[
              { id: 'a', version: 3, body: 'Menambah larangan testimoni yang menyebut angka hasil', since: 'Berlaku sejak 10 Nov 2026.' },
              { id: 'b', version: 2, body: 'Logo, warna merek, label “Dibuat dengan AI”', since: 'Disetujui 1 Okt 2026, sudah diganti versi lebih baru.' },
            ]}
          >
            <p className="type-caption mt-3 text-label">Versi yang berlaku tidak berubah sampai draf disetujui.</p>
          </PlaybookView>
        }
        examples={
          <ExamplesView
            rows={[
              { kind: 'approved', chip: 'Disetujui 17 Nov 11.40', title: 'Jadwal konten 7 hari, 18 s.d. 24 Nov' },
              { kind: 'rejected', chip: 'Ditolak 17 Nov 17.05', title: 'Draft iklan feed Paket 1', note: 'angka biaya diambil dari prospektus versi lama, dan “depot laris” termasuk janji hasil penjualan.' },
            ]}
          />
        }
      />
    </Shell>
  );
}
