// The kit's Ringkasan and Depot screens (Desain Akrab pages 7 to 10) with the PDF's own numbers. They are drawn by the
// same views and the same card builders as the live pages (app/ringkasan/*): only the view models are made up here.
import { AiAnswer, Ref } from '@/components/ai';
import { KpiCard } from '@/components/cards';
import { Shell } from '@/components/shell';
import { change, dayMonth, rupiahKira } from '@/lib/read/format';
import { chartSummary, monthChart } from '@/lib/ringkasan/days';
import { depotSentence, networkSentence, rankVsTarget, type VsTarget } from '@/lib/ringkasan/model';

import { cashCard, galonFmt, omzetFmt, pesananFmt, targetCard } from '../ringkasan/cards';
import { RingkasanLayout } from '../ringkasan/compose';
import { depotSummary, holdStopsOnline } from '@/lib/ringkasan/depot-model';
import { dayBadge, depotCashCard } from '../depot/cards';
import { DepotLayout } from '../depot/compose';
import { DQ } from '../depot/questions';
import { DayStatusView, DepotCards, DepotHeader, TrendView as DepotTrendView } from '../depot/views';
import { Q } from '../ringkasan/questions';
import { DepotStockLabView, HeatView, StockLabView, StoppedView } from '../ringkasan/stock-views';
import { HEAT_HOURS } from '@/lib/ringkasan/stock-model';
import { AlertsView, AskView, ChartView, Counters, DataBar, DecisionsView, RankView, Sentence, TodayView, TrendView, type AlertRow, type DecisionRow } from '../ringkasan/views';
import { CalonMitraLayout } from '../calon-mitra/compose';
import { BoardView, HeadView, LostView, OnTimeView, PeluangView, SourcesView } from '../calon-mitra/views';
import { Counters as CmCounters } from '../ringkasan/views';
import { CM_COLUMNS, CM_LOST } from './calon-mitra-sample';
import { FLAGS, KIT_NOW } from './screens';
import { HREF } from './samples';

const SRC = 'Aplikasi Ops HYDROMART';

// Nine depots, each with a daily target of Rp1,00 jt (November has 30 days: 30 jt), doing the PDF's percentages.
const PCT: [string, number | null][] = [
  ['Depot Contoh 01', 257],
  ['Depot Contoh 02', 109],
  ['Depot Contoh 03', 98],
  ['Depot Contoh 04', 95],
  ['Depot Contoh 05', 93],
  ['Depot Contoh 06', 93],
  ['Depot Contoh 07', 86],
  ['Depot Contoh 08', 72],
  ['Depot Contoh 09', 49],
  ['Depot Contoh 10', null],
];
const DEPOTS = PCT.map(([name], i) => ({ depotId: `depot-${i}`, name }));
const ACTUAL = new Map(PCT.flatMap(([, p], i) => (p === null ? [] : [[`depot-${i}`, p * 10_000] as [string, number]])));
const TARGET = new Map(PCT.map(([, p], i) => [`depot-${i}`, p === null ? null : 30_000_000] as [string, number | null]));
// Depot Contoh 10 has not closed 17 Nov: it is left out of the ranking, with its name under it.
const RANK = (current?: string) => ({ ...rankVsTarget(DEPOTS.slice(0, 9), ACTUAL, TARGET, '2026-11-17'), current, incomplete: ['Depot Contoh 10'], notes: { 'depot-8': 'quality hold' } });
const PARTIAL = { kind: 'partial', text: 'Belum lengkap, 9 dari 10 depot' } as const;
const orang = (n: number) => `${n} orang`;

// The month so far, in millions (PDF page 7): the 17th is today, still running.
const DAILY = [10.9, 9.6, 9.8, 9.5, 9.9, 8.1, 10.2, 11.1, 9.7, 9.6, 12.4, 9.4, 9.7, 10.3, 11, 9.5, 9.85].map((v) => v * 1e6);
const MARKS = [
  { at: 5, date: dayMonth('2026-11-06'), text: 'Gangguan listrik, 3 depot' },
  { at: 10, date: dayMonth('2026-11-11'), text: 'Promo 11.11' },
  { at: 16, date: dayMonth('2026-11-17'), text: 'Acara bazar, Summarecon' },
];
// One depot-to-percent mapping for the ranking and the tiles (PCT above): the 49% depot is Depot Contoh 09 everywhere.
const EXTRA: Record<number, string> = { 0: ', catatan acara: Acara bazar, Summarecon', 7: ', 0 transaksi hari ini s.d. 09.30', 8: ', quality hold sejak 16 Nov' };
const TREND: [string, number | null, string?][] = PCT.map(([name, pct], i) => [name, pct, EXTRA[i]]);
const WOBBLE = [0, 3, -2, -4, 1, 4, 2, -3, -5, -1, 2, 4, 1];

