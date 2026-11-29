// AI-20b: the HQ block of the Google Business set-up, on the content calendar. Shown only while GBP_ENABLED is on.
// Key NAMES only, never a value. Loading locations, switching one on and releasing the pause need aiTeamManage
// (checked again by the server action); anyone on the team may pause.
import { mayDecideClaim } from '@/lib/claims/rules';
import { Link } from '@/components/ui';
import { prisma } from '@/lib/db';
import { gbpConfig } from '@/lib/gbp/config';
import type { TeamAccess } from '@/lib/agents/rules';

import { Act, Submit } from '../calon-mitra/ui';
import { StatusChip } from '../klaim/ui';
import { loadLocationsAction, setLocationActiveAction, setPausedAction } from './gbp-actions';

export async function GbpBlock({ access }: { access: TeamAccess }) {
  const cfg = gbpConfig();
  if (!cfg.enabled) return null;
  const [state, locations] = await Promise.all([prisma.gbpState.findUnique({ where: { id: 1 } }), prisma.gbpLocation.findMany({ orderBy: { title: 'asc' }, take: 100 })]);
  const paused = state?.paused ?? true;
  const manage = mayDecideClaim(access);
  const chip = !cfg.ready ? (['PENDING', 'Belum siap'] as const) : paused ? (['PENDING', 'Dijeda'] as const) : (['APPROVED', 'Berjalan'] as const);
  return (
    <section className="mt-8 border-t border-ink pt-4" aria-label="Google Bisnis">
      <h2 className="type-h2">Google Bisnis</h2>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <StatusChip status={chip[0]} text={chip[1]} />
        {state?.lastError ? <span className="type-caption text-text-2">Galat terakhir: {state.lastError}</span> : null}
      </div>
      {cfg.ready ? null : <p className="mt-2">Kunci yang belum diisi: {cfg.missing.join(', ')}.</p>}
      <p className="mt-2 max-w-3xl text-text-2">Posting dan balasan berhenti selama dijeda. Yang melepas jeda adalah pemegang hak aiTeamManage.</p>
      <div className="mt-3 flex flex-wrap gap-4">
        <Link variant="action" arrow href="/reputasi">
          Ulasan dan balasan
        </Link>
        {cfg.ready && manage ? (
          <Act action={loadLocationsAction} className="flex">
            <Submit tone="secondary">Muat lokasi dari Google</Submit>
          </Act>
        ) : null}
        {!paused ? (
          <Act action={setPausedAction} hidden={{ jeda: 'ya' }} className="flex">
            <button type="submit" className="inline-flex min-h-11 cursor-pointer items-center rounded-hm border-2 border-attention-fill bg-attention-bg px-5 font-semibold text-attention-text">
              Jeda semua posting dan balasan
            </button>
          </Act>
        ) : manage ? (
          <Act action={setPausedAction} hidden={{ jeda: 'tidak' }} className="flex">
            <Submit>Lepas jeda</Submit>
          </Act>
        ) : null}
      </div>
      <ul className="mt-4 divide-y divide-rule border-y border-rule">
        {locations.length === 0 ? <li className="p-3">Belum ada lokasi. Muat dari Google lebih dulu.</li> : null}
        {locations.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <span>
              {l.title || l.googleName} <span className="type-caption text-text-2">{l.verified ? 'terverifikasi' : 'belum terverifikasi'} · {l.active ? 'aktif' : 'nonaktif'}</span>
            </span>
            {manage ? (
              <Act action={setLocationActiveAction} hidden={{ id: l.id, aktif: l.active ? 'tidak' : 'ya' }} className="flex">
                <Submit tone="secondary">{l.active ? 'Nonaktifkan' : 'Aktifkan'}</Submit>
              </Act>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
