'use client';

// The approval inbox's two interactive parts: the queue by category, and the checks a draft
// must pass before "Setujui" can be pressed.
import { useId, useState } from 'react';
import { Tab, TabList, TabPanel, Tabs } from 'react-aria-components';

import { Chip, Note, type ChipKind } from './data-state';
import { CheckCircleIcon, InfoIcon, WarningIcon } from './icons';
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
            className={`type-label flex min-h-12 cursor-pointer items-center rounded-hm border border-ink px-3 text-ink data-hovered:bg-paper data-selected:bg-ink data-selected:text-surface ${FOCUS}`}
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

/** `code` (AK-7a) is the key of an automatic check a revision request may name as the rule that failed. */
export type RuleCheck = { result: 'pass' | 'manual' | 'fail'; text: string; automatic?: boolean; code?: string };

/**
 * Whether a draft may be approved: every check passed, and every manual one ticked on its own
 * (`ticked` holds the positions of the ticked checks). One tick may never stand for two checks.
 */
export function canApprove(checks: RuleCheck[], ticked: ReadonlySet<number>): boolean {
  return checks.every((c, i) => c.result === 'pass' || (c.result === 'manual' && ticked.has(i)));
}

/** Where the two answers post to. `hidden` goes to both forms; `approveHidden` only to "Setujui" (its version token). */
export type Decide = {
  approve: (form: FormData) => Promise<void>;
  reject: (form: FormData) => Promise<void>;
  /** AK-7a "Minta revisi": posts the note (and the rule picked, if any) to the item's revision action. */
  revise?: (form: FormData) => Promise<void>;
  hidden: Record<string, string>;
  approveHidden?: Record<string, string>;
};

const Hidden = ({ fields }: { fields: Record<string, string> }) =>
  Object.entries(fields).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />);

/**
 * The ad-rule checks, the revision note and the two answers. Without `decide` the answers are the kit's
 * sample buttons; with it they post to the owner screens' server actions; `readOnly` (a sentence) hides
 * the note and the buttons for a reader who may not decide.
 */
