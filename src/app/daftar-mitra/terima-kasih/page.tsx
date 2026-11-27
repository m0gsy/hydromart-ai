import type { Metadata } from 'next';

import { Link } from '@/components/ui';
import { leadFormConfig } from '@/lib/leads/config';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Terima kasih', robots: { index: false, follow: false } };

/** The text of the WhatsApp button: no name, number, id or code goes into the link. */
const GREETING = 'Halo Hydromart, saya baru mengisi formulir calon mitra.';

export default function TerimaKasihPage() {
  const wa = leadFormConfig()?.waNumber;
  return (
    <main className="mx-auto max-w-2xl px-5 py-7">
      <h1 className="type-display">Terima kasih, data Anda sudah kami terima.</h1>
      <p className="mt-4 text-text-2">
        Sales Hydromart akan menelepon Anda paling lambat 2 jam kerja (Senin sampai Sabtu, 08.00 sampai 17.00 WIB). Kami tidak mengirim pesan lebih dulu.
      </p>
      {wa ? (
        <div className="mt-6">
          <Link variant="action" href={`https://wa.me/${wa}?text=${encodeURIComponent(GREETING)}`} target="_blank" rel="noopener noreferrer">
            Lanjut di WhatsApp
          </Link>
        </div>
      ) : null}
    </main>
  );
}
