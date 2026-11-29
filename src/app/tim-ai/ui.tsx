// AI-29: the frame, the access gate and the status chip the Tim AI screens share. Server components.
import { Chip, Note, type ChipKind } from '@/components/data-state';
import { LockIcon, WarningIcon } from '@/components/icons';
import { Masthead } from '@/components/shell';
import { Link } from '@/components/ui';
import { teamAccess, type TeamAccessResult } from '@/lib/agents/access';
import { DONE, ERROR } from '@/lib/agents/labels';
import { CHIP_TEXT, type Chip as AgentChip } from '@/lib/agents/rules';
import { requireSession } from '@/lib/auth/session';
import { longDate, wibDate } from '@/lib/read/format';

import { NAV } from '../screens';

export async function openTeam(here: string) {
  const session = await requireSession(here);
  return { session, access: await teamAccess(session.token) };
}

export function TimFrame({ children, now = Date.now(), section = 'Tim AI' }: { children: React.ReactNode; now?: number; section?: string }) {
  return (
    <div className="@container bg-surface px-4 py-4 @min-[64rem]:px-8">
      <Masthead
        section={section}
        items={NAV}
        meta={`${longDate(wibDate(now))} · sumber: database AI web · semua saran agen bukan keputusan`}
        metaShort={longDate(wibDate(now))}
        navLabel="Bagian"
      />
      <main>{children}</main>
    </div>
  );
}

/** What a person without access, or while access cannot be read, is shown instead of the page; null when they may read. */
export function gate(access: TeamAccessResult): React.ReactNode | null {
  if (access.kind === 'ok') return null;
  if (access.kind === 'none') {
    return (
      <Note title="Anda belum punya akses ke Tim AI." icon={<LockIcon />} look="border-dashed border-ink">
        <div className="mt-3">
          <Link variant="action" arrow href="/minta-akses">
            Minta akses
          </Link>
        </div>
      </Note>
    );
  }
  return (
    <Note title="Akses Tim AI tidak bisa dibaca sekarang." icon={<WarningIcon />} look="border-attention-fill bg-attention-bg">
      Aplikasi Ops HYDROMART tidak menjawab, jadi tidak ada data Tim AI yang ditampilkan. Muat ulang sebentar lagi.
    </Note>
  );
}

const KIND: Record<AgentChip, ChipKind> = {
  AKTIF: 'complete',
  DIHENTIKAN: 'hold',
  DIKUNCI_ATASAN: 'hold',
  PLAFON_TERCAPAI: 'attention',
  BELUM_AKTIF: 'empty',
  BELUM_DIBANGUN: 'empty',
  DIBANGUN_MATI: 'empty',
};

export const StatusChip = ({ chip }: { chip: AgentChip }) => <Chip kind={KIND[chip]}>{CHIP_TEXT[chip]}</Chip>;

/** The result of the last action, from the query string: only the fixed codes of the tables are shown. */
export function Result({ e, ok }: { e?: string; ok?: string }) {
  const error = e && Object.hasOwn(ERROR, e) ? ERROR[e as keyof typeof ERROR] : null;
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

export const SUGGESTION_LABEL = 'Saran agen: bukan keputusan.';
