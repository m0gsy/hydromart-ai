// The kit's inbox screen with made-up data (the Ringkasan and Depot screens are in akrab-screens.tsx). Each is its
// own `@container`, so the gallery can show it at a desktop and at a phone width side by side.
import { ApprovalForm, ApprovalQueue, type QueueGroup, type RuleCheck } from '@/components/approval';
import { DenseTable, type Column } from '@/components/cards';
import { Chip } from '@/components/data-state';
import { Shell } from '@/components/shell';
import { Link } from '@/components/ui';
import { ClosingFrame, OpeningFrame, StepsFrame } from '@/components/video';

import { HREF } from './samples';

const SECTION = 'border-t border-ink pt-4';
export const KIT_NOW = Date.parse('2026-11-18T03:00:00Z');
export const FLAGS = { wa2: false, attribution: true, booking: false, upsell: false };

const QUEUE: QueueGroup[] = [
  {
    id: 'iklan',
    label: 'Iklan dan konten',
    items: [
      {
        title: 'Draft video franchise 15 detik',
        meta: 'v2 · Reels, TikTok, YouTube · Pemasaran · 18 Nov 08.45',
        status: { kind: 'attention', text: 'Menunggu Anda' },
        open: true,
      },
      {
        title: 'Draft iklan feed: Paket [NAMA PAKET 1]',
        meta: 'v1 · Instagram · Pemasaran · 17 Nov 15.20',
        status: { kind: 'plain', text: 'Revisi diminta 17 Nov' },
      },
    ],
    empty: { title: 'Iklan dan konten: tidak ada yang menunggu', body: 'Antrean kosong per 09.28 WIB.' },
  },
  {
    id: 'operasional',
    label: 'Operasional',
    items: [
      {
        title: 'Uji lab ulang jalur cepat, Depot Contoh 09',
        meta: 'Rp1,8 jt · HQ Operasional · 17 Nov 16.40',
        status: { kind: 'attention', text: 'Menunggu Anda' },
      },
      {
        title: 'Tutup galon darurat 6.000 pcs',
        meta: 'Rp2,1 jt · Purchasing · 18 Nov 08.10',
        status: { kind: 'attention', text: 'Menunggu Anda' },
      },
    ],
    empty: { title: 'Operasional: tidak ada yang menunggu', body: 'Antrean kosong per 09.28 WIB.' },
  },
  {
    id: 'keuangan',
    label: 'Keuangan',
    items: [],
    empty: {
      title: 'Keuangan: tidak ada yang menunggu',
      body: 'Antrean Keuangan kosong per 09.28 WIB. Ini bukan data yang hilang.',
    },
  },
];

const SOURCES: [Column, ...Column[]] = [
  { key: 'angka', label: 'Angka' },
  { key: 'nilai', label: 'Nilai di draft' },
  { key: 'sumber', label: 'Sumber' },
];

const CHECKS: RuleCheck[] = [
  { result: 'pass', text: 'Tanpa kata terlarang dari daftar aturan teks iklan', automatic: true },
  { result: 'pass', text: 'Tanpa janji imbal hasil atau hasil usaha', automatic: true },
  { result: 'pass', text: 'Tanpa testimoni, orang, atau depot buatan AI', automatic: true },
  { result: 'pass', text: 'Semua angka paket dari prospektus versi aktif', automatic: true },
  { result: 'pass', text: 'Label “Dibuat dengan AI” ada di 4 dari 4 frame', automatic: true },
  { result: 'pass', text: 'Subtitle di luar zona tombol aplikasi', automatic: true },
  { result: 'manual', text: 'Subtitle terbaca tanpa suara (tonton tanpa audio)' },
  { result: 'fail', text: 'Nama badan usaha dan nomor STPW di frame penutup: nomor STPW masih kosong', automatic: true },
];

