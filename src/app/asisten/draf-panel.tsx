// AI-19b: the assist card on a CS thread / Sales chat. Rendered only while assistReady(); shows the person's own live draft, never anyone else's.
// `replyFill` is what goes into the existing reply box after "Pakai" (a draft) or a claim picked by hand: it only fills, it never sends.
import { claimsFor, type Audience, type ClaimFact } from '@/lib/assist/grounding';
import { restoreName } from '@/lib/assist/mask';
import { isQualifyValue } from '@/lib/assist/sales';
import { assistReady } from '@/lib/assist/switches';
import { CAPITAL, OWNERSHIP, SERIOUSNESS, START_PLAN } from '@/lib/crm/labels';
import { prisma } from '@/lib/db';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { wibDate } from '@/lib/read/format';

import { Act, Pick, Submit } from '../calon-mitra/ui';
import { liveFacts } from './draf-facts';
import { acceptSuggestionAction, discardDraftAction, assistAction, useDraftAction } from './draf-actions';
import { codeText, KIND_LABEL, type Kind } from './draf-rules';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY_MS = 86_400_000;
type Q = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/** The claims the audience may quote, for the picker. */
const FIELD: Record<string, [string, Record<string, string>]> = {
  capitalRange: ['Kisaran modal', CAPITAL],
  locationOwnership: ['Lokasi', OWNERSHIP],
  startPlan: ['Rencana mulai', START_PLAN],
  seriousness: ['Keseriusan', SERIOUSNESS],
};

const audienceClaims = async (audience: Audience): Promise<ClaimFact[]> => {
  const day = wibDate(Date.now());
  return claimsFor(audience, await liveFacts(day), day);
};

/** The text for the reply box from `?isi=<draft>` (the person's own, in this conversation) or `?klaim=<claim>` (one the audience may quote). */
export async function replyFill(p: { audience: Audience; conversationId: string; entityId: string; personId: string; name: string; q: Q }): Promise<string | undefined> {
  if (!assistReady()) return undefined;
  const isi = one(p.q.isi);
  if (isi && UUID.test(isi)) {
    const draft = await withLegalEntities(prisma, [p.entityId], (tx) =>
      tx.assistDraft.findFirst({ where: { id: isi, conversationId: p.conversationId, requestedBy: p.personId, discardedAt: null, kind: { in: ['FAQ', 'REPLY', 'PROPOSAL'] } }, select: { body: true } }),
    );
    return draft ? restoreName(draft.body, p.name) : undefined;
  }
  const klaim = one(p.q.klaim);
  if (klaim && UUID.test(klaim)) return (await audienceClaims(p.audience)).find((c) => c.id === klaim)?.text;
  return undefined;
}

