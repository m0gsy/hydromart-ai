// The kit's Tim AI screens (Desain Akrab pages 20 to 25) with the PDF's own texts, minus what comes with AI-AK9 (approval
// rates, the stored briefing, the agent's suggestion, reviews, cost per lead). They are drawn by the same layouts and
// views as the live pages (app/tim-ai/*): only the view models are made up here.
import { Chip } from '@/components/data-state';
import { Shell } from '@/components/shell';
import { Link, Switch } from '@/components/ui';
import { agentHeadline, breakdown, capDate, capPercent, listHeadline, matches, paceOf, STATUS, type CheckReason, type StatusId } from '@/lib/agents/tim';
import { rupiah } from '@/lib/read/format';

import { AlertsView, Counters, DataBar, DecisionsView, Sentence, type AlertRow, type DecisionRow } from '../ringkasan/views';
import { AgentLayout, BriefingLayout, TimListLayout } from '../tim-ai/compose';
import { SWITCH_CAPTION } from '../tim-ai/questions';
import { AgentHead, AnchorTabs, CostView, ExamplesView, FilterBar, KpiStrip, ListCard, LogView, OffAgentsView, PlaybookView, ResultsView, TeamList, type AgentRowView } from '../tim-ai/views';
import { FLAGS, KIT_NOW } from './screens';
import { HREF } from './samples';

const NOW = new Date(KIT_NOW);

const DECISIONS: DecisionRow[] = [
  { key: 'playbook', title: 'Playbook Konten, versi 3', meta: 'Diajukan 17 Nov 16.10 · jatuh tempo 19 Nov 16.10', action: { label: 'Buka di inbox', href: HREF } },
  { key: 'target', title: 'Target mingguan Penerima Lead, pekan 2026-11-16', meta: 'Diajukan 16 Nov 07.00 · jatuh tempo 18 Nov 07.00', action: { label: 'Buka di inbox', href: HREF } },
  { key: 'playbook-iklan', title: 'Playbook Iklan, versi 2', meta: 'Diajukan 17 Nov 14.30 · jatuh tempo 19 Nov 14.30', action: { label: 'Buka di inbox', href: HREF } },
];

const ATTENTION: AlertRow[] = [
  {
    key: 'iklan',
    title: 'Agen Iklan di 95% plafon bulan ini',
    body: `${rupiah(1_420_000)} dari ${rupiah(1_500_000)} per 18 Nov. Dengan laju 7 hari terakhir, plafon terlewati sekitar ${(() => {
      const d = capDate(1_420_000, 1_500_000, 400_000, NOW);
      return d ? `${Number(d.slice(8))} Nov` : '19 Nov';
    })()} dan agen berhenti otomatis.`,
    source: 'Sumber: log biaya platform agen. Data per 10.00 WIB.',
    action: { label: 'Iklan', href: HREF },
  },
  {
    key: 'proposal',
    title: 'Kerja terakhir agen Penjadwal Konsultasi gagal, 18 Nov 07.40 WIB.',
    body: 'Buka halaman agen untuk melihat log kerjanya.',
    source: 'Sumber: log kerja platform agen. Data per 10.00 WIB.',
    action: { label: 'Penjadwal Konsultasi', href: HREF },
  },
];