const NETWORK: VsTarget = { actual: 9_430_000, target: 9_500_000, pct: (9_430_000 / 9_500_000) * 100, used: 9, of: 9 };

const DECISIONS: DecisionRow[] = [
  {
    key: 'lab',
    title: 'Setujui uji lab ulang lebih cepat untuk Depot Contoh 09?',
    body: 'Uji lab 16 Nov gagal (coliform). Pesanan online depot ini berhenti sampai hasil uji ulang lolos. Jalur cepat: hasil 20 Nov. Jalur biasa: hasil 24 Nov.',
    meta: `Biaya ${rupiahKira(1_800_000)}. Diajukan HQ Operasional, 17 Nov 16.40 WIB. Sumber: catatan uji lab HQ. Data per 09.30 WIB.`,
    action: { label: 'Setujui di HYDROMART', href: HREF },
  },
  {
    key: 'tutup',
    title: 'Setujui pembelian tutup galon sebanyak 6.000 pcs?',
    body: 'Stok tutup galon di Depot Contoh 07 dan Depot Contoh 05 cukup untuk sekitar 1,5 hari.',
    meta: `Biaya ${rupiahKira(2_200_000)}. Diajukan Purchasing, 18 Nov 08.10 WIB. Sumber: stok gudang. Data per 08.55 WIB.`,
    action: { label: 'Setujui di HYDROMART', href: HREF },
  },
  {
    key: 'video',
    title: 'Setujui draft video franchise 15 detik untuk Reels dan TikTok?',
    body: 'Draft v2 dibuat Tim Pemasaran dengan alat video AI. Pemeriksaan otomatis: 6 dari 8 butir aturan iklan lolos.',
    meta: 'Diajukan Pemasaran, 18 Nov 08.45 WIB.',
    action: { label: 'Periksa di inbox', href: HREF },
  },
];

// Gallons per hour by weekday (Sen..Min) over 06.00 to 21.00: two peaks (morning and late afternoon), the weekend busiest.
const peak = (h: number, at: number) => Math.exp(-(((h - at) / 1.2) ** 2));
const HEAT = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map((_, d) =>
  HEAT_HOURS.map((__, i) => {
    const h = i + 6;
    // Weekdays peak 08.00 to 09.00 and 17.00 to 18.00; Sat and Sun peak 09.00 to 10.00 and 17.00; midday stays light.
    const v = d >= 5 ? 6 + 26 * peak(h, 9.5) + 24 * peak(h, 17) : 4 + 24 * peak(h, 8.5) + 28 * peak(h, 17.5);
    return Math.round(v + ((d * 7 + h * 3) % 4));
  }),
);

const ALERTS: AlertRow[] = [
  {
    key: 'selisih',
    title: 'Selisih kas Rp150.000 di Depot Contoh 06 belum dijelaskan',
    body: 'Selisih pada 17 Nov. Prioritas tinggi.',
    source: 'Sumber: tanda Keuangan, dibuka 18 Nov 07.55 WIB',
    action: { label: 'Buka di Inbox', href: HREF },
  },
  {
    key: 'nol',
    title: 'Depot Contoh 08: 0 transaksi hari ini s.d. 09.30',
    body: 'Biasanya transaksi pertama sekitar 07.10. Pesanan terakhir di jaringan masuk 09.28 WIB, jadi angka nol ini nyata.',
    source: 'Sumber: status hari depot (D-01), hari ini. Data per 09.30 WIB',
    action: { label: 'Hubungi lewat HYDROMART', href: HREF },
  },
  {
    key: 'buka',
    title: 'Data Depot Contoh 10 17 Nov belum lengkap',
    body: 'Belum tutup hari 17 Nov. Angka kemarin dihitung dari 9 depot yang lengkap; Depot Contoh 10 tidak diperingkat.',
    source: 'Sumber: status hari depot (D-01), 17 Nov. Data per 09.30 WIB',
    action: { label: 'Lihat depot di HYDROMART', href: HREF },
    info: true,
  },
];

