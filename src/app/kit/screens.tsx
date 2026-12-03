// The kit's inbox screen with made-up data (the Ringkasan and Depot screens are in akrab-screens.tsx). Each is its
// own `@container`, so the gallery can show it at a desktop and at a phone width side by side.
import { ApprovalForm, type RuleCheck } from '@/components/approval';
import { Chip } from '@/components/data-state';
import { RevisionNote } from '@/components/revision';
import { Shell } from '@/components/shell';
import { Link } from '@/components/ui';
import { ClosingFrame, OpeningFrame, StepsFrame } from '@/components/video';

import { BackToList, DetailHead, FigureTable, InboxHeader, InboxList, InboxTabs, Section, type FigureRow, type ListRow } from '../inbox/view';
import { HREF } from './samples';

export const KIT_NOW = Date.parse('2026-11-18T03:00:00Z');
export const FLAGS = { wa2: false, attribution: true, booking: false, upsell: false };

const CHECKS: RuleCheck[] = [
  { result: 'pass', text: 'Tanpa kata terlarang dari daftar aturan teks iklan', automatic: true },
  { result: 'pass', text: 'Tanpa janji imbal hasil atau hasil usaha', automatic: true },
  { result: 'pass', text: 'Tanpa testimoni, orang, atau depot buatan AI', automatic: true },
  { result: 'pass', text: 'Semua angka paket dari prospektus versi aktif', automatic: true },
  { result: 'pass', text: 'Label “Dibuat dengan AI” ada di 4 dari 4 frame', automatic: true },
  { result: 'pass', text: 'Subtitle di luar zona tombol aplikasi', automatic: true },
  { result: 'manual', text: 'Subtitle terbaca tanpa suara (tonton tanpa audio)' },
  { result: 'fail', text: 'Nama PT Indowater Air Minum dan nomor STPW di frame penutup: nomor STPW masih kosong', automatic: true },
];

const LIST: ListRow[] = [
  { key: 'video', title: 'Draft video franchise 15 detik', meta: 'v2, Reels, TikTok, YouTube, Pemasaran, 18 Nov 08.45', chip: { kind: 'attention', text: 'Menunggu Anda' }, href: HREF, current: true },
  { key: 'iklan', title: 'Draft iklan feed: Paket [NAMA PAKET 1]', meta: 'v1, Instagram, Pemasaran, 17 Nov 15.20', chip: { kind: 'waiting', text: 'Revisi diminta 17 Nov' }, href: HREF, current: false },
  { key: 'uji', title: 'Uji lab ulang jalur cepat, Depot Mustika Jaya', meta: 'Rp1,8 jt, HQ Operasional, 17 Nov 16.40', chip: { kind: 'attention', text: 'Menunggu Anda' }, href: HREF, current: false },
  { key: 'galon', title: 'Tutup galon darurat 6.000 pcs', meta: 'Rp2,1 jt, Purchasing, 18 Nov 08.10', chip: { kind: 'attention', text: 'Menunggu Anda' }, href: HREF, current: false },
];

const FIGURES: FigureRow[] = [
  { id: 'biaya', angka: 'Biaya paket di frame 2', nilai: '[ANGKA PROSPEKTUS]', sumber: 'Prospektus versi [VERSI PROSPEKTUS], hal. [HAL]' },
  { id: '14', angka: '“14 hari” di frame 2', nilai: '14 hari', sumber: 'Ketentuan penyerahan prospektus, prospektus versi [VERSI PROSPEKTUS] [KONFIRMASI DASAR HUKUM]' },
  { id: 'tahap', angka: '“Lima tahap” di frame 2', nilai: '5 tahap', sumber: 'Prospektus versi [VERSI PROSPEKTUS], bab cara kerja' },
];

/** Inbox persetujuan (PDF pages 11 and 12): the list, and one AI-made video draft opened for a decision. Drawn by the components of /inbox. */
export function InboxScreen({ navLabel }: { navLabel: string }) {
  return (
    <Shell title="Inbox" embedded sample now={KIT_NOW} path="/inbox" flags={FLAGS} crm="full" role="HEAD_OFFICE" inbox={4} navLabel={navLabel}>
      <InboxHeader line="3 permintaan menunggu Anda. Yang tertua dari 17 Nov 16.40." at="09.30 WIB" />
      <div className="mt-4 grid gap-6 @min-[64rem]:grid-cols-[22rem_minmax(0,1fr)]">
        <div className="hidden min-w-0 flex-col gap-3 @min-[64rem]:flex">
          <InboxTabs tab="saya" mine={3} all={4} hrefs={{ saya: HREF, semua: HREF }} label={`Saring permintaan, ${navLabel}`} />
          <InboxList rows={LIST} label="Permintaan persetujuan" />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <BackToList count={4} href={HREF} />
          <DetailHead
            chips={
              <>
                <Chip kind="attention">Menunggu Anda</Chip>
                <Chip kind="plain">Data contoh</Chip>
              </>
            }
            question="Setujui draft video franchise 15 detik?"
            meta="v2, Reels, TikTok, YouTube, Pemasaran, 18 Nov 08.45. Dibuat agen Konten dengan alat video AI; atasan Rina (Pemasaran)."
          />
          <Section question="Seperti apa videonya?">
            <div className="grid grid-cols-2 gap-3 @min-[48rem]:grid-cols-[repeat(3,11rem)]">
              <figure className="flex flex-col gap-1">
                <OpeningFrame />
                <figcaption className="type-caption text-label">Pembuka</figcaption>
              </figure>
              <figure className="hidden flex-col gap-1 @min-[48rem]:flex">
                <StepsFrame />
                <figcaption className="type-caption text-label">Cara kerja waralaba</figcaption>
              </figure>
              <figure className="flex flex-col gap-1">
                <ClosingFrame orientation="portrait" />
                <figcaption className="type-caption text-label">Penutup</figcaption>
              </figure>
            </div>
            <p>
              <Link variant="action" arrow href={HREF}>
                Buka storyboard lengkap
              </Link>
            </p>
          </Section>
          <Section question="Dari mana angka di video ini?">
            <FigureTable rows={FIGURES} />
          </Section>
          <ApprovalForm
            checks={CHECKS}
            noteLabel="Catatan untuk revisi"
            note="Tambahkan nomor STPW di frame penutup."
            dataAt="09.30 WIB"
            hint="Nomor STPW di frame penutup masih kosong. Isi nomornya lalu minta agen Konten membuat versi 3."
          />
          <Section question="Bagaimana item yang diminta revisi tampil?">
            <p className="type-label text-ink">Draft iklan feed: Paket [NAMA PAKET 1], v1</p>
            <RevisionNote version={1} note="Tambahkan nomor STPW di frame penutup." ruleText="Angka dari klaim" next={{ href: HREF, version: 2 }} />
            <p className="type-label text-ink">Draft iklan feed: Paket [NAMA PAKET 1], v2</p>
            <RevisionNote version={2} previous={{ href: HREF, version: 1, note: 'Tambahkan nomor STPW di frame penutup.' }} />
          </Section>
          <p className="type-caption text-label">Semua angka dan nama adalah data contoh.</p>
        </div>
      </div>
    </Shell>
  );
}