export function BriefingScreen({ navLabel }: { navLabel: string }) {
  return (
    <Shell title="Tim AI" embedded sample now={KIT_NOW} path="/briefing" flags={FLAGS} crm="full" role="DIREKTUR" inbox={3} navLabel={navLabel}>
      <BriefingLayout
        headline={<Sentence sentence="3 hal menunggu keputusan Anda pagi ini. Dari 7 lead kemarin, 5 dikontak dalam 2 jam kerja." />}
        bar={<DataBar stale={false} label="Data per 10.00 WIB. Dihitung agen Kepala Tim saat Anda membuka halaman ini, dari CRM, inbox persetujuan, dan platform agen." />}
        counters={
          <Counters
            items={[
              { value: 3, label: 'Perlu keputusan Anda' },
              { value: 2, label: 'Agen perlu dicek', warn: true },
              { value: 7, label: 'Lead baru kemarin' },
              { value: '5 dari 7', label: 'Dikontak dalam 2 jam kerja' },
            ]}
          />
        }
        decide={<DecisionsView inline rows={DECISIONS} title="Perlu keputusan Anda" link={{ label: 'Lihat inbox', href: HREF }} />}
        attention={<AlertsView linked rows={ATTENTION} title="Agen yang perlu dicek" link={{ label: 'Lihat tim agen', href: HREF }} />}
        results={
          <ResultsView
            caption="Selasa 17 Nov. Pembanding: hari yang sama minggu lalu, target, atau rata-rata bulan ini."
            rows={[
              { key: 'skor', icon: 'tray', title: 'Lead baru disaring dan diberi skor', value: '7 lead', compare: 'Selasa lalu 5 lead', source: 'Sumber: CRM, Sel 17 Nov.' },
              { key: 'kontak', icon: 'clock', title: 'Kontak pertama dalam 2 jam kerja', value: '5 dari 7', compare: '71%; target 90%', source: 'Sumber: CRM, Sel 17 Nov.' },
              { key: 'biaya', icon: 'coins', title: 'Biaya tim agen kemarin', value: 'Rp310.000', compare: 'Rata-rata harian Nov Rp293.000', source: 'Sumber: log biaya platform agen, Sel 17 Nov.' },
            ]}
          />
        }
        other={
          <OffAgentsView
            rows={[
              { id: 'keuangan', name: 'Keuangan', text: 'Agen ini dimatikan Keuangan sejak 12 Nov.' },
              { id: 'tindak-lanjut', name: 'Tindak Lanjut', text: 'Agen ini dimatikan Pemasaran sejak 17 Nov.' },
            ]}
          />
        }
      />
    </Shell>
  );
}

type Sample = { id: string; name: string; boss: string; status: StatusId; last: string | null; spent: number; cap: number | null; reasons: CheckReason[]; lock?: string };
// The registry as the migrations seed it (ids, names, boss roles, sort order); the numbers are made up, the PDF's mapped on the closest agent.
const SAMPLES: Sample[] = [
  { id: 'kepala-tim', name: 'Kepala Tim', boss: 'Direktur', status: 'BERJALAN', last: '18 Nov 06.30 WIB', spent: 520_000, cap: 600_000, reasons: [] },
  { id: 'keuangan', name: 'Keuangan', boss: 'Keuangan', status: 'MATI', last: '12 Nov 16.00 WIB', spent: 40_000, cap: 300_000, reasons: [], lock: 'Keuangan' },
  { id: 'riset-pasar', name: 'Riset Pasar', boss: 'Pemasaran', status: 'BERJALAN', last: '18 Nov 06.10 WIB', spent: 410_000, cap: 800_000, reasons: [] },
  { id: 'konten', name: 'Konten', boss: 'Pemasaran', status: 'BERJALAN', last: '18 Nov 08.45 WIB', spent: 1_180_000, cap: 1_500_000, reasons: [] },
  { id: 'iklan', name: 'Iklan', boss: 'Pemasaran', status: 'BERJALAN', last: '18 Nov 07.55 WIB', spent: 1_420_000, cap: 1_500_000, reasons: [{ kind: 'cost', percent: 95 }] },
  { id: 'penerima-lead', name: 'Penerima Lead', boss: 'Pemasaran', status: 'BERJALAN', last: '18 Nov 09.12 WIB', spent: 150_000, cap: 400_000, reasons: [] },
  { id: 'tindak-lanjut', name: 'Tindak Lanjut', boss: 'Pemasaran', status: 'DIJEDA', last: '17 Nov 16.00 WIB', spent: 260_000, cap: 400_000, reasons: [] },
  { id: 'penjadwal', name: 'Penjadwal Konsultasi', boss: 'Pemasaran', status: 'GAGAL', last: '18 Nov 07.40 WIB', spent: 380_000, cap: 600_000, reasons: [{ kind: 'failed' }] },
  { id: 'stok-depot', name: 'Stok Depot', boss: 'Keuangan', status: 'BELUM_DIBANGUN', last: null, spent: 0, cap: null, reasons: [] },
  { id: 'sdm-ops', name: 'SDM dan Operasional', boss: 'Kantor pusat', status: 'BELUM_DIBANGUN', last: null, spent: 0, cap: null, reasons: [] },
  { id: 'layanan-pelanggan', name: 'Layanan Pelanggan', boss: 'Kantor pusat', status: 'BERJALAN', last: '18 Nov 08.20 WIB', spent: 90_000, cap: 300_000, reasons: [] },
  { id: 'kepatuhan', name: 'Kepatuhan', boss: 'Direktur', status: 'BELUM_DIBANGUN', last: null, spent: 0, cap: null, reasons: [] },
  { id: 'reputasi', name: 'Reputasi', boss: 'Pemasaran', status: 'BERJALAN', last: '18 Nov 08.40 WIB', spent: 220_000, cap: 500_000, reasons: [] },
  { id: 'cs-faq', name: 'Asisten CS', boss: 'Kantor pusat', status: 'BERJALAN', last: '18 Nov 07.15 WIB', spent: 310_000, cap: 500_000, reasons: [] },
  { id: 'sales-asisten', name: 'Asisten Sales', boss: 'Pemasaran', status: 'BERJALAN', last: '18 Nov 09.00 WIB', spent: 120_000, cap: 400_000, reasons: [] },
];