// The depot page's two questions (PDF page 9): one answered with two cited bullets, one that says "Data belum cukup".
const ANSWER_DEPOT = (
  <div className="flex flex-col gap-4">
    <AiAnswer
      question="Berapa omzet yang hilang sejak quality hold?"
      sources={[`Target vs aktual, selisih terhadap median 4 minggu, depot ini. Data per 09.30 WIB, lengkap.`, `Penjualan per kanal, depot ini, 21 Okt s.d. 15 Nov. Data per 09.30 WIB.`]}
    >
      <ul className="flex flex-col gap-1">
        <li>
          Rp0,92 jt selama 16 s.d. 17 Nov, dibanding median 4 minggu depot ini <Ref n={1} />
        </li>
        <li>
          Pesanan online, yang biasanya 31% omzet depot ini, berhenti total <Ref n={2} />
        </li>
      </ul>
    </AiAnswer>
    <AiAnswer
      question="Kapan omzet kembali normal setelah hold dicabut?"
      status={{ state: 'partial', label: 'Data belum cukup' }}
      footer="Status depot, 10 depot. Data per 09.30 WIB."
    >
      Belum ada quality hold yang selesai di jaringan ini, jadi tidak ada riwayat untuk dijadikan dasar. AI tidak menebak tanggal.
    </AiAnswer>
  </div>
);

const ANSWER = (
  <AiAnswer
    question="Kenapa omzet kemarin hampir sesuai target padahal 3 depot di bawah 90%?"
    sources={[`${SRC}, target dan omzet 17 Nov. Data per 09.30 WIB.`]}
  >
    <ul className="flex flex-col gap-1">
      <li>
        Depot Contoh 01 memimpin: 257% dari target <Ref n={1} />.
      </li>
      <li>
        Depot Contoh 09 49% dari target <Ref n={1} />.
      </li>
    </ul>
  </AiAnswer>
);

