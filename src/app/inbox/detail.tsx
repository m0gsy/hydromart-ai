// AK-4b: the right column of /inbox, one item opened. Every kind gets the question, its meta line, its checks and the
// way to decide; a post (CONTENT) and an ad (IKLAN) are decided right here by the same server actions as their own
// screens (same version token, same rules), the other kinds by a button to the screen where they are decided today.
import type { RuleCheck } from '@/components/approval';
import { ApprovalForm } from '@/components/approval';
import { Chip, Note } from '@/components/data-state';
import { RevisionNote, VersionChip } from '@/components/revision';
import { WarningIcon } from '@/components/icons';
import { StoryFrame } from '@/components/storyboard';
import { Link } from '@/components/ui';
import type { TeamAccess } from '@/lib/agents/rules';
import { AD_FORMAT } from '@/lib/ads/labels';
import { adVersion } from '@/lib/ads/rules';
import { citedOf } from '@/lib/ads/service';
import { CATEGORY_LABEL, SOURCE_LABEL } from '@/lib/claims/labels';
import { AUTHOR_TEXT, CHANNEL_TEXT, RULE_TEXT } from '@/lib/content/labels';
import { contentVersion, withVideo } from '@/lib/content/rules';
import { prisma } from '@/lib/db';
import { renderEnabled } from '@/lib/video/config';
import { parseFrames } from '@/lib/video/frames';
import { rendersOf } from '@/lib/video/render';
import { stpwText } from '@/lib/video/rules';

import { RejectTargetForm } from '../tim-ai/target-form';

import { approveVariantAction, rejectVariantAction, reviseVariantAction } from '../iklan/varian-actions';
import { approveContentAction, rejectContentAction, reviseContentAction } from '../konten/actions';
import { RenderPlayer } from '../video/render-card';
import { BackToList, DetailHead, FigureTable, PrimaryLink, Section, type FigureRow } from './view';

export type DetailRow = {
  key: string;
  kind: string;
  id: string;
  kindLabel: string;
  title: string;
  /** "diajukan 18 Nov 08.45", "jatuh tempo ..." and who it went to. */
  meta: string;
  mine: boolean;
  checks: RuleCheck[];
  href: string;
  /** "09.30 WIB": when the checks were read. */
  at: string;
  /** AK-7a: a post or an ad already asked to be revised: shown with its note, not decided. */
  revised?: boolean;
};

type Cited = { id: string; text: string; category: string; sourceKind: string; sourceRef: string; figureKey?: string | null; prospectusVersion?: { label: string } | null };

const figures = (claims: Cited[]): FigureRow[] =>
  claims.map((c) => ({
    id: c.id,
    angka: c.text,
    nilai: CATEGORY_LABEL[c.category] ?? c.category,
    sumber: `${SOURCE_LABEL[c.sourceKind] ?? c.sourceKind}: ${c.sourceRef}${c.prospectusVersion ? `, prospektus versi ${c.prospectusVersion.label}` : ''}`,
  }));

const WAITING = <p>Menunggu persetujuan pemegang hak aiTeamManage. Anda bisa membaca isinya di sini.</p>;
const OWN = <p>Anda penulis, pengaju, atau penyunting item ini, jadi orang lain yang menyetujuinya.</p>;

function Gone({ href }: { href: string }) {
  return (
    <Note title="Item ini sudah tidak menunggu keputusan" icon={<WarningIcon />}>
      Sudah diputuskan, ditarik, atau tidak bisa dibaca sekarang. <Link href={href}>Buka halamannya</Link>.
    </Note>
  );
}

const Lines = ({ text }: { text: string }) => (
  <p className="max-w-3xl whitespace-pre-line">{text}</p>
);