export function ApprovalForm({
  checks,
  noteLabel,
  note,
  decide,
  readOnly,
  rejectLabel = 'Tolak',
  ruleName = 'aturan iklan',
  dataAt,
  hint,
}: {
  checks: RuleCheck[];
  noteLabel: string;
  note?: string;
  decide?: Decide;
  readOnly?: React.ReactNode;
  rejectLabel?: string;
  /** What the checks are of: "aturan iklan" for an ad or a video, another name for the other kinds. */
  ruleName?: string;
  /** "09.30 WIB": when the checks were run, written under the summary. */
  dataAt?: string;
  /** Under the attention box: what to do about it. */
  hint?: string;
}) {
  const [ticked, setTicked] = useState<ReadonlySet<number>>(new Set());
  const noteId = useId();
  const tick = (i: number, on: boolean) =>
    setTicked((was) => {
      const next = new Set(was);
      if (on) next.add(i);
      else next.delete(i);
      return next;
    });
  const count = (result: RuleCheck['result']) => checks.filter((c) => c.result === result).length;
  const ok = canApprove(checks, ticked);
  // Without `decide` (the /kit sample) the form shows the live layout of an item that can be revised.
  const canRevise = decide ? Boolean(decide.revise) : true;
  const blocked = count('fail') > 0 && canRevise;
  const revise = !canRevise ? null : decide?.revise ? (
    <Button variant={blocked ? 'primary' : 'secondary'} type="submit" form={noteId} formAction={decide.revise}>
      Minta revisi
    </Button>
  ) : (
    <Button variant={blocked ? 'primary' : 'secondary'}>Minta revisi</Button>
  );
  const failedRules = checks.filter((c) => c.result === 'fail' && c.code);
  // What still stands between the draft and "Setujui": failed checks first (the design counts only those), else the manual ones not ticked yet.
  const failed = count('fail');
  const unticked = checks.filter((c, i) => c.result === 'manual' && !ticked.has(i)).length;
  return (
    <>
      <section className="flex flex-col gap-2 rounded-hm bg-paper p-4">
        <h2 className="type-h3">Apakah sudah memenuhi {ruleName}?</h2>
        <p>
          {count('pass')} lolos, {count('manual')} cek manual, {count('fail')} belum lolos.
        </p>
        <p className="type-kicker text-text-2">Pemeriksaan otomatis oleh AI{dataAt ? `, data per ${dataAt}` : ''}. Anda yang memutuskan.</p>
        <ul className="divide-y divide-rule border-t border-rule">
          {checks.map((c, i) => (
            <li key={`${i}:${c.text}`} className="py-2">
              {c.result === 'manual' ? (
                <Checkbox isSelected={ticked.has(i)} onChange={(on) => tick(i, on)}>
                  <span className="inline-flex items-center gap-1.5 font-bold text-accent">
                    <InfoIcon /> Cek manual
                  </span>{' '}
                  {c.text}
                </Checkbox>
              ) : (
                <p className="flex items-start gap-2">
                  {c.result === 'pass' ? (
                    <CheckCircleIcon className="mt-1 size-4 text-accent" />
                  ) : (
                    <WarningIcon className="mt-1 size-4 text-attention-text" />
                  )}
                  <span>
                    <strong className={c.result === 'pass' ? 'text-accent' : 'text-attention-text'}>
                      {c.result === 'pass' ? (c.automatic ? 'Lolos, otomatis' : 'Lolos') : 'Belum lolos'}
                    </strong>{' '}
                    {c.text}
                  </span>
                </p>
              )}
            </li>
          ))}
        </ul>
        {ok ? null : (
          <div role="status" className="flex flex-col gap-1 rounded-control bg-attention-bg p-3 text-attention-text">
            <p className="flex items-start gap-2 font-bold">
              <WarningIcon className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 flex-1">Belum bisa disetujui: {failed > 0 ? `${failed} butir ${ruleName} belum lolos` : `${unticked} butir cek manual belum dicek`}</span>
            </p>
            {hint ? <p>{hint}</p> : null}
          </div>
        )}
      </section>
      {readOnly !== undefined ? (
        <section className="rounded-hm bg-paper p-4">{readOnly}</section>
      ) : (
        <section className="flex flex-col gap-4 rounded-hm bg-paper p-4">
          {decide ? (
            <form id={noteId} action={decide.reject}>
              <Hidden fields={decide.hidden} />
              <NoteField label={noteLabel} defaultValue={note} name="catatan" />
              {decide.revise && failedRules.length > 0 ? (
                <label className="flex flex-col gap-2">
                  <span className="type-label text-ink">Aturan yang belum lolos (boleh dikosongkan)</span>
                  <select name="aturan" defaultValue="" className="min-h-12 rounded-control border border-ink bg-paper px-3 text-ink">
                    <option value="">Tidak menyebut aturan</option>
                    {failedRules.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.text}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </form>
          ) : (
            <NoteField label={noteLabel} defaultValue={note} />
          )}
          {/* PDF pages 11 and 12: when a failed rule blocks approval, "Minta revisi" is the filled button and comes first. */}
          <div className="grid grid-cols-2 gap-3 @min-[48rem]:flex">
            {blocked ? revise : null}
            {decide ? (
              <form action={decide.approve} className="contents">
                <Hidden fields={{ ...decide.hidden, ...decide.approveHidden }} />
                <Button type="submit" variant={ok ? 'primary' : 'locked'} isDisabled={!ok}>
                  Setujui
                </Button>
              </form>
            ) : (
              <Button variant={ok ? 'primary' : 'locked'} isDisabled={!ok}>
                Setujui
              </Button>
            )}
            {blocked ? null : revise}
            <Button variant="secondary" type={decide ? 'submit' : 'button'} form={decide ? noteId : undefined}>
              {rejectLabel}
            </Button>
          </div>
          <p className="type-caption text-text-2">Tombol Setujui aktif setelah semua butir otomatis lolos dan butir manual sudah dicek.</p>
        </section>
      )}
    </>
  );
}
