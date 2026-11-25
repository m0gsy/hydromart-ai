import type { Metadata } from 'next';

import { Link } from '@/components/ui';
import { describeTarget, parseTarget, targetParam } from '@/lib/access-request/target';
import { requireSession } from '@/lib/auth/session';

import { submitRequest } from './actions';
import { RequestForm } from './request-form';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Minta akses' };

/**
 * AI-7d: where a denied state's "Minta akses" leads (`?untuk=` one data group, or the ids of
 * legal entities). Nothing is asked for here that the link did not name.
 */
export default async function MintaAksesPage({ searchParams }: { searchParams?: Promise<{ untuk?: string | string[] }> }) {
  // The one exception to "requireSession first": the query is read first, and only so that a
  // sign-in that runs out comes back to this very request. No data is read before the session.
  const untuk = (await searchParams)?.untuk;
  const session = await requireSession(typeof untuk === 'string' ? `/minta-akses?${new URLSearchParams({ untuk })}` : '/minta-akses');
  const target = parseTarget(untuk);
  return (
    <main className="mx-auto max-w-2xl px-5 py-7">
      <p className="type-kicker text-label">Minta akses</p>
      {target ? (
        <>
          <h1 className="type-display mt-2">Minta akses ke {describeTarget(target)}.</h1>
          <p className="mt-4 text-text-2">
            Peran Anda saat ini, {session.role}, belum boleh membaca ini. Permintaan dikirim sebagai notifikasi ke orang yang
            bisa memberi akses. Satu permintaan yang sama hanya bisa dikirim sekali sehari, dan paling banyak 3 permintaan per jam.
          </p>
          <RequestForm action={submitRequest} untuk={targetParam(target)} />
        </>
      ) : (
        <>
          <h1 className="type-display mt-2">Permintaan tidak dikenali.</h1>
          <p className="mt-4 text-text-2">Buka lagi dari tombol Minta akses di data yang tertutup untuk Anda.</p>
        </>
      )}
      <div className="mt-6">
        <Link variant="action" href="/">
          Kembali ke Ringkasan
        </Link>
      </div>
    </main>
  );
}
