import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { authConfig } from '@/lib/auth/config';
import { failPath } from '@/lib/auth/handoff';
import { cookieNames, decodeLogin } from '@/lib/auth/login';

import { submitCode } from './actions';
import { CodeForm } from './code-form';

// Per request, always (see src/app/page.tsx): the waiting code is read from this request's cookie.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Kode autentikator' };

/** AI-3c: the authenticator step, shown only while a code from hydromart-digital waits for it. */
export default async function CodePage() {
  const cfg = authConfig();
  if (!cfg) redirect(failPath('setelan'));
  const login = decodeLogin((await cookies()).get(cookieNames(cfg.secure).login)?.value);
  if (!login?.c) redirect(failPath('kedaluwarsa'));

  return (
    <main className="mx-auto max-w-2xl px-5 py-7">
      <p className="type-kicker text-label">Masuk ke web AI</p>
      <h1 className="type-display mt-2">Masukkan kode dari aplikasi autentikator.</h1>
      <p className="mt-4 text-text-2">
        Buka aplikasi autentikator di ponselmu dan ketik 6 angka untuk HYDROMART dalam 60 detik.
        Ponselmu tidak ada? Ketik satu kode pemulihan; setiap kode pemulihan hanya berlaku sekali.
      </p>
      <CodeForm action={submitCode} />
    </main>
  );
}
