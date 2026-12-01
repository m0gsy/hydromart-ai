import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Sudah keluar' };

/** AI-3c: after signing out. Nothing here signs the person in again until they ask. */
export default function SignedOutPage() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-7">
      <p className="type-kicker text-label">HYDROMART AI Company</p>
      <h1 className="type-display mt-2">Kamu sudah keluar dari web AI.</h1>
      <p className="mt-4 text-text-2">
        Kamu masih masuk di hydromart-digital. Kalau perangkat ini dipakai bersama, keluar juga di
        sana.
      </p>
      <a
        href="/masuk"
        className="mt-6 inline-flex min-h-12 items-center text-accent underline underline-offset-4 outline-none hover:text-data-strong focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-data"
      >
        Masuk lagi
      </a>
    </main>
  );
}
