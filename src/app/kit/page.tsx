import type { Metadata } from 'next';

import { Chip, DOMAIN_CHIPS, STATES, STATUS_CHIPS } from '@/components/data-state';
import { Shell } from '@/components/shell';
import { Link } from '@/components/ui';
import { ClosingFrame, Subtitle, WideFrame } from '@/components/video';
import tokens from '@/styles/hydromart-tokens.json';

import { Identitas } from './identitas';
import { Leads, Regions, Suggestions } from './ai-samples';
import { DATA_ROWS, type KitRow } from './samples';
import { CalonMitraScreen, DepotScreen, RingkasanScreen } from './akrab-screens';
import { InboxScreen } from './screens';
import { StoryboardScreen } from './storyboard-sample';
import { AgentScreen, BriefingScreen, TimListScreen } from './tim-ai-screens';

// AI-6: the kit in code, in the look Desain Akrab. Public on purpose: it reads no session and no data, only the
// made-up examples in this folder, so it is prerendered at build time. The whole app is
// noindex (src/app/layout.tsx), this page included.
export const metadata: Metadata = { title: 'Kit desain' };

// The page is prerendered at build time, so what the env switches on is not known here: the kit's shell shows the base tabs.
const NO_FLAGS_ENV = { wa2: false, attribution: false, booking: false, upsell: false, video: true, gbp: true, invoices: true };

const DEFINITIONS: [string, string][] = [
  ['Memuat', 'data sedang diambil, tampil kerangka statis tanpa animasi.'],
  ['Kosong', 'belum ada data, ditulis dengan alasan dan tidak pernah sebagai 0.'],
  ['Basi', 'data lebih tua dari 15 menit, angka tetap tampil dengan jamnya.'],
  ['Belum lengkap', 'hari belum tutup atau ada sumber yang bolong.'],
  ['Disembunyikan', 'data ada tetapi ditutup demi privasi untuk peran ini.'],
  ['Ditolak', 'peran ini tidak punya akses; ada tombol minta akses.'],
];

const RULES = [
  'Judul widget selalu pertanyaan bisnis.',
  'Setiap angka: satuan, periode, pembanding, sumber, data per.',
  'Hari belum tutup ditulis “belum lengkap”, tidak pernah 0.',
  'Warna yang harus dibedakan juga beda terang; biru dan oranye, bukan merah dan hijau.',
  'Tanpa kapital semua; penanda pakai huruf sans semitebal.',
  'Tanpa bayangan, gradien, atau aksen garis kiri; radius 12 px.',
  'Target sentuh minimal 48 px; tabel jadi kartu di bawah 640 px.',
  'Saran AI selalu berlabel “bukan keputusan”; keputusan tetap pada orang.',
];

// One literal class per type token, so Tailwind finds every one of them.
const TYPE: Record<keyof typeof tokens.type, string> = {
  display: 'type-display',
  'h2-question': 'type-h2',
  h3: 'type-h3',
  kpi: 'type-kpi',
  kicker: 'type-kicker',
  body: 'type-body',
  table: 'type-table',
  label: 'type-label',
  caption: 'type-caption',
};

const SUBTITLE_RULES = [
  'Huruf Plus Jakarta Sans tebal 800, 56 px pada frame 1080×1920 (setara 17 px pada pratinjau 270 px).',
  'Kotak tinta 86% di belakang teks, sudut 24 px; teks putih, kontras di atas 12:1.',
  'Maksimal 2 baris, sekitar 32 karakter per baris; rata tengah.',
  'Di dalam zona aman (garis biru): 6% dari sisi, 18% dari bawah; tidak menabrak zona tombol aplikasi (arsir oranye).',
  'Muncul utuh tanpa efek ketik; tetap di tempat selama frame.',
  'Tanpa label di frame: suara narasi buatan AI, jadi label AI bawaan platform dinyalakan saat mengunggah.',
];

const CLOSING_RULES = [
  'Logo mendatar, alamat depothydromart.id, tombol Jadwalkan konsultasi, lalu Lanjut di WhatsApp.',
  'Nama PT Indowater Air Minum dan nomor STPW wajib tampil sejak awal frame.',
  'Tombol diam minimal 3 detik.',
];