const rowView = (s: Sample): AgentRowView => {
  const run = paceOf(s.spent, s.cap, NOW);
  return {
    id: s.id,
    name: s.name,
    boss: s.boss,
    status: s.status,
    lastAt: s.last,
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
                { question: 'Berapa biaya tim agen bulan ini?', icon: 'coins', value: 'Rp4,98 jt', lines: ['67% dari plafon Rp7,40 jt', `${run?.over ? 'Di atas' : 'Di bawah'} laju plafon berjalan ${rupiah(run?.runningCap ?? 0)}`], warn: run?.over },
                { question: 'Berapa agen yang bekerja normal?', icon: 'play', value: `${builtRows.filter((s) => s.status === 'BERJALAN').length} dari ${builtRows.length}`, lines: [breakdown(listed), `${listed.length - builtRows.length} agen belum dibangun`] },
                { question: 'Agen mana yang perlu dicek?', icon: 'warning', value: `${check.length} agen`, lines: [check.map((s) => s.name).join(', '), 'Lihat daftar di bawah'], warn: true },
              ]}
            />
            <p className="type-caption mt-2 text-text-2">Biaya: log platform agen, tanpa belanja iklan, 1 s.d. 18 Nov (hari ini belum lengkap). Data per 10.00 WIB.</p>
          </>
        }
        list={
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
            <TeamList rows={SAMPLES.map(rowView)} />
          </ListCard>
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
            chips={<Chip kind={STATUS.BERJALAN.kind}>{STATUS.BERJALAN.text}</Chip>}
            headline={agentHeadline({ name: 'Konten', status: 'BERJALAN', percent: 79, lastAt: '18 Nov 08.45 WIB' })}
            control={<Switch isSelected>Aktif</Switch>}
            caption={SWITCH_CAPTION}
          />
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
        log={
          <LogView
            stamp="Log kerja platform agen, 5 entri terakhir. Data per 10.00 WIB."
            rows={[
              { id: '1', at: '18 Nov 08.45 WIB', text: 'CONTENT_DRAFT: n=1', outcome: { kind: 'complete', text: 'Selesai' } },
              { id: '2', at: '18 Nov 08.10 WIB', text: 'CONTENT_REVISE: n=1', outcome: { kind: 'complete', text: 'Selesai' } },
              { id: '3', at: '17 Nov 15.20 WIB', text: 'AD_DRAFT: campaign=c1', outcome: { kind: 'failed', text: 'Gagal' } },
              { id: '4', at: '17 Nov 11.02 WIB', text: 'CONTENT_CALENDAR: days=7', outcome: { kind: 'complete', text: 'Selesai' } },
              { id: '5', at: '17 Nov 09.30 WIB', text: 'CONTENT_DRAFT: n=2', outcome: { kind: 'complete', text: 'Selesai' } },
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
