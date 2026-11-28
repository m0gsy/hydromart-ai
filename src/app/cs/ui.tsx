// AI-11: the frame, the access gate and the small pieces the CS inbox screens share. Server components.
import { notFound } from 'next/navigation';

import { Chip, Note, type ChipKind } from '@/components/data-state';
import { LockIcon, WarningIcon } from '@/components/icons';
import { Masthead } from '@/components/shell';
import { Link } from '@/components/ui';
import { requireSession } from '@/lib/auth/session';
import { longDate, wibDate } from '@/lib/read/format';
import { csAccess, waOn, type CsAccessResult } from '@/lib/wa/access';
import { DONE, ERROR, TAB_LABEL, TABS, type Tab } from '@/lib/wa/cs-rules';

import { NAV } from '../screens';

/** Every CS screen is a 404 while WA2_ENABLED is blank, before anything is read. */
export async function openCs(here: string) {
  if (!waOn()) notFound();
  const session = await requireSession(here);
  return { session, access: await csAccess(session.token) };
}

export function CsFrame({ children, now = Date.now() }: { children: React.ReactNode; now?: number }) {
  return (
    <div className="@container bg-surface px-4 py-4 @min-[64rem]:px-8">
      <Masthead
        section="CS"
        items={NAV}
        meta={`${longDate(wibDate(now))} · sumber: database AI web, percakapan WhatsApp nomor 2`}
        metaShort={longDate(wibDate(now))}
        navLabel="Bagian"
      />
      <main>{children}</main>
    </div>
  );
}

/** What a person without access, or while access cannot be read, sees instead of the page; null when they may read. */
export function csGate(access: CsAccessResult): React.ReactNode | null {
  if (access.kind === 'ok') return null;
  if (access.kind === 'none') {
    return (
      <Note title="Anda belum punya akses ke Inbox CS." icon={<LockIcon />} look="border-dashed border-ink">
        <div className="mt-3">
          <Link variant="action" arrow href="/minta-akses">
            Minta akses
          </Link>
        </div>
      </Note>
    );
  }
  return (
    <Note title="Akses Inbox CS tidak bisa dibaca sekarang." icon={<WarningIcon />} look="border-attention-fill bg-attention-bg">
      Aplikasi Ops HYDROMART tidak menjawab, jadi tidak ada percakapan yang ditampilkan. Muat ulang sebentar lagi.
    </Note>
  );
}

/** Enabled but the key set is incomplete: there is no entity to read yet. The names are on /cs/setelan, for managers. */
export function notReady(manage: boolean): React.ReactNode {
  return (
    <Note title="WhatsApp nomor 2 belum siap." icon={<WarningIcon />} look="border-attention-fill bg-attention-bg">
      Konfigurasi belum lengkap, jadi belum ada percakapan.
      {manage ? (
        <div className="mt-3">
          <Link variant="action" arrow href="/cs/setelan">
            Lihat yang kurang
          </Link>
        </div>
      ) : null}
    </Note>
  );
}

export function CsNav({ current, manage }: { current: Tab | 'setelan'; manage: boolean }) {
  return (
    <nav aria-label="Inbox CS" className="mt-4 flex flex-wrap gap-x-6 border-b border-rule">
      {TABS.map((t) => (
        <Link key={t} href={`/cs?tab=${t}`} variant="action" aria-current={t === current ? 'page' : undefined} className={t === current ? 'font-semibold no-underline' : ''}>
          {TAB_LABEL[t]}
        </Link>
      ))}
      {manage ? (
        <Link href="/cs/setelan" variant="action" aria-current={current === 'setelan' ? 'page' : undefined} className={current === 'setelan' ? 'font-semibold no-underline' : ''}>
          Setelan
        </Link>
      ) : null}
    </nav>
  );
}

export const STATE_CHIP: Record<'BOT' | 'WAITING_CS' | 'WITH_CS' | 'CLOSED', { kind: ChipKind; text: string }> = {
  WAITING_CS: { kind: 'empty', text: 'Menunggu' },
  WITH_CS: { kind: 'note', text: 'Dengan CS' },
  BOT: { kind: 'plain', text: 'Bot' },
  CLOSED: { kind: 'complete', text: 'Selesai' },
};
export const StateChip = ({ state }: { state: keyof typeof STATE_CHIP }) => <Chip kind={STATE_CHIP[state].kind}>{STATE_CHIP[state].text}</Chip>;

/** The result of the last action, from the query string: only the fixed codes of cs-rules.ts are shown. */
export function Result({ e, ok, takenBy }: { e?: string; ok?: string; takenBy?: string | null }) {
  const error = e && Object.hasOwn(ERROR, e) ? (e === 'TAKEN' && takenBy ? `Sudah diambil ${takenBy}` : ERROR[e as keyof typeof ERROR]) : null;
  const done = ok && Object.hasOwn(DONE, ok) ? DONE[ok as keyof typeof DONE] : null;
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

/** The cap banner of /cs and /cs/setelan: 80 % reached, or the cap itself. */
export function CapBanner({ level }: { level: 'WARN' | 'STOP' | null }) {
  if (!level) return null;
  return (
    <p role="status" className="mt-4 rounded-hm border border-attention-fill bg-attention-bg p-3 text-attention-text">
      {level === 'STOP' ? 'Batas pesan bulan ini tercapai. Pengiriman berhenti; pesan masuk tetap tersimpan.' : 'Pemakaian pesan bulan ini sudah 80% dari batas.'}
    </p>
  );
}
