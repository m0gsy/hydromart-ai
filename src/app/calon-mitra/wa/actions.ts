'use server';

// SA-3: the writes of the Sales inbox on number 3. Every action is a 404 while WA3_ENABLED is blank, checks the session,
// asks hydromart for the person's CRM access AGAIN (a form posted after a grant was taken back must not work), refuses
// anything but `full`, and refuses when number 3's legal entity is not one of the person's. The person is the session's,
// never a field of the form. The decisions are src/lib/wa/cs.ts (the same code as number 2, given number 3's config) and
// src/lib/wa/sales/inbox.ts; what happened travels back as a fixed code in the query string, never as text.
import { notFound, redirect } from 'next/navigation';

import { requireSession } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import { picCandidates, shortId } from '@/lib/crm/pics';
import type { Ctx } from '@/lib/crm/service';
import { prisma } from '@/lib/db';
import { waOn } from '@/lib/wa/access';
import { waConfig } from '@/lib/wa/config';
import { close, markTemplate, release, reopen, replyText, setCap, setPaused, type Res, type Who } from '@/lib/wa/cs';
import { passChat, sendTemplate, setAutomation, setSequenceCap, setSequencePaused, stopAutomation, takeChat } from '@/lib/wa/sales/inbox';
import type { WaDeps } from '@/lib/wa/send';

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const chatPath = (form: FormData) => {
  const id = text(form, 'id');
  return UUID.test(id) ? `/calon-mitra/wa/${id}` : '/calon-mitra/wa';
};

type Run = (c: { deps: WaDeps; ctx: Ctx; who: Who; token: string }, id: string) => Promise<Res>;
const SETTINGS = '/calon-mitra/setelan';

/** `param`: the query keys of the answer (`e`/`ok`, or `wae`/`waok` on the settings page, which has its own `e`/`ok`). */
async function act(path: string, run: Run, id = '', param: 'e' | 'wae' = 'e', settings = false): Promise<never> {
  const ok = param === 'e' ? 'ok' : 'waok';
  if (!waOn(process.env, 'SALES')) notFound();
  const session = await requireSession(path);
  const access = await crmAccess(session.token);
  if (access.kind !== 'full' || (settings && !access.settings)) redirect(`${path}?${param}=NOT_ALLOWED`);
  const cfg = waConfig(process.env, 'SALES');
  if (!cfg.ready) redirect(`${path}?${param}=NOT_READY`);
  if (!access.legalEntities.some((e) => e.id === cfg.legalEntityId)) redirect(`${path}?${param}=NOT_ALLOWED`);
  const ctx: Ctx = { db: prisma, legalEntityIds: [cfg.legalEntityId], actor: session.sub };
  // Chat actions use the capability the CRM uses to assign a PIC (full access); only the settings card needs `settings`.
  const who: Who = { id: session.sub, name: `Sales ${shortId(session.sub)}`, reply: true, manage: settings };
  const result = await run({ deps: { db: prisma, cfg }, ctx, who, token: session.token }, id);
  redirect(`${path}?${result.ok ? `${ok}=${result.done}` : `${param}=${result.error}`}`);
}

const onChat = (form: FormData, run: Run) => {
  const id = text(form, 'id');
  // A malformed id is NOT_FOUND, never a database error.
  return act(chatPath(form), UUID.test(id) ? run : async () => ({ ok: false, error: 'NOT_FOUND' }), id);
};

/** The name written on a chat the person takes: hydromart's list of people, else the short id. */
async function nameOf(token: string, who: Who): Promise<Who> {
  const me = (await picCandidates(token)).find((p) => p.id === who.id.toLowerCase());
  return me ? { ...who, name: me.fullName.slice(0, 80) } : who;
}

export async function takeAction(form: FormData) {
  await onChat(form, async ({ deps, ctx, who, token }, id) => takeChat(deps, ctx, await nameOf(token, who), id));
}
export async function releaseAction(form: FormData) {
  await onChat(form, ({ deps, who }, id) => release(deps, who, id));
}
export async function closeAction(form: FormData) {
  await onChat(form, ({ deps, who }, id) => close(deps, who, id, text(form, 'alasan')));
}
export async function reopenAction(form: FormData) {
  await onChat(form, ({ deps, who }, id) => reopen(deps, who, id));
}
export async function replyAction(form: FormData) {
  await onChat(form, ({ deps, who }, id) => replyText(deps, who, id, form.get('teks'), text(form, 'requestId')));
}
export async function templateAction(form: FormData) {
  await onChat(form, ({ deps, who }, id) => sendTemplate(deps, who, id, text(form, 'requestId'), text(form, 'nama')));
}
/** Alihkan ke PIC lain: the person's name comes from hydromart's list, never from the form. */
export async function passAction(form: FormData) {
  await onChat(form, async ({ deps, ctx, who, token }, id) => {
    const pic = text(form, 'pic').toLowerCase();
    const person = (await picCandidates(token)).find((p) => p.id === pic);
    return passChat(deps, ctx, who, id, pic, person?.fullName ?? `Sales ${shortId(pic)}`);
  });
}
export async function automationAction(form: FormData) {
  await onChat(form, ({ deps, who }, id) => setAutomation(deps, who, id, text(form, 'aksi') !== 'lanjut'));
}

export async function stopRunsAction(form: FormData) {
  await onChat(form, ({ deps, who }, id) => stopAutomation(deps, who, id));
}

// ---- the caps card on /calon-mitra/setelan (settings access) ---------------------------------------

export async function capAction(form: FormData) {
  await act(SETTINGS, ({ deps, who }) => setCap(deps, who, text(form, 'kategori'), text(form, 'batas'), text(form, 'tarif'), text(form, 'biaya')), '', 'wae', true);
}
/** The red button (pause) and its undo (resume): a pause needs the box ticked. */
export async function pauseAction(form: FormData) {
  await act(
    SETTINGS,
    async ({ deps, who }) => {
      const resume = text(form, 'aksi') === 'lanjut';
      if (!resume && text(form, 'yakin') !== 'ya') return { ok: false, error: 'BAD_INPUT' };
      return setPaused(deps, who, !resume);
    },
    '',
    'wae',
    true,
  );
}
export async function sequenceCapAction(form: FormData) {
  await act(SETTINGS, ({ deps, who }) => setSequenceCap(deps, who, text(form, 'urutan'), text(form, 'batas')), '', 'wae', true);
}
export async function sequencePauseAction(form: FormData) {
  await act(SETTINGS, ({ deps, who }) => setSequencePaused(deps, who, text(form, 'urutan'), text(form, 'aksi') !== 'lanjut'), '', 'wae', true);
}
export async function templateStatusAction(form: FormData) {
  await act(SETTINGS, ({ deps, who }) => markTemplate(deps, who, text(form, 'nama'), text(form, 'status')), '', 'wae', true);
}