function Row({ row }: { row: KitRow }) {
  const [normal, ...others] = STATES;
  return (
    <article data-kit-component={row.name} className="min-w-0 rounded-hm bg-paper p-4 @min-[48rem]:p-6">
      <h3 className="type-h2">{row.name}</h3>
      <p className="text-text-2">{row.description}</p>
      <div className="mt-4 grid min-w-0 grid-cols-1 gap-6 @min-[64rem]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        {normal ? (
          <figure data-state={normal.id} className="flex min-w-0 flex-col gap-2">
            <figcaption className="type-kicker text-label">{normal.name}</figcaption>
            {row.cells[normal.id]}
          </figure>
        ) : null}
        <div className="min-w-0">
          <p className="type-kicker mb-2 text-label">Keadaan lain</p>
          <div className="grid min-w-0 grid-cols-1 gap-4 @min-[48rem]:grid-cols-2">
            {others.map((s) => (
              <figure key={s.id} data-state={s.id} className="flex min-w-0 flex-col gap-2">
                <figcaption className="type-kicker text-label">{s.name}</figcaption>
                {row.cells[s.id]}
              </figure>
            ))}
          </div>
        </div>
      </div>
    </article>
  );
}

/** A screen at a fixed width; it scrolls sideways where the window is narrower. */
function Preview({ label, phone = false, children }: { label: string; phone?: boolean; children: React.ReactNode }) {
  return (
    // A 1440 px desktop preview is unreadable on a phone: phones get the 390 px previews only.
    <figure className={`${phone ? 'flex' : 'hidden min-[64rem]:flex'} min-w-0 max-w-full flex-col gap-2`}>
      <figcaption className="type-kicker text-label">{label}</figcaption>
      <div
        role="region"
        aria-label={label}
        tabIndex={0}
        className="w-fit max-w-full overflow-x-auto border border-ink outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-data"
      >
        <div className={phone ? 'w-[390px]' : 'w-[1440px]'}>{children}</div>
      </div>
    </figure>
  );
}

