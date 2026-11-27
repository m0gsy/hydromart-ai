// AREA-5: the frame and the small pieces of the Wilayah page. Server components, no client code.
import { Masthead } from '@/components/shell';
import { Link } from '@/components/ui';
import { ASSUMED_CHIP } from '@/lib/area/wilayah';
import type { Hm } from '@/lib/area/wilayah-read';
import { longDate, wibDate } from '@/lib/read/format';

import { NAV } from '../screens';

export function WilayahFrame({ children, now = Date.now() }: { children: React.ReactNode; now?: number }) {
  return (
    <div className="@container bg-surface px-4 py-4 @min-[64rem]:px-8">
      <Masthead
        section="Wilayah"
        items={NAV}
        meta={`${longDate(wibDate(now))} · sumber: data pasar terbuka, asumsi yang diketik, dan Aplikasi Ops HYDROMART`}
        metaShort={longDate(wibDate(now))}
        navLabel="Bagian"
      />
      <nav aria-label="Wilayah" className="mt-3 flex flex-wrap gap-x-6 gap-y-1">
        <Link href="/data-pasar">Data pasar</Link>
        <Link href="/data-pasar/asumsi">Asumsi harga dan biaya</Link>
      </nav>
      <main>{children}</main>
    </div>
  );
}

export const HELD = 'ditahan (kurang dari 3)';
export const NONE = 'belum ada data';
export { ASSUMED_CHIP };

/** A hydromart figure: the number, "ditahan" or "belum ada data", never a silent 0. */
export const show = (h: Hm, f: (n: number) => string): string => (h.kind === 'value' ? f(h.v) : h.kind === 'held' ? HELD : NONE);

/** A line under a table about one source, when it is not plainly there. */
export function SourceNotes({ notes }: { notes: [string, string | null][] }) {
  const shown = notes.filter((n): n is [string, string] => n[1] !== null);
  return shown.length === 0 ? null : (
    <ul className="mt-2">
      {shown.map(([name, note]) => (
        <li key={name} className="type-caption text-label">{`${name}: ${note}`}</li>
      ))}
    </ul>
  );
}