/** Ringkasan (PDF pages 7 and 8). */
export function RingkasanScreen({ navLabel }: { navLabel: string }) {
  return (
    <Shell title="Ringkasan" embedded sample now={KIT_NOW} path="/" flags={FLAGS} crm="full" role="HEAD_OFFICE" inbox={3} navLabel={navLabel}>
      <RingkasanLayout
        sentence={<Sentence sentence={networkSentence(9_430_000, NETWORK, 9)} />}
        bar={<DataBar stale={false} label="Data per 09.30 WIB, Rabu, 18 Nov 2026. Data kemarin: 9 dari 10 depot lengkap." />}
        counters={<Counters items={[{ value: 3, label: 'Perlu keputusan' }, { value: 2, label: 'Peringatan', warn: true }, { value: '9 dari 10', label: 'Depot lengkap kemarin' }]} />}
        decide={<DecisionsView rows={DECISIONS} />}
        followUp={<AlertsView linked actions rows={ALERTS} />}
        today={<TodayView model={{ omzet: omzetFmt(1_660_000), orders: '252 transaksi, 9 depot', at: '09.30 WIB', zero: [{ name: 'Depot Contoh 08', usual: '07.10' }], compare: 'Pembanding: jam yang sama kemarin Rp1,58 jt, 241 transaksi', last: 'Penjualan hari ini. Pesanan terakhir masuk 09.28 WIB.' }} />}
        day="Selasa 17 Nov"
        cards={
          <>
            <KpiCard
              {...targetCard({
                question: Q.omzet,
                label: 'Omzet, Selasa 17 Nov',
                fmt: omzetFmt,
                value: 9_430_000,
                target: 9_500_000,
                pastLabel: 'Selasa lalu, 10 Nov',
                past: 8_920_000,
                badge: PARTIAL,
                extra: [{ label: 'Tanpa lonjakan acara', value: omzetFmt(8_400_000), note: '88% target' }],
                trend: [9_100_000, 9_300_000, 9_000_000, 9_600_000, 9_200_000, 9_900_000, 9_430_000],
                source: `${SRC} (P-01, T-01). Data per 09.30 WIB.`,
              })}
            />
            <KpiCard
              {...targetCard({
                question: Q.pesanan,
                label: 'Pesanan, Selasa 17 Nov',
                fmt: pesananFmt,
                value: 386,
                target: 400,
                pastLabel: 'Selasa lalu, 10 Nov',
                past: 371,
                badge: PARTIAL,
                extra: [{ label: 'Median depot', value: '42 pesanan per depot' }],
                source: `${SRC} (P-04, T-03). Data per 09.30 WIB.`,
              })}
            />
            <KpiCard
              {...targetCard({
                question: Q.galon,
                label: 'Galon, Selasa 17 Nov',
                fmt: galonFmt,
                value: 1428,
                target: 1440,
                pastLabel: 'Selasa lalu, 10 Nov',
                past: 1351,
                badge: PARTIAL,
                extra: [{ label: '17 Nov 2025, depot sebanding', value: galonFmt(1302), note: change(1428, 1302) ?? undefined }],
                source: `${SRC} (G-01, T-02). Data per 09.30 WIB.`,
              })}
            />
            <KpiCard
              {...targetCard({
                question: Q.pelanggan,
                label: 'Pelanggan baru, Selasa 17 Nov (angka sementara)',
                fmt: orang,
                value: 21,
                target: 25,
                badge: PARTIAL,
                extra: [
                  { label: 'Rata-rata 7 hari', value: orang(19), note: '+2 orang' },
                  { label: 'Bulan lalu (resmi)', value: orang(438) },
                ],
                source: `${SRC} (C-01, T-04), Selasa 17 Nov. Data per 09.30 WIB.`,
              })}
            />
            <KpiCard
              {...cashCard({
                question: Q.kas,
                label: 'Kas tunai, Selasa 17 Nov',
                cash: { recorded: 6_120_000, shortfall: 150_000 },
                shortDepots: 1,
                explained: true,
                trend: [0, 0, 80_000, 0, 0, 120_000, 150_000],
                source: `${SRC} (U-04, U-05). Data per 09.30 WIB.`,
              })}
            />
          </>
        }
        chart={
          <ChartView
            title={Q.chart('November 2026')}
            link={{ label: 'Catatan grafik', href: '/kit#layar' }}
            model={{
              values: DAILY,
              target: 10_500_000,
              partialLast: true,
              partialLabel: '17 Nov belum lengkap',
              labels: DAILY.map((_, i) => `${i + 1} Nov`),
              marks: MARKS,
              targetLabel: 'target Rp10,5 jt/hari',
              gapLabel: (g) => rupiahKira(g, true),
            }}
            summary={chartSummary(monthChart(DAILY.map((v, i) => ({ date: `2026-11-${String(i + 1).padStart(2, '0')}`, ok: true as const, total: v, byDepot: new Map() })), '2026-11-17', 10_500_000 * 30).days, 10_500_000, ['Depot Contoh 10'])}
            caption={`${SRC}, 1 s.d. 17 Nov, juta rupiah per hari. Garis putus-putus: target Rp10,5 jt per hari. Hari ini belum lengkap. Hari yang tidak terbaca dibiarkan kosong, bukan nol. Data per 09.30 WIB.`}
          />
        }
        rank={<RankView model={RANK()} source={`Sumber: ${SRC}, Selasa 17 Nov. Data per 09.30 WIB.`} />}
        trend={
          <TrendView
            items={TREND.map(([name, pct, extra]) => ({
              name,
              points: pct === null ? WOBBLE.map((w) => 100 + w) : WOBBLE.map((w, k) => (k === 12 ? pct : 100 + w * (pct > 150 ? 0.2 : 1) - (pct < 90 ? k * 2 : 0))),
              strong: pct === null ? undefined : `${pct}%`,
              last: pct === null ? 'kemarin belum lengkap' : `kemarin${extra ?? ''}`,
              below: pct === null,
            }))}
            caption={`Omzet sebagai persen target harian tiap depot, 4 s.d. 17 Nov. Pita biru: 90 s.d. 110% target. Sumber: ${SRC}. Data per 09.30 WIB.`}
          />
        }
        heat={<HeatView values={HEAT} />}
        stock={
          <StockLabView
            tutup={{
              rows: [
                { depotId: 't1', name: 'Depot Contoh 07', onHand: 180, coverDays: 1.4, reason: null, low: true },
                { depotId: 't2', name: 'Depot Contoh 05', onHand: 220, coverDays: 1.6, reason: null, low: true },
                { depotId: 't3', name: 'Depot Contoh 02', onHand: 1450, coverDays: 6.3, reason: null, low: false },
              ],
              others: 0,
              caption: 'Gudang depot. Data per 08.55 WIB, basi 35 menit.',
              stale: 'Data per 08.55 WIB, basi 35 menit',
            }}
            lab={{
              rows: [
                { depotId: 'l1', name: 'Depot Contoh 09', last: 'Gagal 16 Nov (coliform)', lastWarn: true, next: 'Uji ulang: jalur cepat menunggu persetujuan' },
                { depotId: 'l2', name: 'Depot Contoh 03', last: 'Lolos 24 Okt', lastWarn: false, next: 'Jatuh tempo 24 Nov, 6 hari lagi' },
              ],
              others: { count: 8, next: 'Des 2026' },
              untested: 0,
              caption: 'Catatan uji lab HQ. Data per 09.30 WIB.',
            }}
          />
        }
        ask={
          <>
            <AskView ready sample={ANSWER} />
            <AskView ready={false} />
          </>
        }
      />
    </Shell>
  );
}