export default function KitPage() {
  return (
    <Shell title="Kit desain" sample now={Date.parse('2026-11-18T03:00:00Z')} path="/kit" flags={NO_FLAGS_ENV}>
    <div className="@container mx-auto flex w-full min-w-0 max-w-[100rem] flex-col gap-12 py-4 break-words">
      <header className="flex flex-col gap-3">
        <p className="type-kicker text-label">HYDROMART AI Company</p>
        <h1 className="type-h2 @min-[48rem]:type-display">Desain Akrab: web internal, CRM calon mitra, tim agen AI, dan depothydromart.id</h1>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Chip kind="plain">Contoh tampilan, data rekaan</Chip>
          <span>
            Semua nama, depot, wilayah, dan angka di halaman ini rekaan. Tombol dan tautan contoh belum tersambung ke data.
          </span>
        </p>
        <nav aria-label="Isi kit">
          <ul className="flex flex-wrap gap-x-6">
            {[
              ['#logo', 'Logo, warna, huruf, ikon'],
              ['#keadaan', 'Tujuh keadaan'],
              ['#token', 'Token'],
              ['#komponen-data', 'Komponen data'],
              ['#komponen-ai', 'Komponen AI, wilayah, dan video'],
              ['#layar', 'Layar kunci'],
            ].map(([href, label]) => (
              <li key={href}>
                <Link variant="action" href={href}>
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </header>

      <Identitas />

      <section id="keadaan" className="grid min-w-0 grid-cols-1 gap-8 border-t border-ink pt-4 @min-[64rem]:grid-cols-2">
        <div>
          <h2 className="type-h2">Tujuh keadaan</h2>
          <p className="mt-2">Setiap komponen data tampil dalam tujuh keadaan: Normal dan enam berikut.</p>
          <dl className="mt-3 flex flex-col gap-2">
            {DEFINITIONS.map(([name, text]) => (
              <div key={name}>
                <dt className="inline font-semibold">{name}</dt>
                <dd className="inline"> = {text}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div>
          <h2 className="type-h2">Aturan yang dibawa kit</h2>
          <ul className="mt-3 list-disc pl-5">
            {RULES.map((rule) => (
              <li key={rule}>{rule}</li>
            ))}
          </ul>
        </div>
      </section>

      <section id="token" className="flex flex-col gap-6 border-t border-ink pt-4">
        <h2 className="type-h2">Token</h2>
        <p>
          Dari src/styles/hydromart-tokens.json, palet tunggal tampilan Desain Akrab. Warnanya ada di “Warna apa untuk apa?”;
          di sini deret heat grid dan ukuran huruf.
        </p>
        <div>
          <p className="type-label">Sekuensial heat grid, seq.1 s.d. seq.7</p>
          <div aria-hidden="true" className="mt-2 flex">
            {tokens.sequential.map((hex) => (
              <span key={hex} className="h-6 flex-1" style={{ background: hex }} />
            ))}
          </div>
        </div>
        <ul className="flex flex-col divide-y divide-rule border-y border-rule">
          {Object.entries(tokens.type).map(([name, t]) => (
            <li key={name} className="grid gap-2 py-3 @min-[48rem]:grid-cols-[14rem_1fr]">
              <span className="type-caption text-label">
                type.{name} · {t.size_px}/{t.line_height} · {t.weight}
              </span>
              <span className={TYPE[name as keyof typeof TYPE]}>{t.use} · Rp9,43 jt · 1.428 galon</span>
            </li>
          ))}
        </ul>
      </section>

      <section id="chip" data-kit-chips className="flex min-w-0 flex-col gap-4 border-t border-ink pt-4">
        <h2 className="type-h2">Chip status</h2>
        <p>Bentuk pil penuh, selalu ikon dan teks, 14 px tebal 600. Atas: 12 chip status. Bawah: chip yang dipakai CRM, persetujuan, dan tim AI.</p>
        <ul aria-label="Dua belas chip status" className="flex flex-wrap gap-2">
          {STATUS_CHIPS.map(([kind, text]) => (
            <li key={text} className="max-w-full">
              <Chip kind={kind}>{text}</Chip>
            </li>
          ))}
        </ul>
        <ul aria-label="Chip domain" className="flex flex-wrap gap-2">
          {DOMAIN_CHIPS.map(([kind, text]) => (
            <li key={text} className="max-w-full">
              <Chip kind={kind}>{text}</Chip>
            </li>
          ))}
        </ul>
      </section>

      <section id="komponen-data" className="flex flex-col gap-8 border-t border-ink pt-4">
        <h2 className="type-h2">Komponen data dalam tujuh keadaan</h2>
        {DATA_ROWS.map((row) => (
          <Row key={row.name} row={row} />
        ))}
      </section>

      <section id="komponen-ai" className="flex min-w-0 flex-col gap-8 border-t border-ink pt-4">
        <h2 className="type-h2">Komponen AI, wilayah, dan video</h2>
        <p>AI pencari mitra memberi skor dan saran. Saran selalu berlabel “bukan keputusan” dan butuh Terima atau Abaikan dari manusia.</p>
        <article id="lead" className="min-w-0 rounded-hm bg-paper p-4 @min-[48rem]:p-6">
          <h3 className="type-h2">Kartu skor lead</h3>
          <div className="mt-4">
            <Leads />
          </div>
        </article>
        <article id="saran" className="min-w-0 rounded-hm bg-paper p-4 @min-[48rem]:p-6">
          <h3 className="type-h2">Kartu saran AI</h3>
          <div className="mt-4">
            <Suggestions />
          </div>
        </article>
        <div className="grid min-w-0 grid-cols-1 gap-6 @min-[64rem]:grid-cols-2">
          <article id="wilayah" className="min-w-0 rounded-hm bg-paper p-4 @min-[48rem]:p-6">
            <h3 className="type-h2">Daftar wilayah peluang</h3>
            <p className="mt-1 mb-4 text-text-2">Perkiraan permintaan galon, bukan penjualan. Kecamatan dengan permintaan tinggi dan jauh dari depot di atas.</p>
            <Regions />
          </article>
          <article id="subtitle" className="min-w-0 rounded-hm bg-paper p-4 @min-[48rem]:p-6">
            <h3 className="type-h2">Gaya subtitle video</h3>
            <figure className="mt-4 flex w-full max-w-[17rem] flex-col gap-2">
              <ClosingFrame orientation="portrait" zones stpw="STPW [NOMOR STPW]" />
              <figcaption className="type-caption text-label">Pratinjau 270 px: garis biru = zona aman, arsir oranye = zona tombol aplikasi</figcaption>
            </figure>
            <div className="mt-4 rounded-control bg-surface p-4 text-[17px]">
              <Subtitle>Lima tahap. Prospektus Anda terima paling lambat 14 hari sebelum perjanjian.</Subtitle>
            </div>
            <ul className="mt-4 list-disc pl-5">
              {SUBTITLE_RULES.map((rule) => (
                <li key={rule}>{rule}</li>
              ))}
            </ul>
          </article>
        </div>
        <article id="penutup" className="min-w-0 rounded-hm bg-paper p-4 @min-[48rem]:p-6">
          <h3 className="type-h2">Frame penutup video</h3>
          <div className="mt-4 grid min-w-0 grid-cols-1 gap-6 @min-[48rem]:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
            <figure className="flex min-w-0 flex-col gap-2">
              <ClosingFrame orientation="portrait" stpw="STPW [NOMOR STPW]" />
              <figcaption className="type-caption text-label">1080×1920 dengan nomor STPW</figcaption>
            </figure>
            <div className="flex min-w-0 flex-col gap-3">
              <ul className="list-disc pl-5">
                {CLOSING_RULES.map((rule) => (
                  <li key={rule}>{rule}</li>
                ))}
              </ul>
              <Chip kind="failed">Contoh ini belum lolos: nomor STPW kosong</Chip>
              <figure className="flex w-full max-w-[17rem] flex-col gap-2">
                <ClosingFrame orientation="portrait" />
                <figcaption className="type-caption text-label">Contoh yang belum lolos: nomor STPW kosong</figcaption>
              </figure>
            </div>
          </div>
        </article>
        <article id="frame-169" className="min-w-0 rounded-hm bg-paper p-4 @min-[48rem]:p-6">
          <h3 className="type-h2">Frame 16:9</h3>
          <figure className="mt-4 flex w-full max-w-[40rem] flex-col gap-2">
            <WideFrame />
            <figcaption className="type-caption text-label">1920×1080: Dari konsultasi sampai depot buka</figcaption>
          </figure>
        </article>
      </section>

      <section id="layar" className="flex flex-col gap-6 border-t border-ink pt-4">
        <h2 className="type-h2">Layar kunci</h2>
        <p>Ringkasan, halaman depot, dan inbox persetujuan, masing-masing selebar desktop (1440 px) dan ponsel (390 px).</p>
        <h3 className="type-h3">Ringkasan</h3>
        <Preview label="Ringkasan, desktop 1440 px">
          <RingkasanScreen navLabel="Contoh navigasi, ringkasan desktop" />
        </Preview>
        <Preview label="Ringkasan, ponsel 390 px" phone>
          <RingkasanScreen navLabel="Contoh navigasi, ringkasan ponsel" />
        </Preview>
        <h3 className="type-h3">Halaman depot</h3>
        <Preview label="Halaman depot, desktop 1440 px">
          <DepotScreen navLabel="Contoh navigasi, halaman depot desktop" />
        </Preview>
        <Preview label="Halaman depot, ponsel 390 px" phone>
          <DepotScreen navLabel="Contoh navigasi, halaman depot ponsel" />
        </Preview>
        <h3 className="type-h3">Inbox persetujuan</h3>
        <Preview label="Calon mitra, desktop 1440 px">
          <CalonMitraScreen navLabel="Contoh navigasi, calon mitra desktop" />
        </Preview>
        <Preview label="Calon mitra, ponsel 390 px" phone>
          <CalonMitraScreen navLabel="Contoh navigasi, calon mitra ponsel" />
        </Preview>

        <Preview label="Inbox persetujuan, desktop 1440 px">
          <InboxScreen navLabel="Contoh navigasi, inbox desktop" />
        </Preview>
        <Preview label="Inbox persetujuan, ponsel 390 px" phone>
          <InboxScreen navLabel="Contoh navigasi, inbox ponsel" />
        </Preview>
        <h3 className="type-h3">Storyboard video</h3>
        <Preview label="Storyboard video, desktop 1440 px">
          <StoryboardScreen navLabel="Contoh navigasi, storyboard desktop" />
        </Preview>
        <Preview label="Storyboard video, ponsel 390 px" phone>
          <StoryboardScreen navLabel="Contoh navigasi, storyboard ponsel" />
        </Preview>
        <h3 className="type-h3">Briefing pagi</h3>
        <Preview label="Briefing pagi, desktop 1440 px">
          <BriefingScreen navLabel="Contoh navigasi, briefing desktop" />
        </Preview>
        <Preview label="Briefing pagi, ponsel 390 px" phone>
          <BriefingScreen navLabel="Contoh navigasi, briefing ponsel" />
        </Preview>
        <h3 className="type-h3">Tim agen AI</h3>
        <Preview label="Tim agen AI, desktop 1440 px">
          <TimListScreen navLabel="Contoh navigasi, tim agen desktop" />
        </Preview>
        <Preview label="Tim agen AI, ponsel 390 px" phone>
          <TimListScreen navLabel="Contoh navigasi, tim agen ponsel" />
        </Preview>
        <h3 className="type-h3">Detail agen</h3>
        <Preview label="Detail agen, desktop 1440 px">
          <AgentScreen navLabel="Contoh navigasi, detail agen desktop" />
        </Preview>
        <Preview label="Detail agen, ponsel 390 px" phone>
          <AgentScreen navLabel="Contoh navigasi, detail agen ponsel" />
        </Preview>
      </section>

      <p className="type-caption text-label">Semua angka dan nama adalah data contoh.</p>
    </div>
    </Shell>
  );
}
