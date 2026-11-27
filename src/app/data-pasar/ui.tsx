// AREA-4: the frame, the access gate and the pieces the Data pasar screens share. Server components.
import { Note } from '@/components/data-state';
import { LockIcon, WarningIcon } from '@/components/icons';
import { Masthead } from '@/components/shell';
import { Link } from '@/components/ui';
import { teamAccess, type TeamAccessResult } from '@/lib/agents/access';
import { requireSession } from '@/lib/auth/session';
import { KEY_BY_NAME, shownBound } from '@/lib/area/assumptions';
import { detailFrom, doneText, errorText } from '@/lib/area/labels';
import { longDate, wibDate } from '@/lib/read/format';

import { NAV } from '../screens';

export async function openPasar(here: string) {
  const session = await requireSession(here);
  return { session, access: await teamAccess(session.token) };
}

export function PasarFrame({ children, now = Date.now() }: { children: React.ReactNode; now?: number }) {
  return (
    <div className="@container bg-surface px-4 py-4 @min-[64rem]:px-8">
      <Masthead
        section="Data pasar"
        items={NAV}
        meta={`${longDate(wibDate(now))} · sumber: data terbuka (Overture, OpenStreetMap, Foursquare, BPS) dan asumsi yang diketik`}
        metaShort={longDate(wibDate(now))}
        navLabel="Bagian"
      />
      <nav aria-label="Data pasar" className="mt-3 flex flex-wrap gap-x-6 gap-y-1">
        <Link href="/data-pasar">Data terkini</Link>
        <Link href="/data-pasar/asumsi">Asumsi harga dan biaya</Link>
        <Link href="/data-pasar/unggah">Unggah bulanan</Link>
        <Link href="/wilayah">Wilayah</Link>
        <Link href="/pesaing">Pesaing</Link>
      </nav>
      <main>{children}</main>
    </div>
  );
}

/** What a person without access, or while access cannot be read, is shown instead of the page; null when they may read. */
export function gate(access: TeamAccessResult): React.ReactNode | null {
  if (access.kind === 'ok') return null;
  if (access.kind === 'none') {
    return (
      <Note title="Anda belum punya akses ke data pasar." icon={<LockIcon />} look="border-dashed border-ink">
        <div className="mt-3">
          <Link variant="action" arrow href="/minta-akses">
            Minta akses
          </Link>
        </div>
      </Note>
    );
  }
  return (
    <Note title="Akses data pasar tidak bisa dibaca sekarang." icon={<WarningIcon />} look="border-attention-fill bg-attention-bg">
      Aplikasi Ops HYDROMART tidak menjawab, jadi tidak ada data pasar yang ditampilkan. Muat ulang sebentar lagi.
    </Note>
  );
}

/** The refusal or success of the last action, from the query string: only fixed codes and checked facts are shown. */
export function Result({ q }: { q: Record<string, string | string[] | undefined> }) {
  const one = (k: string) => (typeof q[k] === 'string' ? (q[k] as string) : undefined);
  const d = detailFrom(q);
  const def = d.key ? KEY_BY_NAME.get(d.key) : undefined;
  const limits = def ? { label: def.label, min: shownBound(def, def.min), max: shownBound(def, def.max) } : null;
  const error = errorText(one('e'), d, limits);
  const done = doneText(one('ok'), d);
  if (error) {
    return (
      <p role="alert" className="mt-4 rounded-hm border border-attention-fill bg-attention-bg p-3 text-attention-text">
        {error}
      </p>
    );
  }
  return done ? (
    <p role="status" className="mt-4 rounded-hm border border-rule p-3">
      {done}
    </p>
  ) : null;
}

/** The attribution lines of the data shown: small print wherever the data goes. AREA-5 reuses this. */
export function MarketAttribution({ lines }: { lines: readonly string[] }) {
  return (
    <div className="mt-6 border-t border-rule pt-3">
      <p className="type-caption text-label">Sumber data</p>
      {lines.map((l) => (
        <p key={l} className="type-caption text-label">
          {l}
        </p>
      ))}
    </div>
  );
}