/** Depot (PDF pages 9 and 10). */
export function DepotScreen({ navLabel }: { navLabel: string }) {
  return (
    <Shell title="Depot" embedded sample now={KIT_NOW} path="/depot/contoh" flags={FLAGS} crm="full" role="HEAD_OFFICE" inbox={3} navLabel={navLabel} back={{ href: '/', label: 'Ringkasan' }}>
      <DepotLayout
        crumb="Ringkasan / Depot Contoh 09"
        header={<DepotHeader name="Depot Contoh 09" line="D09. Waralaba. Kepala depot: Budi Santoso." holdSince="16 Nov" hdHref="https://hydromart.example/hq/depots/detail?id=contoh" />}
        status={<DayStatusView model={{ sentence: 'Pesanan terakhir masuk 09.12 WIB. Biasanya transaksi pertama sekitar 07.10.', zero: false }} />}
        sentence={
          <Sentence
            sentence={depotSummary(
              // The hold began 16 Nov and P-08 shows no app order on 17 Nov, so the sentence says why (the live block's own rule).
              holdStopsOnline({ startedAt: Date.parse('2026-11-16T07:20:00.000Z') }, { app: { orders: 0, revenue: 0 }, counter: { orders: 12, revenue: 290_000 } }, '2026-11-17')
                ? depotSentence(440_000, { actual: 440_000, target: 900_000, pct: (440_000 / 900_000) * 100, used: 1, of: 1 })?.replace(/\.$/, ', karena pesanan online berhenti sejak quality hold.') ?? null
                : null,
              { at: '09.30', orders: 17, omzet: 110_000 },
            )}
          />
        }
        decide={
          <DecisionsView
            depot
            rows={[
              ...DECISIONS.slice(0, 1),
              {
                key: 'hold-sales',
                title: 'Penjualan langsung di depot tetap berjalan selama quality hold',
                body: 'Uji lab gagal, quality hold sejak 16 Nov, tetapi transaksi di depot masih tercatat hari ini (17 transaksi). Pastikan SOP quality hold mengizinkannya.',
                meta: 'Sumber: status depot dan penjualan hari ini. Data per 09.30 WIB.',
              },
            ]}
          />
        }
        cards={
          <DepotCards day="Selasa 17 Nov">
            <KpiCard
              {...targetCard({
                question: Q.omzet,
                label: 'Omzet, Selasa 17 Nov',
                fmt: omzetFmt,
                value: 440_000,
                target: 900_000,
                showPct: true,
                pastLabel: 'Selasa lalu, 10 Nov',
                past: 862_745,
                trend: [97, 98, 95, 91, 88, 89, 93, 97, 98, 95, 91, 89, 62, 49].slice(-7).map((p) => p * 9_000),
                badge: dayBadge(true),
                extra: [{ label: 'Median depot sebanding', value: omzetFmt(980_000), note: '9 depot' }],
                source: `${SRC} (P-01, T-01). Data per 09.30 WIB.`,
              })}
            />
            <KpiCard
              {...targetCard({
                question: Q.galon,
                label: 'Galon, Selasa 17 Nov',
                fmt: galonFmt,
                value: 66,
                target: 136,
                showPct: true,
                pastLabel: 'Selasa lalu, 10 Nov',
                past: 131,
                badge: dayBadge(true),
                extra: [{ label: 'Median depot sebanding', value: galonFmt(158), note: '9 depot' }],
                source: `${SRC} (G-01, T-02). Data per 09.30 WIB.`,
              })}
            />
            <KpiCard
              {...depotCashCard({
                question: Q.kasDepot,
                label: 'Kas tunai, Selasa 17 Nov',
                cash: { recorded: 288_000, shortfall: 0 },
                explained: false,
                closed: true,
                trend: [288_000, 288_000, 288_000, 288_000, 288_000, 288_000, 288_000],
                lastWeek: { label: 'Selasa lalu, 10 Nov', cash: { recorded: 288_000, shortfall: 0 } },
                month: { shortfall: 0, events: 0, gaps: 0 },
                source: `${SRC} (U-04, U-05). Data per 09.30 WIB.`,
              })}
            />
            <KpiCard
              question={DQ.online}
              label="Pesanan online, Selasa 17 Nov"
              status={{ state: 'empty', reason: 'Layanan pesanan online depot ini dihentikan sejak 16 Nov 14.20 karena quality hold. Sumber: aplikasi ops, data per 09.30 WIB.' }}
            />
            <KpiCard
              question={DQ.profit}
              label="Laba, November 2026"
              status={{
                state: 'denied',
                role: 'HQ Operasional',
                title: 'Akses ditolak untuk peran HQ Operasional',
                reason: 'Laba depot waralaba hanya untuk Finance dan mitra pemilik. Permintaan akses dikirim ke Finance.',
                requestHref: '/minta-akses?untuk=money',
              }}
            />
          </DepotCards>
        }
        trend={
          <DepotTrendView
            points={[97, 98, 95, 91, 88, 89, 93, 97, 98, 95, 91, 89, 62, 49]}
            ticks={[
              { at: 0, label: '4 Nov' },
              { at: 7, label: '11 Nov' },
              { at: 13, label: '17 Nov' },
            ]}
            marker={{ at: 12, label: 'Quality hold, 16 Nov' }}
            last="49%, 17 Nov"
            summary="Persen target harian 4 s.d. 17 Nov: terendah 49%, tertinggi 98%, terakhir 49%. Pita target 90 sampai 110 persen."
            caption="Penjualan harian D09, 4 s.d. 17 Nov, persen target harian Rp0,90 jt."
          />
        }
        rank={<RankView model={{ ...RANK('depot-8'), notes: { 'depot-8': 'quality hold sejak 16 Nov' } }} source={`Sumber: ${SRC}, Selasa 17 Nov. Data per 09.30 WIB.`} />}
        stock={
          <DepotStockLabView
            lab={{
              rows: [
                { kind: 'coliform', date: '16 Nov', result: 'Gagal: coliform terdeteksi', fail: true, lab: '[NAMA LAB TERAKREDITASI]', due: '24 Nov' },
                { kind: 'fisik dan mikrobiologi', date: '24 Okt', result: 'Lolos', fail: false, lab: '[NAMA LAB TERAKREDITASI]', due: '23 Nov' },
                { kind: 'kimia', date: '24 Sep', result: 'Lolos', fail: false, lab: '[NAMA LAB TERAKREDITASI]', due: '23 Mar' },
              ],
              caption: 'Catatan uji lab HQ. Data per 09.30 WIB.',
            }}
            stock={{
              rows: [
                { item: 'Tutup galon', stock: '900 pcs', cover: '13 hari', low: false },
                { item: 'Segel', stock: '1.200 pcs', cover: '18 hari', low: false },
                { item: 'Galon deposit di gudang', stock: '48 galon', cover: 'tidak berlaku', low: false },
              ],
              caption: 'Gudang depot. Data per 09.30 WIB.',
            }}
          />
        }
        stopped={
          <StoppedView
            s={{
              since: '2026-11-16',
              reason: 'hold',
              people: 4,
              lost: 32,
              rows: [
                { label: 'Pelanggan rutin 01', ordersBefore: 1, before: 12, after: 0, lastOrderOn: '2026-11-14' },
                { label: 'Pelanggan rutin 02', ordersBefore: 1, before: 9, after: 0, lastOrderOn: '2026-11-15' },
                { label: 'Pelanggan rutin 03', ordersBefore: 1, before: 8, after: 2, lastOrderOn: '2026-11-17' },
                { label: 'Pelanggan rutin 04', ordersBefore: 1, before: 7, after: 0, lastOrderOn: '2026-11-13' },
              ],
            }}
            caption="Nama dan nomor hanya di HYDROMART. Riwayat pesanan depot ini, 4 minggu sebelum dan sesudah tanggal itu. Data per 09.30 WIB."
          />
        }
        ask={<AskView depot="depot-8" ready sample={ANSWER_DEPOT} />}
      />
    </Shell>
  );
}

