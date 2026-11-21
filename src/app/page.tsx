'use client';

// React Aria components are client components; this page has no server data to lose.
import { Link } from 'react-aria-components';

export default function Home() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-7">
      <p className="type-kicker text-label">HYDROMART AI Company</p>
      <h1 className="type-display mt-2">Web internal tim HYDROMART sedang disiapkan.</h1>
      <p className="mt-4 text-text-2">Login, data depot, dan tim agen menyusul.</p>
      <Link
        href="/health"
        className="mt-6 inline-flex min-h-11 items-center text-data underline underline-offset-4 outline-none hover:text-data-strong data-focus-visible:outline-2 data-focus-visible:outline-data"
      >
        Cek sehat
      </Link>
    </main>
  );
}
