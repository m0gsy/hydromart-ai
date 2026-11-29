import type { Metadata } from 'next';
import { use } from 'react';

import { ArahScope } from '@/components/arah';
import { Chip, STATES } from '@/components/data-state';
import { Link } from '@/components/ui';
import { ClosingFrame, Subtitle } from '@/components/video';
import { arahOf } from '@/lib/arah';
import tokens from '@/styles/hydromart-arah-a-tokens.json';

import { ArahCompare } from './arah';
import { AI_ROWS, DATA_ROWS, type KitRow } from './samples';
import { DepotScreen, InboxScreen } from './screens';

// AI-6: kit Arah A in code. Public on purpose: it reads no session and no data, only the
// made-up examples in this folder, so it is prerendered at build time. The whole app is
// noindex (src/app/layout.tsx), this page included.
export const metadata: Metadata = { title: 'Kit desain' };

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
  'Tanpa kapital semua; penanda pakai serif miring.',
  'Tanpa bayangan, gradien, atau aksen garis kiri; radius 2 px.',
  'Target sentuh minimal 44 px; tabel jadi kartu di bawah 640 px.',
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

const SUBTITLE_SPEC: [string, string][] = [
  ['Huruf', 'Source Sans 3, tebal 600, huruf kalimat (bukan kapital semua)'],
  ['Ukuran', '60 px pada 1080×1920; 48 px pada 1920×1080'],
  ['Panjang', 'Maksimal 2 baris, sekitar 32 karakter per baris'],
  ['Warna', 'Putih di atas kotak tinta (color.ink), kontras 17,8:1'],
  ['Kotak', 'Padding 20 × 28 px pada 1080, radius 0, tanpa bayangan'],
  ['Posisi', 'Tengah, tepat di atas zona tombol bawah (420 px) dan di kiri zona kanan (140 px)'],
  ['Waktu', 'Tampil minimal 3 detik; muncul utuh, tanpa efek ketik atau karaoke'],
  ['Isi', 'Semua pesan ada di subtitle; angka format Indonesia; angka paket [ANGKA PROSPEKTUS]'],
];

const ratio = (n: number) => `${n.toFixed(1).replace('.', ',')}:1`;

function Row({ row }: { row: KitRow }) {
  return (
    <article data-kit-component={row.name} className="border-t border-rule pt-4">
      <h3 className="type-h3">{row.name}</h3>
      <p className="text-text-2">{row.description}</p>
      <div className="mt-4 grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-x-6 gap-y-8">
        {STATES.map((s) => (
          <figure key={s.id} data-state={s.id} className="flex min-w-0 flex-col gap-2">
            <figcaption className="type-kicker text-label">{s.name}</figcaption>
            {row.cells[s.id]}
          </figure>
        ))}
      </div>
    </article>
  );
}

