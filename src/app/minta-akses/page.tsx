import type { Metadata } from 'next';

import { Link } from '@/components/ui';
import { requireSession } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Minta akses' };

/** AI-7b placeholder: the request form and its storage are the next PR. */
export default async function MintaAksesPage() {
  const session = await requireSession('/minta-akses');
  return (
    <main className="mx-auto max-w-2xl px-5 py-7">
      <p className="type-kicker text-label">Minta akses</p>
      <h1 className="type-display mt-2">Permintaan akses belum bisa dikirim dari sini.</h1>
      <p className="mt-4 text-text-2">
        Alur permintaan akses menyusul di pembaruan berikutnya. Sementara itu, hubungi pemilik datanya langsung. Peran Anda saat ini:{' '}
        {session.role}.
      </p>
      <div className="mt-6">
        <Link variant="action" href="/">
          Kembali ke Ringkasan
        </Link>
      </div>
    </main>
  );
}
