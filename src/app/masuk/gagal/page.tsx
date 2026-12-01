import type { Metadata } from 'next';

import { authConfig } from '@/lib/auth/config';
import type { Reason } from '@/lib/auth/handoff';
import { safeNext } from '@/lib/auth/login';

export const metadata: Metadata = { title: 'Tidak bisa masuk' };

/** What each stop means for the person, and whether starting again can help. */
const COPY: Record<Reason, { title: string; body: string; again: boolean }> = {
  setelan: {
    title: 'Login web AI belum disetel.',
    body: 'Alamat web AI atau hydromart-digital belum diisi di server. Hubungi tim teknis.',
    again: false,
  },
  tautan: {
    title: 'Tautan masuk ini tidak cocok.',
    body: 'Proses masuk dimulai di tab atau perangkat lain, atau sudah terlalu lama. Mulai lagi dari sini.',
    again: true,
  },
  kedaluwarsa: {
    title: 'Waktu masuk habis.',
    body: 'Kode masuk dari hydromart-digital hanya berlaku 60 detik. Mulai lagi.',
    again: true,
  },
  'kode-salah': {
    title: 'Kode autentikator salah.',
    body: 'Kode masuk yang tadi sudah tidak berlaku. Mulai lagi, lalu ketik kode terbaru dari aplikasi autentikator.',
    again: true,
  },
  terkunci: {
    title: 'Terlalu banyak kode salah.',
    body: 'Langkah autentikator dikunci 15 menit. Coba lagi setelah itu.',
    again: true,
  },
  'pasang-autentikator': {
    title: 'Pasang autentikator dulu.',
    body: 'Akunmu wajib memakai aplikasi autentikator untuk web AI. Pasang di hydromart-digital, lalu mulai lagi.',
    again: true,
  },
  'bukan-staf': {
    title: 'Web AI hanya untuk staf.',
    body: 'Akun ini bukan akun staf HYDROMART.',
    again: false,
  },
  akun: {
    title: 'Akunmu tidak bisa masuk.',
    body: 'Akun ini sedang ditangguhkan atau sudah ditutup. Hubungi HQ.',
    again: false,
  },
  mati: {
    title: 'Web AI sedang tidak bisa dipakai.',
    body: 'Akses web AI sedang dimatikan, atau hydromart-digital tidak menjawab. Coba lagi nanti.',
    again: true,
  },
  token: {
    title: 'Tanda masuk dari hydromart-digital tidak bisa diperiksa.',
    body: 'Jam server atau kunci tanda tangan tidak cocok. Hubungi tim teknis.',
    again: false,
  },
  'tidak-terhubung': {
    title: 'hydromart-digital tidak menjawab.',
    body: 'Coba lagi sebentar lagi.',
    again: true,
  },
  'terlalu-sering': {
    title: 'Terlalu banyak percobaan masuk.',
    body: 'Tunggu sebentar, lalu mulai lagi.',
    again: true,
  },
  gagal: {
    title: 'Tidak bisa masuk.',
    body: 'Ada yang tidak beres saat masuk. Mulai lagi.',
    again: true,
  },
};

const LINK =
  'inline-flex min-h-12 items-center text-accent underline underline-offset-4 outline-none hover:text-data-strong focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-data';

/** AI-3c: why a sign-in stopped. Plain links: the next step leaves this app or starts over. */
export default async function FailPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const reason: Reason =
    typeof query.alasan === 'string' && Object.hasOwn(COPY, query.alasan) ? (query.alasan as Reason) : 'gagal';
  const next = safeNext(typeof query.next === 'string' ? query.next : null);
  const copy = COPY[reason];
  const web = reason === 'pasang-autentikator' ? authConfig()?.webOrigin : undefined;

  return (
    <main className="mx-auto max-w-2xl px-5 py-7">
      <p className="type-kicker text-label">Masuk ke web AI</p>
      <h1 className="type-display mt-2">{copy.title}</h1>
      <p className="mt-4 text-text-2">{copy.body}</p>
      <div className="mt-6 flex flex-wrap gap-x-6">
        {web ? (
          <a href={`${web}/account/autentikator`} className={LINK}>
            Pasang autentikator di hydromart-digital
          </a>
        ) : null}
        {copy.again ? (
          <a href={`/masuk?${new URLSearchParams({ next })}`} className={LINK}>
            Mulai lagi
          </a>
        ) : null}
      </div>
    </main>
  );
}
