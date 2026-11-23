'use client';

// The approval inbox's two interactive parts: the queue by category, and the checks a draft
// must pass before "Setujui" can be pressed.
import { useState } from 'react';
import { Tab, TabList, TabPanel, Tabs } from 'react-aria-components';

import { Chip, Note, type ChipKind } from './data-state';
import { CheckIcon, WarningIcon } from './icons';
import { Button, Checkbox, FOCUS, NoteField } from './ui';

export type QueueItem = { title: string; meta: string; status: { kind: ChipKind; text: string }; open?: boolean };
export type QueueGroup = { id: string; label: string; items: QueueItem[]; empty: { title: string; body: string } };

/** What waits for this person, one tab per category; an empty queue says so instead of 0 rows. */
export function ApprovalQueue({ groups, label }: { groups: QueueGroup[]; label: string }) {
  return (
    <Tabs defaultSelectedKey={groups[0]?.id}>
      <TabList aria-label={label} className="flex flex-wrap gap-2">
        {groups.map((g) => (
          <Tab
            key={g.id}
            id={g.id}
            className={`type-label flex min-h-11 cursor-pointer items-center rounded-hm border border-ink px-3 text-ink data-hovered:bg-paper data-selected:bg-ink data-selected:text-surface ${FOCUS}`}
          >
            {g.label} · {g.items.length}
          </Tab>
        ))}
      </TabList>
      {groups.map((g) => (
        <TabPanel
          key={g.id}
          id={g.id}
          className={`mt-3 ${FOCUS}`}
        >
          {g.items.length > 0 ? (
            <ul className="divide-y divide-rule border-y border-rule">
              {g.items.map((item) => (
                <li key={item.title} aria-current={item.open ? 'true' : undefined} className={`flex flex-col gap-1 p-3 ${item.open ? 'bg-info-bg' : ''}`}>
                  <p className="font-semibold">{item.title}</p>
                  <p className="type-caption text-text-2">{item.meta}</p>
                  <div>
                    <Chip kind={item.status.kind}>{item.status.text}</Chip>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <Note title={g.empty.title}>{g.empty.body}</Note>
          )}
        </TabPanel>
      ))}
    </Tabs>
  );
}

export type RuleCheck = { result: 'pass' | 'manual' | 'fail'; text: string; automatic?: boolean };

/**
 * Whether a draft may be approved: every check passed, and every manual one ticked on its own
 * (`ticked` holds the positions of the ticked checks). One tick may never stand for two checks.
 */
export function canApprove(checks: RuleCheck[], ticked: ReadonlySet<number>): boolean {
  return checks.every((c, i) => c.result === 'pass' || (c.result === 'manual' && ticked.has(i)));
}

/** The ad-rule checks, the revision note and the two answers. */
export function ApprovalForm({ checks, noteLabel, note }: { checks: RuleCheck[]; noteLabel: string; note?: string }) {
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const tick = (i: number, on: boolean) =>
    setTicked((was) => {
      const next = new Set(was);
      if (on) next.add(i);
      else next.delete(i);
      return next;
    });
  const count = (result: RuleCheck['result']) => checks.filter((c) => c.result === result).length;
  return (
    <>
      <section className="flex flex-col gap-2 border-t border-ink pt-4">
        <h2 className="type-h3">Apakah draft lolos aturan iklan?</h2>
        <p>
          {count('pass')} lolos, {count('manual')} perlu cek manual, {count('fail')} belum lolos.
        </p>
        <p className="type-kicker text-text-2">Pemeriksaan otomatis oleh AI, data per 09.30 WIB. Anda yang memutuskan.</p>
        <ul className="divide-y divide-rule border-t border-rule">
          {checks.map((c, i) => (
            <li key={`${i}:${c.text}`} className="py-2">
              {c.result === 'manual' ? (
                <Checkbox isSelected={ticked.has(i)} onChange={(on) => tick(i, on)}>
                  <strong>Cek manual:</strong> {c.text}
                </Checkbox>
              ) : (
                <p className="flex items-start gap-2">
                  {c.result === 'pass' ? (
                    <CheckIcon className="mt-1 size-4 text-data" />
                  ) : (
                    <WarningIcon className="mt-1 size-4 text-attention-text" />
                  )}
                  <span>
                    <strong className={c.result === 'pass' ? 'text-data' : 'text-attention-text'}>
                      {c.result === 'pass' ? 'Lolos:' : 'Belum lolos:'}
                    </strong>{' '}
                    {c.text}
                    {c.automatic ? <span className="type-caption text-label"> · otomatis</span> : null}
                  </span>
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>
      <section className="flex flex-col gap-4 border-t border-ink pt-4">
        <NoteField label={noteLabel} defaultValue={note} />
        {/* Sending either answer belongs to the PR that owns approvals; the rule above is real. */}
        <div className="grid grid-cols-2 gap-3 @min-[48rem]:flex">
          <Button isDisabled={!canApprove(checks, ticked)}>Setujui</Button>
          <Button>Minta revisi</Button>
        </div>
        <p className="type-caption text-text-2">Setujui aktif setelah semua butir lolos dan cek manual dicentang.</p>
      </section>
    </>
  );
}
