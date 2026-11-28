// SA-3: the gate and the small pieces the Sales inbox screens share (server components).
import { Chip, Note, type ChipKind } from '@/components/data-state';
import { WarningIcon } from '@/components/icons';
import type { CrmAccess } from '@/lib/crm/access';
import { type WaConfigResult } from '@/lib/wa/config';
import { SALES_DONE, SALES_ERROR, SALES_TAB_LABEL, SALES_TABS, entityRefusal, type SalesTab } from '@/lib/wa/sales/inbox-rules';
import { Link } from '@/components/ui';

import { blocked } from '../ui';

/**
 * What a person who may not open the inbox is told, or null when they may. Order: no CRM access, number 3 off (not
 * even enabled), enabled but not ready (the names of what is missing only for people who hold settings), and an entity
 * of number 3 that this person's CRM does not open.
 */
export function waGate(access: CrmAccess, cfg: WaConfigResult): React.ReactNode | null {
  const stop = blocked(access, true);
  if (stop || (access.kind !== 'full' && access.kind !== 'aggregate')) return stop;
  if (!cfg.ready && !cfg.enabled) {
    return (
      <Note title="WhatsApp nomor 3 belum dibuka." icon={<WarningIcon />} look="border-dashed border-ink">
        Nomor ini belum diaktifkan di server, jadi belum ada percakapan.
      </Note>
    );
  }
  if (!cfg.ready) {
    const reason = access.kind === 'full' && access.settings ? entityRefusal(process.env) : null;
    return (
      <Note title="WhatsApp nomor 3 belum siap." icon={<WarningIcon />} look="border-attention-fill bg-attention-bg">
        Konfigurasi belum lengkap, jadi belum ada percakapan.
        {access.kind === 'full' && access.settings ? (
          <div className="mt-3">
            <Link variant="action" arrow href="/calon-mitra/setelan">
              Lihat yang kurang
            </Link>
          </div>
        ) : null}
        {reason ? <p className="mt-2">{reason}</p> : null}
      </Note>
    );
  }
  if (!access.legalEntities.some((e) => e.id === cfg.legalEntityId)) {
    return (
      <Note title="Badan hukum WhatsApp nomor 3 tidak terbuka untuk Anda." icon={<WarningIcon />} look="border-dashed border-ink">
        Percakapan nomor 3 ada di badan hukum yang tidak termasuk izin Anda.
      </Note>
    );
  }
  return null;
}

export function WaTabs({ current }: { current: SalesTab }) {
  return (
    <nav aria-label="Inbox WhatsApp nomor 3" className="mt-4 flex flex-wrap gap-x-6 border-b border-rule">
      {SALES_TABS.map((t) => (
        <Link key={t} href={`/calon-mitra/wa?tab=${t}`} variant="action" aria-current={t === current ? 'page' : undefined} className={t === current ? 'font-semibold no-underline' : ''}>
          {SALES_TAB_LABEL[t]}
        </Link>
      ))}
    </nav>
  );
}

const STATE: Record<'BOT' | 'WAITING_CS' | 'WITH_CS' | 'CLOSED', { kind: ChipKind; text: string }> = {
  WAITING_CS: { kind: 'empty', text: 'Menunggu Sales' },
  WITH_CS: { kind: 'note', text: 'Dengan Sales' },
  BOT: { kind: 'plain', text: 'Bot' },
  CLOSED: { kind: 'complete', text: 'Selesai' },
};
export const SalesStateChip = ({ state }: { state: keyof typeof STATE }) => <Chip kind={STATE[state].kind}>{STATE[state].text}</Chip>;

/** The result of the last action, from the query string: only the fixed codes of cs-rules.ts are shown, worded for number 3. */
export function WaResult({ e, ok, takenBy }: { e?: string; ok?: string; takenBy?: string | null }) {
  const error = e && Object.hasOwn(SALES_ERROR, e) ? (e === 'TAKEN' && takenBy ? `Sudah diambil ${takenBy}` : SALES_ERROR[e as keyof typeof SALES_ERROR]) : null;
  const done = ok && Object.hasOwn(SALES_DONE, ok) ? SALES_DONE[ok as keyof typeof SALES_DONE] : null;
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