/** A screen at a fixed width; it scrolls sideways where the window is narrower. */
function Preview({ label, phone = false, children }: { label: string; phone?: boolean; children: React.ReactNode }) {
  return (
    <figure className="flex flex-col gap-2">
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

export default function KitPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  // ?arah=b shows the whole kit in direction B (AI-15 S4); a call without the prop (the test) is A.
  const arah = arahOf((searchParams ? use(searchParams) : {}).arah);
  return (
    <ArahScope arah={arah}>
    <main className="@container mx-auto flex max-w-[100rem] flex-col gap-12 px-4 py-8 @min-[48rem]:px-8">
      <header className="flex flex-col gap-3">
        <p className="type-kicker text-label">Kit desain: dua arah untuk dipilih</p>
        <h1 className="type-h2 @min-[48rem]:type-display">Komponen dan layar kunci web AI HYDROMART</h1>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Chip kind="plain">Contoh tampilan, data rekaan</Chip>
          <span>
            Semua nama, depot, wilayah, dan angka di halaman ini rekaan. Tombol dan tautan contoh belum tersambung ke data.
          </span>
        </p>
        <nav aria-label="Isi kit">
          <ul className="flex flex-wrap gap-x-6">
            {[
              ['#keadaan', 'Tujuh keadaan'],
              ['#arah', 'Dua arah desain'],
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

      <ArahCompare />

      <section id="keadaan" className="grid gap-8 border-t border-ink pt-4 @min-[64rem]:grid-cols-2">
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
          Dari src/styles/hydromart-arah-a-tokens.json, ekspor Claude Design yang tidak diubah. Kontras terhadap putih dihitung
          dengan rumus WCAG 2.x.
        </p>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4">
          {Object.entries(tokens.color).map(([name, c]) => (
            <li key={name} className="flex items-start gap-3">
              <span aria-hidden="true" className="size-10 shrink-0 rounded-hm border border-rule" style={{ background: c.value }} />
              <span className="type-caption">
                <strong>color.{name}</strong> · {c.value} · {ratio(c.contrast_on_white)}
                <span className="block text-text-2">{c.use}</span>
              </span>
            </li>
          ))}
        </ul>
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

      <section id="komponen-data" className="flex flex-col gap-8 border-t border-ink pt-4">
        <h2 className="type-h2">Komponen data dalam tujuh keadaan</h2>
        {DATA_ROWS.map((row) => (
          <Row key={row.name} row={row} />
        ))}
      </section>

      <section id="komponen-ai" className="flex flex-col gap-8 border-t border-ink pt-4">
        <h2 className="type-h2">Komponen AI, wilayah, dan video</h2>
        <p>Komponen AI selalu menulis bahwa itu saran; keputusan tetap pada orang.</p>
        {AI_ROWS.map((row) => (
          <Row key={row.name} row={row} />
        ))}
        <article className="border-t border-rule pt-4">
          <h3 className="type-h3">Gaya subtitle video</h3>
          <p className="text-text-2">Aset video statis: tujuh keadaan data tidak berlaku. Yang dijaga adalah keterbacaan tanpa suara.</p>
          <div className="mt-4 grid gap-6 @min-[64rem]:grid-cols-2">
            <figure className="flex flex-col gap-2">
              <div className="bg-paper p-6 text-[24px]">
                <Subtitle>Prospektus Anda terima paling lambat 14 hari sebelum perjanjian.</Subtitle>
              </div>
              <figcaption className="type-caption text-label">Skala 40%: 24 px di sini = 60 px pada 1080×1920</figcaption>
            </figure>
            <dl className="type-table divide-y divide-rule border-y border-rule">
              {SUBTITLE_SPEC.map(([name, text]) => (
                <div key={name} className="grid grid-cols-[6rem_1fr] gap-3 py-2">
                  <dt className="font-semibold">{name}</dt>
                  <dd>{text}</dd>
                </div>
              ))}
            </dl>
          </div>
        </article>
        <article className="border-t border-rule pt-4">
          <h3 className="type-h3">Frame penutup video</h3>
          <p className="text-text-2">
            Satu ajakan, nama badan usaha dan STPW, label “Dibuat dengan AI”, zona aman bergaris putus. Tanpa orang, depot, atau
            testimoni. Aset statis: tujuh keadaan data tidak berlaku.
          </p>
          <div className="mt-4 flex flex-wrap items-start gap-6">
            <figure className="flex w-56 flex-col gap-2">
              <ClosingFrame orientation="portrait" zones />
              <figcaption className="type-caption text-label">1080×1920, zona tombol aplikasi dan zona kanan</figcaption>
            </figure>
            <figure className="flex w-full max-w-[32rem] flex-col gap-2">
              <ClosingFrame orientation="landscape" zones />
              <figcaption className="type-caption text-label">1920×1080, zona judul dan kontrol pemutar</figcaption>
            </figure>
            <div className="max-w-sm">
              <p className="type-kicker">Catatan gerak frame penutup</p>
              <ul className="mt-2 list-disc pl-5">
                <li>0,0 s.d. 0,4 detik: tombol Jadwalkan konsultasi naik 24 px dan muncul.</li>
                <li>0,8 detik: alamat hydromart.id dan WhatsApp muncul.</li>
                <li>Tombol diam minimal 3 detik; nama badan usaha dan STPW tampil sejak awal.</li>
              </ul>
            </div>
          </div>
        </article>
      </section>

      <section id="layar" className="flex flex-col gap-6 border-t border-ink pt-4">
        <h2 className="type-h2">Layar kunci</h2>
        <p>Halaman depot dan inbox persetujuan, masing-masing selebar desktop (1440 px) dan ponsel (390 px).</p>
        <h3 className="type-h3">Halaman depot</h3>
        <Preview label="Halaman depot, desktop 1440 px">
          <DepotScreen navLabel="Contoh navigasi, halaman depot desktop" />
        </Preview>
        <Preview label="Halaman depot, ponsel 390 px" phone>
          <DepotScreen navLabel="Contoh navigasi, halaman depot ponsel" />
        </Preview>
        <h3 className="type-h3">Inbox persetujuan</h3>
        <Preview label="Inbox persetujuan, desktop 1440 px">
          <InboxScreen navLabel="Contoh navigasi, inbox desktop" />
        </Preview>
        <Preview label="Inbox persetujuan, ponsel 390 px" phone>
          <InboxScreen navLabel="Contoh navigasi, inbox ponsel" />
        </Preview>
      </section>

      <p className="type-caption text-label">Semua angka dan nama di halaman ini adalah data rekaan.</p>
    </main>
    </ArahScope>
  );
}
