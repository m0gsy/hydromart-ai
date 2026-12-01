// The kit's Ringkasan and Depot screens (Desain Akrab pages 7 to 10) with the PDF's own numbers. They are drawn by the
// same views and the same card builders as the live pages (app/ringkasan/*): only the view models are made up here.
import { AiAnswer, Ref } from '@/components/ai';
import { KpiCard } from '@/components/cards';
import { Shell } from '@/components/shell';
import { change } from '@/lib/read/format';
import { rupiahKira } from '@/lib/read/format';
import { depotSentence, networkSentence, rankVsTarget, type VsTarget } from '@/lib/ringkasan/model';

import { cashCard, galonFmt, omzetFmt, pesananFmt, targetCard } from '../ringkasan/cards';
import { AlertsView, AskView, Counters, DataBar, DecisionsView, DepotHeader, RankView, Sentence, SECTION, TodayView, type AlertRow, type DecisionRow } from '../ringkasan/views';
import { FLAGS, KIT_NOW } from './screens';
import { HREF } from './samples';

const SRC = 'Aplikasi Ops HYDROMART';

// Nine depots, each with a daily target of Rp1,00 jt (a month of 31 days: 31 jt), doing the PDF's percentages.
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
const TARGET = new Map(PCT.map(([, p], i) => [`depot-${i}`, p === null ? null : 31_000_000] as [string, number | null]));
const RANK = (current?: string) => ({ ...rankVsTarget(DEPOTS, ACTUAL, TARGET, '2026-11-17'), current });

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

const ALERTS: AlertRow[] = [
  {
    key: 'selisih',
    title: 'Selisih kas Rp150.000 di Depot Contoh 06 belum dijelaskan',
    body: 'Periode 2026-11-17. Prioritas tinggi.',
    source: 'Sumber: tanda Keuangan, dibuka 18 Nov 07.55 WIB',
    action: { label: 'Buka di Inbox', href: HREF },
  },
  {
    key: 'menunggu',
    title: 'Pembayaran menunggu 8 hari atau lebih',
    body: 'Periode 2026-11. Prioritas sedang.',
    source: 'Sumber: tanda Keuangan, dibuka 18 Nov 06.00 WIB',
    action: { label: 'Buka di Inbox', href: HREF },
  },
];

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
      <h1 className="type-display mt-4">Ringkasan jaringan depot</h1>
      <Sentence sentence={networkSentence(9_430_000, NETWORK, 9)} />
      <DataBar stale={false} label="Data per 09.30 WIB, Rabu, 18 Nov 2026" />
      <Counters items={[{ value: 3, label: 'Perlu keputusan' }, { value: 2, label: 'Peringatan' }]} />
      <div className="mt-6 grid gap-8 @min-[64rem]:grid-cols-2">
        <DecisionsView title="Apa yang perlu Anda putuskan?" rows={DECISIONS} />
        <AlertsView title="Apa yang perlu ditindaklanjuti?" rows={ALERTS} />
      </div>
      <div className="mt-8">
        <TodayView title="Bagaimana penjualan hari ini sampai 09.30?" model={{ omzet: omzetFmt(1_660_000), orders: '252 transaksi', at: '09.30 WIB' }} />
      </div>
      <section className={`mt-8 ${SECTION}`}>
        <h2 className="type-h2">Apakah depot mencapai target kemarin?</h2>
        <p className="type-caption mt-1 text-text-2">Selasa 17 Nov. Target harian = target bulanan dibagi jumlah hari bulan itu.</p>
        <div className="mt-4 grid gap-6 @min-[48rem]:grid-cols-2 @min-[80rem]:grid-cols-5">
          <KpiCard
            {...targetCard({
              question: 'Apakah omzet kemarin mencapai target?',
              label: 'Omzet, Selasa 17 Nov',
              fmt: omzetFmt,
              value: 9_430_000,
              target: 9_500_000,
              pastLabel: 'Selasa lalu, 10 Nov',
              past: 8_920_000,
              trend: [9_100_000, 9_300_000, 9_000_000, 9_600_000, 9_200_000, 9_900_000, 9_430_000],
              source: `${SRC} (P-01, T-01). Data per 09.30 WIB.`,
            })}
          />
          <KpiCard
            {...targetCard({
              question: 'Berapa pesanan kemarin?',
              label: 'Pesanan, Selasa 17 Nov',
              fmt: pesananFmt,
              value: 386,
              target: 400,
              pastLabel: 'Selasa lalu, 10 Nov',
              past: 371,
              extra: [{ label: 'Median depot', value: '42 pesanan per depot' }],
              source: `${SRC} (P-04, T-03). Data per 09.30 WIB.`,
            })}
          />
          <KpiCard
            {...targetCard({
              question: 'Berapa galon terisi kemarin?',
              label: 'Galon, Selasa 17 Nov',
              fmt: galonFmt,
              value: 1428,
              target: 1440,
              pastLabel: 'Selasa lalu, 10 Nov',
              past: 1351,
              extra: [{ label: '17 Nov 2025, depot sebanding', value: galonFmt(1302), note: change(1428, 1302) ?? undefined }],
              source: `${SRC} (G-01, T-02). Data per 09.30 WIB.`,
            })}
          />
          <KpiCard
            {...targetCard({
              question: 'Berapa pelanggan baru bulan lalu?',
              label: 'Pelanggan baru, Oktober 2026',
              fmt: (n) => `${n} orang`,
              value: 21,
              target: 25,
              source: `${SRC} (C-01, T-04), Oktober 2026. Data per 09.30 WIB.`,
            })}
          />
          <KpiCard
            {...cashCard({
              question: 'Apakah kas tunai kemarin sudah disetor penuh?',
              label: 'Kas tunai, Selasa 17 Nov',
              cash: { recorded: 6_120_000, shortfall: 150_000 },
              shortDepots: 1,
              explained: true,
              trend: [0, 0, 80_000, 0, 0, 120_000, 150_000],
              source: `${SRC} (U-04, U-05). Data per 09.30 WIB.`,
            })}
          />
        </div>
      </section>
      <section className={`mt-8 ${SECTION}`}>
        <h2 className="type-h2">Depot mana yang di atas dan di bawah target?</h2>
        <div className="mt-4">
          <RankView model={RANK()} source={`Sumber: ${SRC}, Selasa 17 Nov. Data per 09.30 WIB.`} />
        </div>
      </section>
      <section className={`mt-8 ${SECTION}`}>
        <h2 className="type-h2">Apa jawaban AI untuk pertanyaan Anda?</h2>
        <div className="mt-3 flex flex-col gap-4">{ANSWER}</div>
      </section>
      <AskView title="Tanya AI dalam keadaan mati" ready={false} />
    </Shell>
  );
}

