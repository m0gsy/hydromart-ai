import { Loading } from '@/components/data-state';

/** While a page waits for the read API: a still frame, never a number. */
export default function PageLoading() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-7">
      <Loading label="Memuat data" sources="Aplikasi Ops HYDROMART" />
    </main>
  );
}
