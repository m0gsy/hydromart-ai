// AI-AK7b: the storyboard screen of the Desain Akrab (PDF page 18) with its made-up data, and the checklist of pages 11 and 12
// computed by the real rules over the same frames (so the kit shows what the pure functions say: 5 lolos, 2 cek manual, 1 belum lolos).
import { Chip } from '@/components/data-state';
import { Card } from '../ringkasan/views';
import { Storyboard } from '@/components/storyboard';
import { Shell } from '@/components/shell';
import { Link } from '@/components/ui';
import { withBriefRule } from '@/lib/content/rules';
import { parseFrames } from '@/lib/video/frames';
import { videoRuleChecks, type VideoRuleInput } from '@/lib/video/rules';

import { FLAGS, KIT_NOW } from './screens';
import { HREF } from './samples';

const SAMPLE_DURATION = 20;
const STEPS = ['Konsultasi', 'Survei lokasi', 'Prospektus diserahkan', 'Perjanjian dan pembangunan', 'Pelatihan dan buka'];
/** The PDF's three 9:16 frames (Reels, TikTok) and its one 16:9 frame (YouTube, its own 20 second cut). */
export const SAMPLE_FRAMES = parseFrames(
  [
    { n: 1, name: 'Pembuka', startSec: 0, endSec: 4, subtitle: 'Ingin punya depot air minum isi ulang di lingkungan Anda?', aspect: 'VERTICAL', screen: { headline: 'Depot air minum isi ulang, dekat rumah Anda' }, motion: ['0,0 s.d. 0,6 detik: garis gelombang biru dan hijau masuk dari kiri, ease-out', '0,4 s.d. 1,0 detik: tanda H tersusun dari dua batang', '1,0 detik: subtitle muncul utuh, tanpa efek ketik', '3,6 s.d. 4,0 detik: gelombang bergeser ke kiri sebagai transisi'] },
    { n: 2, name: 'Cara kerja waralaba', startSec: 4, endSec: 11, subtitle: 'Lima tahap. Prospektus Anda terima paling lambat 14 hari sebelum perjanjian.', aspect: 'VERTICAL', screen: { steps: STEPS, note: 'Biaya paket: [ANGKA PROSPEKTUS]' }, motion: ['4,0 detik: nomor 1 s.d. 5 muncul berurutan, jeda 0,3 detik', '6,0 s.d. 6,6 detik: angka 14 naik dari 0', '7,0 detik: baris biaya [ANGKA PROSPEKTUS] masuk tanpa animasi angka', 'Subtitle tetap di tempat selama frame'] },
    { n: 3, name: 'Penutup', startSec: 11, endSec: 15, subtitle: 'Jadwalkan konsultasi di depothydromart.id', aspect: 'VERTICAL', closing: true, motion: ['11,0 s.d. 11,4 detik: tombol Jadwalkan konsultasi naik 24 px dan muncul', '11,8 detik: alamat depothydromart.id dan Lanjut di WhatsApp muncul', 'Tombol diam 3 detik penuh agar sempat dibaca', 'Nama badan usaha dan nomor STPW tampil sejak awal frame'] },
    { n: 4, name: 'YouTube 16:9', startSec: 0, endSec: 20, subtitle: 'Lima tahap dari konsultasi sampai depot buka. Jadwalkan konsultasi di depothydromart.id', aspect: 'WIDE', screen: { headline: 'Dari konsultasi sampai depot buka', steps: STEPS }, motion: ['0,0 s.d. 0,6 detik: gelombang masuk dari kiri', '1,0 s.d. 2,5 detik: tahap 1 s.d. 5 muncul berurutan di kanan', '3,0 s.d. 3,6 detik: angka 14 naik dari 0', '16,0 detik: tombol ajakan muncul dan diam sampai akhir'] },
  ],
  SAMPLE_DURATION,
)!;

/** The rules' input for the sample: the registry has no STPW number yet (the PDF's failed rule). The title has no digit of its own to explain. */
export const SAMPLE_INPUT: VideoRuleInput = {
  title: 'Draft video franchise',
  body: SAMPLE_FRAMES.map((f) => f.subtitle).join(' '),
  visualBrief: withBriefRule('Hanya grafik dan tipografi.'),
  scheduledOn: '2026-11-20',
  topic: 'PROSES_KEMITRAAN',
  durationSec: SAMPLE_DURATION,
  shotList: 'Adegan 1: grafik dan tipografi saja.',
  onScreenText: 'Hydromart',
  frames: SAMPLE_FRAMES,
  cited: [{ id: '00000000-0000-4000-8000-000000000001', text: 'Prospektus diserahkan paling lambat 14 hari sebelum perjanjian.', status: 'APPROVED', validFrom: '2026-01-01', validTo: null }],
  stpw: null,
};
export const SAMPLE_CHECKS = videoRuleChecks(SAMPLE_INPUT);

/** Storyboard video (PDF page 18): the frames as cards in 9:16 and 16:9, with the timing bar and the motion notes. */
export function StoryboardScreen({ navLabel }: { navLabel: string }) {
  return (
    <Shell title="Konten" embedded sample now={KIT_NOW} path="/video" flags={FLAGS} crm="full" role="HEAD_OFFICE" inbox={4} navLabel={navLabel}>
      <div className="mt-4 flex flex-col gap-2">
        <h1 className="type-h2 @min-[48rem]:type-display">Storyboard video franchise 15 detik</h1>
        <p className="max-w-3xl text-text-2">Versi 2 untuk Reels, TikTok, dan YouTube. Dibuat agen Konten (templat); menunggu persetujuan karena nomor STPW di frame penutup masih kosong.</p>
        <div className="flex flex-wrap items-center gap-4">
          <Chip kind="waiting">Menunggu persetujuan</Chip>
          <Link variant="primary" arrow href={HREF}>
            Buka di inbox
          </Link>
        </div>
      </div>
      <div className="mt-6">
        <Card title="Aturan yang dipakai video ini">
          <ul className="list-disc pl-5">
          <li>Hanya grafik dan tipografi: tanpa orang, depot, atau testimoni buatan AI.</li>
          <li>Suara narasi buatan AI: saat mengunggah, nyalakan label AI bawaan platform (Instagram dan Facebook: label AI; TikTok: konten buatan AI).</li>
          <li>Subtitle besar, maksimal 2 baris, di dalam zona aman (garis putus-putus), di luar zona tombol aplikasi (arsir oranye).</li>
          <li>Angka paket hanya dari klaim prospektus yang disetujui; tanpa istilah kemitraan yang dilarang, passive income, atau janji pasti balik modal.</li>
          <li>Gerak hanya untuk memandu urutan baca; setiap teks diam cukup lama untuk dibaca.</li>
        </ul>
        </Card>
      </div>
      <div className="mt-6">
        <Storyboard frames={SAMPLE_FRAMES} durationSec={SAMPLE_DURATION} zones />
      </div>
      <p className="mt-6 type-caption text-label">Semua angka dan nama adalah data contoh.</p>
    </Shell>
  );
}
