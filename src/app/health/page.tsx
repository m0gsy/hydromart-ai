import type { Metadata } from 'next';
import { pingDatabase } from '@/lib/db';
import { checkHealth } from '@/lib/health';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Cek sehat' };

// The token format for a time of day: "09.30 WIB".
const jam = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  minute: '2-digit',
});

/** The same answer as /api/health, for a person. */
export default async function HealthPage() {
  const health = await checkHealth(pingDatabase);
  const ok = health.status === 'ok';
  const rows = [
    { label: 'Aplikasi', value: 'berjalan', attention: false },
    { label: 'Database', value: ok ? 'terhubung' : 'tidak terjangkau', attention: !ok },
    { label: 'Diperiksa', value: `${jam.format(new Date(health.checkedAt))} WIB`, attention: false },
  ];

  return (
    <main className="mx-auto max-w-2xl px-5 py-7">
      <p className="type-kicker text-label">Cek sehat</p>
      <h1 className="type-display mt-2">
        {ok ? 'Web AI berjalan normal.' : 'Web AI berjalan, tetapi database tidak terjangkau.'}
      </h1>
      <dl className="type-table mt-6 border-t border-ink">
        {rows.map((row) => (
          <div key={row.label} className="flex items-baseline justify-between border-b border-rule py-3">
            <dt className="type-label text-label">{row.label}</dt>
            <dd className={row.attention ? 'text-attention-text' : 'text-ink'}>{row.value}</dd>
          </div>
        ))}
      </dl>
    </main>
  );
}