/** Calon mitra (PDF pages 14 and 15): the live layout and views, with made-up view models. */
export function CalonMitraScreen({ navLabel }: { navLabel: string }) {
  return (
    <Shell title="Calon mitra" embedded sample now={KIT_NOW} path="/calon-mitra" flags={FLAGS} crm="full" role="HEAD_OFFICE" inbox={3} navLabel={navLabel}>
      <CalonMitraLayout
        head={<HeadView canAdd sentence="46 lead baru sejak 1 Nov. Bpk. Bambang Sutrisno boleh tanda tangan hari ini; Bpk. Agus Pranoto belum dikontak setelah 5 jam." />}
        counters={<CmCounters items={[{ value: 46, label: 'Lead baru bulan ini' }, { value: 1, label: 'Lewat SLA', warn: true }, { value: 3, label: 'Saran AI menunggu' }]} />}
        filters={null}
        sources={
          <SourcesView
            since="2026-11-01"
            today="2026-11-17"
            groups={[
              { group: 'Iklan', count: 18, perLead: 'Biaya per lead Rp142.000' },
              { group: 'WhatsApp', count: 11, perLead: 'Biaya per lead Rp0 (organik)' },
              { group: 'Referral (kode mitra)', count: 7, perLead: 'Biaya per lead Rp250.000' },
              { group: 'Riset B2B (badan usaha)', count: 6, perLead: 'Biaya per lead Rp85.000' },
              { group: 'Pameran', count: 4, perLead: 'Biaya per lead Rp1,9 jt' },
            ]}
          />
        }
        peluang={
          <PeluangView
            p={{
              ranked: [
                { code: '3201130', name: 'Cileungsi', galonPerDay: 2400, km: 7.8, leads: 1 },
                { code: '3216030', name: 'Cikarang Utara', galonPerDay: 2150, km: 9.4, leads: 2 },
                { code: '3216110', name: 'Setu', galonPerDay: 1900, km: 5.1, leads: 0 },
                { code: '3216100', name: 'Babelan', galonPerDay: 1750, km: 6.6, leads: 0 },
                { code: '3275070', name: 'Jatisampurna', galonPerDay: 1500, km: 3.9, leads: 0 },
                { code: '3216090', name: 'Cibitung', galonPerDay: 1350, km: 4.2, leads: 1 },
              ],
              waiting: [{ code: '3215010', name: 'Klari', galonPerDay: null, km: 14, leads: 1 }],
              source: 'Perkiraan model wilayah, data rumah tangga BPS, versi 17 Nov; perkiraan, bukan penjualan',
            }}
          />
        }
        onTime={<OnTimeView m={{ day: '2026-11-17', onTime: 5, of: 7, complete: true, lastWeek: { day: '2026-11-10', onTime: 4, of: 5 } }} />}
        board={<BoardView columns={CM_COLUMNS} action="/kit#layar" accept="/kit#layar" dismiss="/kit#layar" />}
        lost={<LostView rows={CM_LOST} />}
      />
    </Shell>
  );
}
