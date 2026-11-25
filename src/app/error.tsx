'use client';

import { useEffect } from 'react';

import { Button } from '@/components/ui';

/**
 * A page body that throws after its shell streamed: plain words, no details (the cause is in the
 * server log under the digest), and a way to try again.
 */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(`page failed to load (digest ${error.digest ?? 'none'})`);
  }, [error]);
  return (
    <main className="mx-auto max-w-2xl px-5 py-7">
      <p className="type-kicker text-label">HYDROMART AI Company</p>
      <h1 className="type-display mt-2">Halaman ini gagal dimuat.</h1>
      <p className="mt-4 text-text-2">Ada yang tidak beres saat menyiapkan halaman. Coba muat lagi.</p>
      <div className="mt-6">
        <Button onPress={reset}>Muat lagi</Button>
      </div>
    </main>
  );
}
