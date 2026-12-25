import type { Metadata } from 'next';

import { Chip } from '@/components/data-state';
import { Link } from '@/components/ui';
import { mayWriteClaim } from '@/lib/claims/rules';
import { prisma } from '@/lib/db';
import { pageStates } from '@/lib/site/read';
import { SITE_DONE, SITE_ERROR } from '@/lib/site/labels';
import { longDate, wibClock, wibDate } from '@/lib/read/format';

import { Act, one, Submit } from '../calon-mitra/ui';
import { Notice } from '../klaim/ui';
import { gate, openTeam, TimFrame } from '../tim-ai/ui';
import { startVersionAction } from './actions';
import { VersionChip } from './ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Kelola situs' };

const OPEN = ['DRAFT', 'REJECTED', 'PENDING', 'APPROVED'];

/** AI-15 S2: the pages of depothydromart.id that have a database row, with the state of their versions. A version gives a page its title and description for search engines and puts it live; the words are code (src/site/content.ts, src/site/body). */
export default async function KelolaSitusPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openTeam('/kelola-situs');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Kelola situs">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const states = await pageStates(prisma, wibDate(Date.now()));
  return (
    <TimFrame section="Kelola situs">
      <h1 className="type-display mt-4">Kelola situs</h1>
      <p className="mt-2 max-w-3xl text-text-2">
        Halaman depothydromart.id. Teks, angka dan harga halaman sekarang disimpan di kode situs, bukan di sini. Di sini diatur judul dan deskripsi mesin pencari, serta tayang atau tidaknya sebuah halaman. Satu orang menulis dan mengajukan, orang lain menyetujui, lalu pemegang hak aiTeamManage menayangkan.
      </p>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={SITE_ERROR} done={SITE_DONE} />
      <ul className="mt-4 divide-y divide-rule border-y border-rule">
        {states.map((s) => (
          <li key={s.slug} className="flex flex-col gap-2 p-3">
            <Link variant="action" href={`/kelola-situs/${s.slug}`}>
              {s.nav}
            </Link>
            <div className="flex flex-wrap items-center gap-2">
              {s.newest ? <VersionChip status={s.newest.status} /> : <Chip kind="empty">Belum ada versi</Chip>}
              {s.newest ? <span className="type-caption text-text-2">{`Versi terbaru: ${s.newest.number}`}</span> : null}
              {s.live ? <Chip kind="complete">{`Tayang: versi ${s.live.number} sejak ${longDate(wibDate(s.live.liveFrom))} ${wibClock(s.live.liveFrom)}`}</Chip> : <Chip kind="plain">Belum tayang</Chip>}
              {s.review ? <Chip kind="attention">Perlu ditinjau</Chip> : null}
            </div>
            {s.review ? <p className="type-caption text-attention-text">Versi yang tayang mengutip klaim yang sudah tidak berlaku atau belum lolos tinjauan hukum. Halaman publik tidak lagi membaca klaim ini.</p> : null}
            {s.newest && !OPEN.includes(s.newest.status) && mayWriteClaim(access) ? (
              <Act action={startVersionAction} hidden={{ slug: s.slug }}>
                <div>
                  <Submit tone="secondary">Buat versi baru</Submit>
                </div>
              </Act>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="mt-4">
        <Link variant="action" href="/kelola-situs/statistik">
          Statistik kunjungan 30 hari
        </Link>
      </p>
    </TimFrame>
  );
}