/** The post or ad opened: what it looks like, where its figures come from, the checks and the two answers. */
async function Opened({ row, who, access }: { row: DetailRow; who: string; access: TeamAccess }) {
  const head = (question: string, meta: string) => (
    <DetailHead chips={<Chip kind={row.mine ? 'attention' : 'plain'}>{row.mine ? 'Menunggu Anda' : 'Menunggu pemegang hak'}</Chip>} question={question} meta={meta} />
  );
  const mayAct = row.mine && access.manage;
  if (row.kind === 'CONTENT') {
    const item = await prisma.contentItem.findUnique({ where: { id: row.id }, include: { claims: { include: { claim: { include: { prospectusVersion: true } } } }, videoAsset: true } });
    if (!item || item.status !== 'PENDING') return <Gone href={row.href} />;
    const claims = item.claims.map(({ claim }) => claim);
    const video = item.videoAsset;
    const frames = video ? parseFrames(video.frames, video.durationSec) : null;
    const stpw = frames ? await stpwText(prisma, item.scheduledOn) : null;
    // AI-18d: the approver watches the made video of each aspect of the frames (the submit gate let it through as the newest
    // finished one); a video of other frames is never shown as the one to approve.
    const views = renderEnabled() && frames ? await rendersOf(prisma, item.id) : [];
    const made = [...new Set(frames?.map((f) => f.aspect))].flatMap((a) => {
      const done = views.find((v) => v.aspect === a)?.done;
      return done?.current ? [done] : [];
    });
    const own = [item.createdBy, item.submittedBy, item.lastEditedBy].includes(who);
    // A Google Business post also needs its places picked: only its own screen has that.
    const here = mayAct && !own && item.channel !== 'GOOGLE_BUSINESS';
    return (
      <>
        {head(`Setujui ${item.title}?`, `${row.kindLabel}, ${CHANNEL_TEXT[item.channel] ?? item.channel}, tayang ${item.scheduledOn}. ${row.meta}. ${AUTHOR_TEXT[item.author] ?? ''}`.trim())}
        <Section question={video ? 'Seperti apa videonya?' : 'Seperti apa naskahnya?'}>
          {video && frames ? (
            <>
              {made.map((r) => (
                <RenderPlayer key={r.id} contentId={item.id} render={r} />
              ))}
              <ol aria-label="Frame video" className="grid grid-cols-2 gap-3 @min-[48rem]:grid-cols-[repeat(3,11rem)]">
                {frames.slice(0, 6).map((f) => (
                  <li key={f.n} className="flex min-w-0 flex-col gap-1">
                    <StoryFrame frame={f} stpw={stpw} />
                    <span className="type-caption text-label">
                      {f.n}. {f.name}
                    </span>
                  </li>
                ))}
              </ol>
              {frames.length > 6 ? <p className="type-caption text-text-2">Menampilkan 6 dari {frames.length} frame.</p> : null}
              <p>
                <Link variant="action" arrow href={`/video/${item.id}`}>
                  Buka storyboard
                </Link>
              </p>
              <h3 className="type-label text-ink">Narasi</h3>
            </>
          ) : video ? (
            <>
              <h3 className="type-label text-ink">Adegan</h3>
              <Lines text={video.shotList} />
              {video.onScreenText ? (
                <>
                  <h3 className="type-label text-ink">Teks di layar</h3>
                  <Lines text={video.onScreenText} />
                </>
              ) : null}
              <h3 className="type-label text-ink">Narasi</h3>
            </>
          ) : null}
          <Lines text={item.body} />
          {item.visualBrief ? <p className="type-caption text-text-2">Brief visual: {item.visualBrief}</p> : null}
        </Section>
        <Section question={video ? 'Dari mana angka di video ini?' : 'Dari mana angka di naskah ini?'}>
          {claims.length > 0 ? <FigureTable rows={figures(claims)} /> : <p>Naskah ini tidak mengutip klaim.</p>}
        </Section>
        <ApprovalForm
          checks={row.checks}
          noteLabel="Catatan untuk revisi"
          rejectLabel="Tolak"
          dataAt={row.at}
          decide={here ? { approve: approveContentAction, reject: rejectContentAction, revise: reviseContentAction, hidden: { id: item.id }, approveHidden: { v: contentVersion(withVideo(item, video), claims) } } : undefined}
          readOnly={here ? undefined : <Elsewhere row={row} text={own ? OWN : mayAct ? undefined : WAITING} />}
        />
      </>
    );
  }
  const v = await prisma.adVariant.findUnique({ where: { id: row.id }, include: { campaign: true, claims: { include: { claim: { include: { prospectusVersion: true } } } } } });
  if (!v || v.status !== 'PENDING') return <Gone href={row.href} />;
  const claims = v.claims.map(({ claim }) => claim);
  const own = [v.createdBy, v.submittedBy, v.lastEditedBy].includes(who);
  const here = mayAct && !own;
  return (
    <>
      {head(`Setujui ${v.headline}?`, `${row.kindLabel}, kampanye ${v.campaign.name}, ${AD_FORMAT[v.format] ?? v.format}, rencana ${v.planStart} sampai ${v.planEnd}. ${v.submittedBy ? '' : 'Diajukan agen Iklan. '}${row.meta}`)}
      <Section question="Seperti apa iklannya?">
        <p className="max-w-3xl font-semibold">{v.headline}</p>
        <Lines text={v.primaryText} />
        {v.description ? <p className="text-text-2">{v.description}</p> : null}
        {v.visualBrief ? <p className="type-caption text-text-2">Brief visual: {v.visualBrief}</p> : null}
      </Section>
      <Section question="Dari mana angka di iklan ini?">
        {claims.length > 0 ? <FigureTable rows={figures(claims)} /> : <p>Iklan ini tidak mengutip klaim.</p>}
      </Section>
      <ApprovalForm
        checks={row.checks}
        noteLabel="Catatan untuk revisi"
        rejectLabel="Tolak"
        dataAt={row.at}
        decide={here ? { approve: approveVariantAction, reject: rejectVariantAction, revise: reviseVariantAction, hidden: { id: v.id, kampanye: v.campaignId }, approveHidden: { v: adVersion(v, citedOf(v)) } } : undefined}
        readOnly={here ? undefined : <Elsewhere row={row} text={own ? OWN : mayAct ? undefined : WAITING} />}
      />
    </>
  );
}