/** Inbox persetujuan: the queue, and one AI-made video draft opened for a decision. */
export function InboxScreen({ navLabel }: { navLabel: string }) {
  return (
    <Shell title="Inbox" embedded sample now={KIT_NOW} path="/inbox" flags={FLAGS} crm="full" role="HEAD_OFFICE" inbox={4} navLabel={navLabel}>
      <div className="mt-6 grid gap-8 @min-[64rem]:grid-cols-[17rem_minmax(0,1fr)]">
        <div className="hidden flex-col gap-3 @min-[64rem]:flex">
          <h2 className="type-kicker text-label">Apa yang menunggu persetujuan Anda?</h2>
          <ApprovalQueue groups={QUEUE} label="Kategori persetujuan" />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <div className="flex flex-col gap-2">
            <p className="@min-[64rem]:hidden">
              <Link variant="action" href={HREF}>
                Semua persetujuan · 4 menunggu
              </Link>
            </p>
            <div className="flex flex-wrap gap-2">
              <Chip kind="attention">Menunggu Anda</Chip>
              <Chip kind="plain">Draft v2 · dibuat dengan AI</Chip>
            </div>
            <h1 className="type-h2 @min-[48rem]:type-display">Setujui draft video franchise 15 detik untuk Reels dan TikTok?</h1>
            <p className="type-caption text-text-2">
              Diajukan Tim Pemasaran, 18 Nov 08.45 WIB · rencana tayang 21 Nov · versi YouTube 16:9 ikut dalam paket
            </p>
          </div>
          <section className={`flex flex-col gap-3 ${SECTION}`}>
            <h2 className="type-h3">Seperti apa draftnya?</h2>
            <div className="grid grid-cols-2 gap-3 @min-[48rem]:grid-cols-[repeat(3,11rem)]">
              <figure className="flex flex-col gap-1">
                <OpeningFrame />
                <figcaption className="type-caption text-label">Frame 1 · 0 s.d. 4 dtk</figcaption>
              </figure>
              <figure className="hidden flex-col gap-1 @min-[48rem]:flex">
                <StepsFrame />
                <figcaption className="type-caption text-label">Frame 2 · 4 s.d. 11 dtk</figcaption>
              </figure>
              <figure className="flex flex-col gap-1">
                <ClosingFrame orientation="portrait" />
                <figcaption className="type-caption text-label">Frame 3 · 11 s.d. 15 dtk</figcaption>
              </figure>
            </div>
            <p>
              <Link variant="action" arrow href={HREF}>
                Buka storyboard lengkap dengan catatan gerak
              </Link>
            </p>
          </section>
          <section className={`flex flex-col gap-2 ${SECTION}`}>
            <h2 className="type-h3">Dari mana setiap angka di draft?</h2>
            <DenseTable
              columns={SOURCES}
              rows={[
                {
                  id: 'biaya',
                  cells: {
                    angka: <strong>Biaya paket di frame 2</strong>,
                    nilai: '[ANGKA PROSPEKTUS]',
                    sumber: 'Prospektus versi [VERSI PROSPEKTUS], hal. [HAL]',
                  },
                },
                {
                  id: '14',
                  cells: {
                    angka: <strong>“14 hari” di frame 2</strong>,
                    nilai: '14 hari',
                    sumber: 'Ketentuan penyerahan prospektus, prospektus versi [VERSI PROSPEKTUS] [KONFIRMASI DASAR HUKUM]',
                  },
                },
                {
                  id: 'tahap',
                  cells: {
                    angka: <strong>“Lima tahap” di frame 2</strong>,
                    nilai: '5 tahap',
                    sumber: 'Prospektus versi [VERSI PROSPEKTUS], bab cara kerja',
                  },
                },
              ]}
            />
            <p className="type-caption text-label">
              Versi prospektus di draft = versi aktif [VERSI PROSPEKTUS] · diperiksa 09.30 WIB
            </p>
          </section>
          <ApprovalForm checks={CHECKS} noteLabel="Catatan revisi untuk Pemasaran" note="Isi nomor STPW di frame penutup." />
          <p className="type-caption text-label">Isi draft dan antrean adalah data contoh.</p>
        </div>
      </div>
    </Shell>
  );
}