/** Depot (PDF pages 9 and 10). */
export function DepotScreen({ navLabel }: { navLabel: string }) {
  return (
    <Shell title="Depot" embedded sample now={KIT_NOW} path="/depot/contoh" flags={FLAGS} crm="full" role="HEAD_OFFICE" inbox={3} navLabel={navLabel} back={{ href: '/', label: 'Ringkasan' }}>
      <p className="mt-4">Ringkasan / Depot Contoh 09</p>
      <DepotHeader name="Depot Contoh 09" code="D09" holdSince="16 Nov" />
      <Sentence sentence={depotSentence(440_000, { actual: 440_000, target: 900_000, pct: (440_000 / 900_000) * 100, used: 1, of: 1 })} />
      <div className="mt-6">
        <DecisionsView title="Apa yang perlu Anda putuskan untuk depot ini?" rows={DECISIONS.slice(0, 1)} />
      </div>
      <section className={`mt-8 ${SECTION}`}>
        <h2 className="type-h2">Apakah depot ini mencapai target kemarin?</h2>
        <div className="mt-4 grid gap-6 @min-[48rem]:grid-cols-3">
          <KpiCard
            {...targetCard({
              question: 'Apakah omzet kemarin mencapai target?',
              label: 'Omzet, Selasa 17 Nov',
              fmt: omzetFmt,
              value: 440_000,
              target: 900_000,
              showPct: true,
              pastLabel: 'Selasa lalu, 10 Nov',
              past: 862_745,
              extra: [{ label: 'Median depot sebanding', value: omzetFmt(980_000), note: '9 depot' }],
              source: `${SRC} (P-01, T-01). Data per 09.30 WIB.`,
            })}
          />
          <KpiCard
            {...targetCard({
              question: 'Berapa galon terisi kemarin?',
              label: 'Galon, Selasa 17 Nov',
              fmt: galonFmt,
              value: 66,
              target: 136,
              showPct: true,
              pastLabel: 'Selasa lalu, 10 Nov',
              past: 131,
              extra: [{ label: 'Median depot sebanding', value: galonFmt(158), note: '9 depot' }],
              source: `${SRC} (G-01, T-02). Data per 09.30 WIB.`,
            })}
          />
          <KpiCard
            {...cashCard({
              question: 'Apakah kas kemarin disetor penuh?',
              label: 'Kas tunai, Selasa 17 Nov',
              cash: { recorded: 288_000, shortfall: 0 },
              explained: false,
              source: `${SRC} (U-04, U-05). Data per 09.30 WIB.`,
            })}
          />
        </div>
      </section>
      <section className={`mt-8 ${SECTION}`}>
        <h2 className="type-h2">Di mana posisi depot ini di jaringan?</h2>
        <div className="mt-4">
          <RankView model={RANK('depot-8')} source={`Sumber: ${SRC}, Selasa 17 Nov. Data per 09.30 WIB.`} />
        </div>
      </section>
      <section className={`mt-8 ${SECTION}`}>
        <h2 className="type-h2">Apa jawaban AI tentang depot ini?</h2>
        <div className="mt-3">{ANSWER}</div>
      </section>
    </Shell>
  );
}
