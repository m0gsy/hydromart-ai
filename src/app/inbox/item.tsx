'use client';

// One row of the inbox: its rule checks (manual ones are ticked here) and the link to the screen
// where the decision is made. The link is live only when canApprove says so; nothing is decided here.
import { useState } from 'react';

import { canApprove, type RuleCheck } from '@/components/approval';
import { Chip } from '@/components/data-state';
import { CheckIcon, WarningIcon } from '@/components/icons';
import { Checkbox, Link } from '@/components/ui';

export type InboxRow = {
  key: string;
  kindLabel: string;
  title: string;
  created: string;
  due: string;
  overdue: boolean;
  escalatedTo: string | null;
  href: string;
  checks: RuleCheck[];
};

export function InboxItem({ row }: { row: InboxRow }) {
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const tick = (i: number, on: boolean) =>
    setTicked((was) => {
      const next = new Set(was);
      if (on) next.add(i);
      else next.delete(i);
      return next;
    });
  const ready = canApprove(row.checks, ticked);
  return (
    <li className="flex flex-col gap-2 p-3">
      <p className="type-kicker text-text-2">{row.kindLabel}</p>
      <p className="font-semibold">{row.title}</p>
      <p className="type-caption text-text-2">
        Diajukan {row.created} · jatuh tempo {row.due}
      </p>
      <div className="flex flex-wrap gap-2">
        {row.escalatedTo ? <Chip kind="attention">Dieskalasi ke {row.escalatedTo}</Chip> : null}
        {row.overdue ? <Chip kind="attention">Lewat jatuh tempo</Chip> : <Chip kind="plain">Menunggu</Chip>}
      </div>
      <ul className="divide-y divide-rule border-t border-rule">
        {row.checks.map((c, i) => (
          <li key={`${i}:${c.text}`} className="py-2">
            {c.result === 'manual' ? (
              <Checkbox isSelected={ticked.has(i)} onChange={(on) => tick(i, on)}>
                <strong>Cek manual:</strong> {c.text}
              </Checkbox>
            ) : (
              <p className="flex items-start gap-2">
                {c.result === 'pass' ? <CheckIcon className="mt-1 size-4 text-data" /> : <WarningIcon className="mt-1 size-4 text-attention-text" />}
                <span>
                  <strong className={c.result === 'pass' ? 'text-data' : 'text-attention-text'}>{c.result === 'pass' ? 'Lolos:' : 'Belum lolos:'}</strong> {c.text}
                  {c.automatic ? <span className="type-caption text-label"> · otomatis</span> : null}
                </span>
              </p>
            )}
          </li>
        ))}
      </ul>
      <div>
        {ready ? (
          <Link variant="action" arrow href={row.href}>
            Buka dan putuskan
          </Link>
        ) : (
          <>
            <span aria-disabled="true" className="inline-flex min-h-12 items-center text-text-2">
              Buka dan putuskan (selesaikan pemeriksaan dulu)
            </span>
            {row.checks.some((c) => c.result === 'fail') ? (
              <p className="type-caption text-label">
                {row.checks.some((c) => c.result === 'fail' && c.text.startsWith('Depot'))
                  ? 'Depot sedang quality hold. Putuskan setelah hold selesai.'
                  : 'Ada pemeriksaan otomatis yang belum lolos, jadi tidak bisa disetujui. Tolak atau perbaiki lewat halaman Klaim atau Konten.'}
              </p>
            ) : null}
          </>
        )}
      </div>
    </li>
  );
}
