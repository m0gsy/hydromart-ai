// AI-13b: the frame, the access gate and the small form pieces the calon mitra screens share.
// Server components: forms post to server actions (actions.ts) and read nothing in the browser.
import { Note } from '@/components/data-state';
import { LockIcon, WarningIcon } from '@/components/icons';
import { Masthead } from '@/components/shell';
import { Link } from '@/components/ui';
import { requireSession } from '@/lib/auth/session';
import { attributionOn } from '@/lib/attribution/rules';
import { crmAccess, type CrmAccess } from '@/lib/crm/access';
import { docsConfig } from '@/lib/docs/config';
import { DONE, REFUSAL } from '@/lib/crm/labels';
import { QUEUE_NAME, isQueue } from '@/lib/leads/queue';
import { shortId, type PicPerson } from '@/lib/crm/pics';
import { bookingOn } from '@/lib/wa/sales/booking';
import { longDate, wibDate } from '@/lib/read/format';

import { CRM_NAV, NAV } from '../screens';

export async function openCrm(here: string) {
  const session = await requireSession(here);
  const access = await crmAccess(session.token);
  return { session, access };
}

/** The Calon mitra link is in the navigation only for someone the CRM lets in (access is not none or unavailable). */
export function CrmFrame({ access, children, now = Date.now() }: { access: CrmAccess; children: React.ReactNode; now?: number }) {
  return (
    <div className="@container bg-surface px-4 py-4 @min-[64rem]:px-8">
      <Masthead
        section="Calon mitra"
        items={access.kind === 'full' || access.kind === 'aggregate' ? CRM_NAV : NAV}
        meta={`${longDate(wibDate(now))} · sumber: database AI web, hanya untuk badan hukum Anda`}
        metaShort={longDate(wibDate(now))}
        navLabel="Bagian"
      />
      <main>{children}</main>
    </div>
  );
}

