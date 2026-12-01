// Kit page 1 (Desain Akrab, PDF page 3): logo, colours with computed contrast, type, space, shape, icons,
// buttons, switches, the bottom bar and the writing table. Server components over src/styles/hydromart-tokens.json:
// every number here is read from the tokens or computed from them, none is typed twice.
import {
  ArrowClockwiseIcon,
  ChatCircleTextIcon,
  CheckCircleIcon,
  ClockIcon,
  CoinsIcon,
  EyeOffIcon,
  FileTextIcon,
  FlaskIcon,
  HandshakeIcon,
  HouseIcon,
  LockSimpleIcon,
  MegaphoneIcon,
  StorefrontIcon,
  TrayIcon,
  UsersThreeIcon,
  WarningIcon,
  WhatsappLogoIcon,
} from '@/components/icons';
import { Button } from '@/components/ui';
import tokens from '@/styles/hydromart-tokens.json';

const channel = (v: number) => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const lum = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
};
/** WCAG 2.x contrast ratio of two #rrggbb colours. */
export const contrast = (a: string, b: string): number => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
const ratio = (n: number) => `${n.toFixed(1).replace('.', ',')}:1`;

const SURFACE = tokens.color.surface.value;
const WHITE = tokens.color.paper.value;

const TYPE_SPECIMENS: { token: keyof typeof tokens.type; label: string; text: string; phone?: boolean }[] = [
  { token: 'display', label: 'Judul halaman desktop', text: 'Tim agen AI' },
  { token: 'display', label: 'Judul halaman HP', text: 'Calon mitra waralaba', phone: true },
  { token: 'h2-question', label: 'Judul blok', text: 'Apa yang perlu Anda putuskan?' },
  { token: 'kpi', label: 'Angka utama', text: 'Rp9,43 jt' },
  { token: 'body', label: 'Isi HP', text: 'Dari 7 lead kemarin, 5 dikontak dalam 2 jam kerja.', phone: true },
  { token: 'body', label: 'Isi desktop', text: 'Tercatat Rp812.000, disetor Rp662.000.' },
  { token: 'label', label: 'Label dan sumber', text: 'Sumber: kas harian. Data per 09.30 WIB.' },
];

export const ICONS: [string, (p: { className?: string }) => React.ReactElement][] = [
  ['house', HouseIcon],
  ['storefront', StorefrontIcon],
  ['handshake', HandshakeIcon],
  ['tray', TrayIcon],
  ['users-three', UsersThreeIcon],
  ['chat-circle-text', ChatCircleTextIcon],
  ['warning', WarningIcon],
  ['clock', ClockIcon],
  ['check-circle', CheckCircleIcon],
  ['eye-slash', EyeOffIcon],
  ['lock-simple', LockSimpleIcon],
  ['coins', CoinsIcon],
  ['megaphone', MegaphoneIcon],
  ['file-text', FileTextIcon],
  ['flask', FlaskIcon],
  ['whatsapp-logo', WhatsappLogoIcon],
];

const WRITING: [string, string][] = [
  ['Apakah omzet kemarin mencapai target?', 'Ringkasan Omzet'],
  ['Belum ada data, bukan nol', '0 / -'],
  ['Saran AI, bukan keputusan', 'AI menyarankan Anda melakukan...'],
  ['Rp12,4 jt; 1.240 galon; 18 Nov 2026; 09.30 WIB', '12.4M; 1240 gal; 11/18; 9:30'],
  ['Jadwalkan konsultasi', 'Solusi cerdas untuk masa depan Anda'],
];

/** The colours in the PDF's order, with its wording; the design's own name in brackets where it differs from ours. */
const COLOURS: [string, string | null, string][] = [
  ['data', 'brand', 'Header HP, tombol utama, isian grafik'],
  ['accent', null, 'Tautan, tab aktif, teks biru'],
  ['ink', null, 'Teks utama'],
  ['text-2', null, 'Teks kedua'],
  ['label', null, 'Label dan sumber'],
  ['rule', 'line', 'Garis pemisah'],
  ['surface', 'bg', 'Latar halaman, jeda antarblok'],
  ['paper', 'surface', 'Blok putih'],
  ['info-bg', null, 'Latar info dan saran AI'],
  ['attention-text', 'attention', 'Teks perhatian'],
  ['attention-fill', null, 'Isian grafik perhatian, bukan untuk teks'],
  ['attention-bg', null, 'Latar peringatan'],
  ['range', null, 'Jalur bullet dan kerangka memuat'],
  ['band', null, 'Pita target'],
  ['data-strong', null, 'Hover tombol utama'],
  ['compare', null, 'Garis target (hitam)'],
  ['annot', null, 'Garis anotasi'],
];

const BOTTOM: [string, (p: { className?: string }) => React.ReactElement, boolean][] = [
  ['Beranda', HouseIcon, true],
  ['Mitra', HandshakeIcon, false],
  ['Inbox (4)', TrayIcon, false],
  ['Tim AI', UsersThreeIcon, false],
  ['Tanya', ChatCircleTextIcon, false],
];

const CARD = 'min-w-0 rounded-hm bg-paper p-4 @min-[48rem]:p-6';