export async function AssistPanel({ audience, conversationId, entityId, personId, name, q, path, canDraft = true }: { audience: Audience; conversationId: string; entityId: string; personId: string; name: string; q: Q; path: string; canDraft?: boolean }) {
  if (!assistReady()) return null;
  const now = Date.now();
  const [suggestion, summary, qualify, proposal] = await withLegalEntities(prisma, [entityId], (tx) =>
    Promise.all([
      tx.assistDraft.findFirst({
        where: { conversationId, requestedBy: personId, discardedAt: null, usedAt: null, kind: { in: ['FAQ', 'REPLY'] }, createdAt: { gte: new Date(now - DAY_MS) } },
        orderBy: { createdAt: 'desc' },
      }),
      tx.assistDraft.findFirst({ where: { conversationId, requestedBy: personId, discardedAt: null, kind: 'SUMMARY' }, orderBy: { createdAt: 'desc' } }),
      // AI-27: the saran isian (with its still-open suggestions) and the ringkasan pengantar, the person's own.
      tx.assistDraft.findFirst({
        where: { conversationId, requestedBy: personId, discardedAt: null, kind: 'QUALIFY', createdAt: { gte: new Date(now - DAY_MS) } },
        orderBy: { createdAt: 'desc' },
        include: { suggestions: { orderBy: { createdAt: 'asc' } } },
      }),
      tx.assistDraft.findFirst({ where: { conversationId, requestedBy: personId, discardedAt: null, kind: 'PROPOSAL' }, orderBy: { createdAt: 'desc' } }),
    ]),
  );
  const evidence = qualify ? await withLegalEntities(prisma, [entityId], (tx) => tx.waMessage.findMany({ where: { id: { in: qualify.suggestions.flatMap((s) => (s.evidenceMessageId ? [s.evidenceMessageId] : [])) } }, select: { id: true, body: true } })) : [];
  const cited = suggestion ? ((suggestion.citedClaimIds as string[]) ?? []) : [];
  const sources = cited.length > 0 ? await prisma.claim.findMany({ where: { id: { in: cited } }, select: { id: true, text: true } }) : [];
  const ai = one(q.ai);
  const note = codeText(ai);
  const noMatch = ai === 'NO_MATCH' ? await audienceClaims(audience) : null;
  const ask = (kind: Kind, tone: 'primary' | 'secondary' = 'secondary') => (
    <Act action={assistAction} hidden={{ id: conversationId, audience, kind }} className="flex">
      <Submit tone={tone}>{KIND_LABEL[kind]}</Submit>
    </Act>
  );
  const card = (id: string, body: string, kind: Kind, children?: React.ReactNode) => (
    <article className="mt-4 max-w-2xl rounded-hm border border-data p-3" aria-label={KIND_LABEL[kind]}>
      <p className="type-caption text-label">Draf dari AI. Periksa sebelum kirim.</p>
      <p className="mt-2 whitespace-pre-wrap break-words">{restoreName(body, name)}</p>
      {children}
      <div className="mt-3 flex flex-wrap gap-3">
        {kind === 'FAQ' || kind === 'REPLY' || kind === 'PROPOSAL' ? (
          <Act action={useDraftAction} hidden={{ id: conversationId, audience, draft: id }} className="flex">
            <Submit>Pakai</Submit>
          </Act>
        ) : null}
        <Act action={discardDraftAction} hidden={{ id: conversationId, audience, draft: id }} className="flex">
          <Submit tone="secondary">Buang</Submit>
        </Act>
      </div>
    </article>
  );
  return (
    <section className="mt-6 border-t border-ink pt-4" aria-label="Asisten AI">
      <h2 className="type-h2">Asisten AI</h2>
      {canDraft ? (
        <div className="mt-2 flex flex-wrap items-end gap-4">
          {ask('FAQ', 'primary')}
          {audience === 'SALES' ? ask('REPLY') : null}
          {audience === 'SALES' ? ask('DM') : null}
          {ask('SUMMARY')}
          {audience === 'SALES' ? ask('QUALIFY') : null}
          {audience === 'SALES' ? ask('PROPOSAL') : null}
        </div>
      ) : null}
      {note ? (
        <p className="mt-3 max-w-2xl" role="status">
          {note}
        </p>
      ) : null}
      {noMatch ? (
        <form action={path} method="get" className="mt-3 flex max-w-2xl items-end gap-2">
          <Pick label="Pilih klaim resmi" name="klaim" options={Object.fromEntries(noMatch.map((c) => [c.id, c.text.length > 80 ? `${c.text.slice(0, 79)}…` : c.text]))} />
          <Submit tone="secondary">Pakai klaim</Submit>
        </form>
      ) : null}
      {suggestion
        ? card(
            suggestion.id,
            suggestion.body,
            suggestion.kind === 'REPLY' ? 'REPLY' : 'FAQ',
            cited.length > 0 ? (
              <details className="mt-2">
                <summary className="type-caption cursor-pointer text-label">{`Sumber: ${cited.map((_, i) => `K${i + 1}`).join(', ')}`}</summary>
                <ul className="mt-1 text-text-2">
                  {cited.map((id, i) => (
                    <li key={id}>
                      K{i + 1}: {sources.find((s) => s.id === id)?.text ?? '(klaim sudah tidak berlaku)'}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null,
          )
        : null}
      {summary ? card(summary.id, summary.body, 'SUMMARY') : null}
      {proposal ? card(proposal.id, proposal.body, 'PROPOSAL') : null}
      {qualify && qualify.suggestions.length > 0 ? (
        <article className="mt-4 max-w-2xl rounded-hm border border-data p-3" aria-label={KIND_LABEL.QUALIFY}>
          <p className="type-caption text-label">Saran dari AI. Terima satu per satu setelah memeriksa; skor dan tahap tidak berubah.</p>
          <ul className="mt-2 flex flex-col gap-3">
            {qualify.suggestions.flatMap((s) => {
              const [name, labels] = FIELD[s.field] ?? [];
              if (!name || !labels || !isQualifyValue(s.field, s.value)) return [];
              const said = evidence.find((e) => e.id === s.evidenceMessageId)?.body;
              return [
                <li key={s.id}>
                  <p>
                    {name}: {labels[s.value]}
                  </p>
                  {said ? <p className="type-caption text-label">{`Dari pesan: "${said.length > 120 ? `${said.slice(0, 119)}…` : said}"`}</p> : null}
                  <Act action={acceptSuggestionAction} hidden={{ id: conversationId, audience, suggestion: s.id }} className="mt-1 flex">
                    <Submit>Terima</Submit>
                  </Act>
                </li>,
              ];
            })}
          </ul>
          <Act action={discardDraftAction} hidden={{ id: conversationId, audience, draft: qualify.id }} className="mt-3 flex">
            <Submit tone="secondary">Buang</Submit>
          </Act>
        </article>
      ) : null}
    </section>
  );
}