export function SubNav({ access, current }: { access: CrmAccess; current: 'daftar' | 'ringkasan' | 'laporan' | 'baru' | 'setelan' | 'wa' | 'jadwal' | 'sumber' | 'kode' | 'mitra-aktif' }) {
  if (access.kind !== 'full' && access.kind !== 'aggregate') return null;
  const items: { key: typeof current; label: string; href: string }[] = [
    ...(access.kind === 'full' ? [{ key: 'daftar' as const, label: 'Daftar', href: '/calon-mitra' }] : []),
    { key: 'ringkasan', label: 'Ringkasan', href: '/calon-mitra/ringkasan' },
    { key: 'wa', label: 'WhatsApp nomor 3', href: '/calon-mitra/wa' },
    ...(access.kind === 'full' && bookingOn() ? [{ key: 'jadwal' as const, label: 'Jadwal', href: '/calon-mitra/jadwal' }] : []),
    { key: 'laporan', label: 'Laporan mingguan', href: '/calon-mitra/laporan' },
    // AI-17: only while ATTRIBUTION_ENABLED is set.
    ...(attributionOn() ? [{ key: 'sumber' as const, label: 'Sumber dan biaya', href: '/calon-mitra/sumber' }, ...(access.kind === 'full' ? [{ key: 'kode' as const, label: 'Kode referral', href: '/calon-mitra/kode' }] : [])] : []),
    // AI-28: only while UPSELL_ENABLED is set.
    ...(docsConfig().upsell ? [{ key: 'mitra-aktif' as const, label: 'Mitra aktif', href: '/calon-mitra/mitra-aktif' }] : []),
    ...(access.kind === 'full' ? [{ key: 'baru' as const, label: 'Calon mitra baru', href: '/calon-mitra/baru' }, { key: 'setelan' as const, label: 'Setelan', href: '/calon-mitra/setelan' }] : []),
  ];
  return (
    <nav aria-label="Calon mitra" className="mt-4 flex flex-wrap gap-x-6 border-b border-rule">
      {items.map((i) => (
        <Link key={i.key} href={i.href} variant="action" aria-current={i.key === current ? 'page' : undefined} className={i.key === current ? 'font-semibold no-underline' : ''}>
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

/**
 * What a person who may not use the page is told, or null when they may. `aggregate` may use the
 * pages that pass `allowAggregate`; every other state reads no data.
 */
export function blocked(access: CrmAccess, allowAggregate: boolean): React.ReactNode | null {
  if (access.kind === 'full' || (access.kind === 'aggregate' && allowAggregate)) return null;
  if (access.kind === 'none' && access.reason === 'no-capability') {
    return (
      <Note title="Anda belum punya akses ke CRM calon mitra." icon={<LockIcon />} look="border-dashed border-ink">
        <div className="mt-3">
          <Link variant="action" arrow href="/minta-akses?untuk=franchise">
            Minta akses
          </Link>
        </div>
      </Note>
    );
  }
  // no-legal-entity has two causes that look the same from here: no ACTIVE legal entity exists yet
  // (SUPER_ADMIN, who gets every active one, lands here too), or the role was given none.
  if (access.kind === 'none') {
    return (
      <Note title="Belum ada badan hukum yang terbuka untuk Anda di CRM calon mitra." icon={<LockIcon />} look="border-dashed border-ink">
        Badan hukum dan izinnya per peran diatur di aplikasi HYDROMART, menu HQ, Badan hukum. Jika belum ada badan
        hukum aktif, tambahkan dulu di sana; jika sudah ada, minta SUPER_ADMIN memberi izin untuk peran Anda.
      </Note>
    );
  }
  if (access.kind === 'aggregate') {
    return (
      <Note title="Peran Anda hanya boleh melihat ringkasan." icon={<LockIcon />} look="border-dashed border-ink">
        <div className="mt-3">
          <Link variant="action" arrow href="/calon-mitra/ringkasan">
            Buka ringkasan
          </Link>
        </div>
      </Note>
    );
  }
  return (
    <Note title="Data calon mitra tidak bisa dibaca sekarang." icon={<WarningIcon />} look="border-attention-fill bg-attention-bg">
      Aplikasi Ops HYDROMART tidak menjawab, jadi tidak ada data calon mitra yang ditampilkan. Muat ulang sebentar lagi.
      <div className="mt-3">
        <Link variant="action" href="/calon-mitra">
          Muat ulang
        </Link>
      </div>
    </Note>
  );
}

/** The result of the last action, from the query string: only fixed keys of the tables are shown. */
export function Result({ e, ok, d }: { e?: string; ok?: string; d?: string }) {
  const refusal = e && Object.hasOwn(REFUSAL, e) ? REFUSAL[e] : null;
  const done = ok && Object.hasOwn(DONE, ok) ? DONE[ok] : null;
  const date = d && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d) ? d : null;
  if (refusal) {
    return (
      <p role="alert" className="mt-4 rounded-hm border border-attention-fill bg-attention-bg p-3 text-attention-text">
        {refusal}
        {e === 'COOLING_OFF_NOT_MET' && date ? ` Paling cepat ${longDate(date)}.` : ''}
      </p>
    );
  }
  return done ? (
    <p role="status" className="mt-4 rounded-hm border border-rule p-3">
      {done}
    </p>
  ) : null;
}

/** The first value of a query parameter. */
export const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const FIELD =
  'min-h-12 w-full rounded-hm border border-ink bg-surface px-3 text-ink placeholder:text-label focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-data';
const BUTTON =
  'inline-flex min-h-12 cursor-pointer items-center justify-center rounded-hm px-5 font-semibold focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-data';

export function Field({ label, name, type = 'text', required = false, defaultValue, hint, maxLength, min, max }: {
  label: string;
  name: string;
  type?: string;
  required?: boolean;
  defaultValue?: string | number;
  hint?: string;
  maxLength?: number;
  min?: number;
  max?: number;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="type-label text-ink">{label}</span>
      <input name={name} type={type} required={required} defaultValue={defaultValue} maxLength={maxLength} min={min} max={max} className={FIELD} />
      {hint ? <span className="type-caption text-label">{hint}</span> : null}
    </label>
  );
}

export function Area({ label, name, required = false, maxLength = 2000, defaultValue }: { label: string; name: string; required?: boolean; maxLength?: number; defaultValue?: string }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="type-label text-ink">{label}</span>
      <textarea name={name} required={required} maxLength={maxLength} defaultValue={defaultValue} rows={3} className={`${FIELD} py-3`} />
    </label>
  );
}

export function Pick({ label, name, options, defaultValue, empty }: {
  label: string;
  name: string;
  options: Record<string, string>;
  defaultValue?: string;
  /** A first choice that means "none", with this text. */
  empty?: string;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="type-label text-ink">{label}</span>
      <select name={name} defaultValue={defaultValue} className={FIELD}>
        {empty ? <option value="">{empty}</option> : null}
        {Object.entries(options).map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Submit({ children, tone = 'primary' }: { children: React.ReactNode; tone?: 'primary' | 'secondary' }) {
  return (
    <button type="submit" className={`${BUTTON} ${tone === 'primary' ? 'bg-data text-surface hover:bg-data-strong' : 'border border-ink bg-surface text-ink hover:bg-paper'}`}>
      {children}
    </button>
  );
}

/** A form that posts to a server action, with the hidden ids it needs. */
export function Act({ action, hidden = {}, children, className = 'mt-3 flex max-w-xl flex-col gap-3', enctype }: {
  action: (form: FormData) => Promise<void>;
  hidden?: Record<string, string>;
  children: React.ReactNode;
  className?: string;
  enctype?: 'multipart/form-data';
}) {
  return (
    <form action={action} className={className} encType={enctype}>
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      {children}
    </form>
  );
}

export { shortId };

/** The options of a PIC picker: the caller first (as Anda), then the people hydromart lists; a current PIC it does not list keeps a short id. */
export function picOptions(people: readonly PicPerson[], me: string, current?: string): Record<string, string> {
  const out: Record<string, string> = { [me]: 'Anda' };
  for (const p of people) if (p.id !== me) out[p.id] = p.fullName;
  if (current && !(current in out)) out[current] = isQueue(current) ? QUEUE_NAME : shortId(current);
  return out;
}