/** Why there are no answer buttons here, and the way to the screen that has them. */
function Elsewhere({ row, text }: { row: DetailRow; text?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      {text ?? <p>Naskah dengan lokasi tujuan diputuskan di halamannya.</p>}
      {row.mine && text !== OWN ? <PrimaryLink href={row.href}>Buka dan putuskan</PrimaryLink> : null}
    </div>
  );
}

/** AK-7a: an item asked to be revised: the note, the rule, the links between its versions, and nothing to decide. */
async function Revised({ row }: { row: DetailRow }) {
  const include = { previous: { select: { id: true, version: true, revisionNote: true } }, next: { select: { id: true, version: true } } } as const;
  const content = row.kind === 'CONTENT';
  const item = content ? await prisma.contentItem.findUnique({ where: { id: row.id }, include }) : await prisma.adVariant.findUnique({ where: { id: row.id }, include: { ...include, campaign: true } });
  if (!item || item.status !== 'REVISI') return <Gone href={row.href} />;
  const at = (id: string) => (content ? `/konten/${id}` : `/iklan/${(item as { campaignId: string }).campaignId}/varian/${id}`);
  return (
    <>
      <DetailHead chips={<><Chip kind="cool">Revisi diminta</Chip><VersionChip version={item.version} /></>} question={row.title} meta={`${row.kindLabel}. ${row.meta}`} />
      <RevisionNote
        version={item.version}
        note={item.revisionNote}
        ruleText={item.rejectRule ? (RULE_TEXT[item.rejectRule] ?? item.rejectRule) : null}
        previous={item.previous ? { href: at(item.previous.id), version: item.previous.version, note: item.previous.revisionNote } : null}
        next={item.next ? { href: at(item.next.id), version: item.next.version } : null}
      />
      <section className="rounded-hm bg-paper p-4">
        <PrimaryLink href={row.href}>{item.next ? 'Buka halamannya' : 'Buka dan buat versi berikutnya'}</PrimaryLink>
      </section>
    </>
  );
}

/** One item opened. */
export async function Detail({ row, who, access, back }: { row: DetailRow; who: string; access: TeamAccess; back: { count: number; href: string } }) {
  let body: React.ReactNode;
  if (row.kind === 'CONTENT' || row.kind === 'IKLAN') {
    try {
      body = row.revised ? await Revised({ row }) : await Opened({ row, who, access });
    } catch {
      body = (
        <Note title="Isi item ini tidak bisa dibaca sekarang" icon={<WarningIcon />} look="border-attention-fill bg-attention-bg">
          Muat ulang sebentar lagi, atau <Link href={row.href}>buka halamannya</Link>.
        </Note>
      );
    }
  } else {
    // AK-9a: a proposed target can be rejected here, with a note; approving stays on the agent's page.
    const target = row.kind === 'TARGET' && row.mine && access.manage ? await prisma.weeklyTarget.findUnique({ where: { id: row.id }, select: { agentId: true, approvedAt: true, rejectedAt: true } }).catch(() => null) : null;
    body = (
      <>
        <DetailHead
          chips={<Chip kind={row.mine ? 'attention' : 'plain'}>{row.mine ? 'Menunggu Anda' : 'Menunggu pemegang hak'}</Chip>}
          question={`Setujui ${row.title}?`}
          meta={`${row.kindLabel}. ${row.meta}`}
        />
        <ApprovalForm
          checks={row.checks}
          noteLabel="Catatan"
          ruleName="aturan persetujuan"
          dataAt={row.at}
          readOnly={
            <div className="flex flex-col gap-3">
              {row.mine ? <p>Keputusan ini dibuat di halamannya, dengan isi lengkap di depan Anda.</p> : WAITING}
              {row.mine ? <PrimaryLink href={row.href}>Buka dan putuskan</PrimaryLink> : null}
            </div>
          }
        />
        {target && !target.approvedAt && !target.rejectedAt ? (
          <section className="flex flex-col gap-2 rounded-hm bg-paper p-4">
            <h3 className="type-h3">Tidak setuju dengan usulan ini?</h3>
            <RejectTargetForm agent={target.agentId} target={row.id} />
          </section>
        ) : null}
      </>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <BackToList {...back} />
      {body}
    </div>
  );
}
