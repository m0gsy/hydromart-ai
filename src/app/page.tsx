import { requireSession } from '@/lib/auth/session';

// Per request, always: built without the sign-in's addresses, this page would otherwise be
// prerendered as the redirect to "not set up" and stay that way whatever the server is given.
export const dynamic = 'force-dynamic';

const LINK =
  'inline-flex min-h-11 items-center text-data underline underline-offset-4 outline-none hover:text-data-strong focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-data';

export default async function Home() {
  const session = await requireSession('/');
  return (
    <main className="mx-auto max-w-2xl px-5 py-7">
      <p className="type-kicker text-label">HYDROMART AI Company</p>
      <h1 className="type-display mt-2">Web internal tim HYDROMART sedang disiapkan.</h1>
      <p className="mt-4 text-text-2">Data depot dan tim agen menyusul.</p>
      <p className="type-caption mt-6 text-label">Masuk dengan peran {session.role} di hydromart-digital.</p>
      <div className="mt-2 flex flex-wrap items-center gap-x-6">
        <a href="/health" className={LINK}>
          Cek sehat
        </a>
        <form method="post" action="/api/keluar">
          <button type="submit" className={`${LINK} cursor-pointer`}>
            Keluar
          </button>
        </form>
      </div>
    </main>
  );
}