function Switch({ on, label, locked }: { on: boolean; label: string; locked?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <div
        role="img"
        aria-label={`Saklar ${label}, ${locked ? 'terkunci' : on ? 'menyala' : 'mati'}`}
        className={`flex min-h-12 items-center gap-3 rounded-control px-4 ${locked ? 'border border-dashed border-ink bg-range' : 'border border-rule bg-paper'}`}
      >
        {locked ? (
          <LockSimpleIcon className="size-5" />
        ) : (
          <span aria-hidden="true" className={`flex h-6 w-11 items-center rounded-pill p-0.5 ${on ? 'justify-end bg-data' : 'justify-start bg-label'}`}>
            <span className="size-5 rounded-pill bg-paper" />
          </span>
        )}
        <span className="type-label">{label}</span>
      </div>
      {locked ? <span className="type-caption text-label">{locked}</span> : null}
    </div>
  );
}

/** Everything of the kit's first page, from "Bagaimana logo dipakai?" to "Cara menulis". */
export function Identitas() {
  const colours = COLOURS.map(([name, design, use]) => ({ name, design, use, value: (tokens.color as Record<string, { value: string }>)[name]!.value }));
  return (
    <>
      <section id="logo" aria-labelledby="logo-h" className={`flex flex-col gap-4 ${CARD}`}>
        <h2 id="logo-h" className="type-h2">
          Bagaimana logo dipakai?
        </h2>
        <div className="grid grid-cols-1 gap-4 @min-[48rem]:grid-cols-3">
          <figure className="flex flex-col items-start gap-3 rounded-hm border border-rule p-4">
            {/* eslint-disable-next-line @next/next/no-img-element -- fixed local PNG pair */}
            <img src="/brand/hydromart-full.png" srcSet="/brand/hydromart-full.png 1x, /brand/hydromart-full@2x.png 2x" width={96} height={129} alt="HYDROMART" />
            <figcaption className="type-caption">Logo lengkap: situs, dokumen, video penutup</figcaption>
          </figure>
          <figure className="flex flex-col items-start gap-3 rounded-hm border border-rule p-4">
            {/* eslint-disable-next-line @next/next/no-img-element -- fixed local PNG pair */}
            <img src="/brand/hydromart-horizontal.png" srcSet="/brand/hydromart-horizontal.png 1x, /brand/hydromart-horizontal@2x.png 2x" width={234} height={40} alt="HYDROMART" />
            <figcaption className="type-caption">Logo mendatar: header desktop</figcaption>
          </figure>
          <figure className="flex flex-col items-start gap-3 rounded-hm bg-data p-4 text-paper">
            <span className="flex size-12 items-center justify-center rounded-control bg-paper p-(--hm-logo-clear)">
              {/* eslint-disable-next-line @next/next/no-img-element -- fixed local PNG pair */}
              <img src="/brand/hydromart-mark.png" srcSet="/brand/hydromart-mark.png 1x, /brand/hydromart-mark@2x.png 2x" width={30} height={38} alt="HYDROMART" className="h-8 w-auto" />
            </span>
            <figcaption className="type-caption">Tanda: header HP, selalu di kotak putih</figcaption>
          </figure>
        </div>
        <ul className="list-disc pl-5">
          <li>Jarak kosong di sekitar logo minimal setinggi huruf H pada logo.</li>
          <li>Logo tidak diwarnai ulang, diberi bayangan, atau diletakkan langsung di atas biru; di atas biru selalu pakai kotak putih.</li>
          <li>Bila logo belum tersedia untuk sebuah peran (misal mitra), pakai kotak bergaris putus-putus berlabel “logo mitra”, bukan logo buatan.</li>
        </ul>
        <div className="flex h-16 w-48 items-center justify-center rounded-hm border border-dashed border-ink type-caption text-label">logo mitra</div>
      </section>

      <div className="grid grid-cols-1 gap-4 @min-[64rem]:grid-cols-2">
        <section id="warna" aria-labelledby="warna-h" className={`flex flex-col gap-4 ${CARD}`}>
          <h2 id="warna-h" className="type-h2">
            Warna apa untuk apa?
          </h2>
          <p className="text-text-2">Oranye hanya untuk hal yang perlu perhatian. Biru dan oranye aman untuk buta warna; selalu disertai ikon dan teks.</p>
          <ul className="flex flex-col divide-y divide-rule">
            {colours.map((c) => (
              <li key={c.name} className="flex items-start gap-3 py-3">
                <span
                  aria-hidden="true"
                  className="flex size-12 shrink-0 items-center justify-center rounded-control border border-rule font-bold"
                  style={{ background: c.value, color: contrast(c.value, WHITE) >= contrast(c.value, tokens.color.ink.value) ? WHITE : tokens.color.ink.value }}
                >
                  Aa
                </span>
                <span className="type-caption">
                  <strong>{c.name}</strong>{c.design ? ` (${c.design})` : ''} {c.value}
                  <span className="block font-medium text-text-2">{c.use}</span>
                  <span className="block font-medium text-text-2">
                    Kontras di putih {ratio(contrast(c.value, WHITE))}, di latar {ratio(contrast(c.value, SURFACE))}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section id="huruf" aria-labelledby="huruf-h" className={`flex flex-col gap-4 self-start ${CARD}`}>
          <h2 id="huruf-h" className="type-h2">
            Ukuran huruf berapa?
          </h2>
          <ul className="flex flex-col divide-y divide-rule">
            {TYPE_SPECIMENS.map((t) => {
              const spec = tokens.type[t.token];
              const size = t.phone && t.token === 'display' ? 24 : t.phone && t.token === 'body' ? 17 : spec.size_px;
              return (
                <li key={t.label} className="grid gap-2 py-3 @min-[40rem]:grid-cols-[10rem_1fr]">
                  <span className="type-caption text-label">
                    {t.label}
                    <span className="block">
                      {size}px, tebal {spec.weight}
                    </span>
                  </span>
                  <span style={{ font: `${spec.weight} ${size}px/${spec.line_height} var(--hm-font-sans)` }}>{t.text}</span>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <div className="grid grid-cols-1 gap-4 @min-[64rem]:grid-cols-3">
        <section id="jarak" aria-labelledby="jarak-h" className={`flex flex-col gap-3 ${CARD}`}>
          <h2 id="jarak-h" className="type-h2">
            Jarak
          </h2>
          <ul className="flex flex-col gap-2">
            {tokens.space_px.map((px) => (
              <li key={px} className="type-caption flex items-center gap-3">
                <span className="w-16 text-label">space-{px}</span>
                <span aria-hidden="true" className="h-3 rounded-pill bg-data" style={{ width: px }} />
                {px}px
              </li>
            ))}
          </ul>
        </section>

        <section id="bentuk" aria-labelledby="bentuk-h" className={`flex flex-col gap-3 ${CARD}`}>
          <h2 id="bentuk-h" className="type-h2">
            Bentuk dan sentuhan
          </h2>
          <ul className="list-disc pl-5">
            <li>
              Tombol dan isian: sudut {tokens.radius_control_px}px, tinggi {tokens.control_h_px}px (utama) atau {tokens.control_h_sm_px}px (kecil).
            </li>
            <li>Blok dan kartu: sudut {tokens.radius_px}px, tanpa bayangan; dipisah jeda abu 8px di HP.</li>
            <li>Chip status dan filter: bentuk pil penuh, selalu ikon + teks.</li>
            <li>Area sentuh minimal {tokens.touch_min_px}px; menu bawah HP 64px dengan label.</li>
          </ul>
        </section>

        <section id="ikon" aria-labelledby="ikon-h" className={`flex flex-col gap-3 ${CARD}`}>
          <h2 id="ikon-h" className="type-h2">
            Ikon
          </h2>
          <p className="text-text-2">Phosphor, gaya regular. Tanpa robot atau maskot.</p>
          <ul className="grid grid-cols-3 gap-3">
            {ICONS.map(([name, Icon]) => (
              <li key={name} className="type-caption flex flex-col items-center gap-1 text-center">
                <Icon className="size-6" />
                <span className="break-all">{name}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section id="tombol" aria-labelledby="tombol-h" className={`flex flex-col gap-4 ${CARD}`}>
        <h2 id="tombol-h" className="type-h2">
          Tombol, saklar, menu bawah
        </h2>
        <div className="flex flex-wrap items-start gap-3">
          <Button>Setujui pembelian</Button>
          <Button variant="secondary">Tolak</Button>
          <Button variant="link">
            Muat ulang <ArrowClockwiseIcon className="size-4" />
          </Button>
          <Button variant="secondary" isDisabled className="border-dashed bg-range">
            <LockSimpleIcon className="size-4" /> Setujui
          </Button>
        </div>
        <div className="flex flex-wrap items-start gap-3">
          <Switch on label="Aktif" />
          <Switch on={false} label="Dijeda" />
          <Switch on={false} label="Mati" locked="Dikunci Hadi (Finance)" />
        </div>
        <nav aria-label="Contoh menu bawah" className="flex h-16 max-w-md rounded-hm border border-rule bg-paper">
          {BOTTOM.map(([label, Icon, on]) => (
            <span key={label} aria-current={on ? 'page' : undefined} className={`flex flex-1 flex-col items-center justify-center gap-0.5 ${on ? 'font-bold text-accent' : 'font-semibold text-ink'}`}>
              <Icon className="size-6" />
              <span className="type-label">{label}</span>
            </span>
          ))}
        </nav>
      </section>

      <section id="menulis" aria-labelledby="menulis-h" className={`flex flex-col gap-4 ${CARD}`}>
        <h2 id="menulis-h" className="type-h2">
          Cara menulis
        </h2>
        <table className="type-table w-full border-collapse text-left">
          <thead>
            <tr className="bg-surface">
              <th className="type-label p-3">Pakai</th>
              <th className="type-label p-3">Hindari</th>
            </tr>
          </thead>
          <tbody>
            {WRITING.map(([use, avoid]) => (
              <tr key={use} className="border-t border-rule">
                <td className="p-3">{use}</td>
                <td className="p-3">{avoid}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}
