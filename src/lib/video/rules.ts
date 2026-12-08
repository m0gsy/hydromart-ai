// AI-AK7b: the 8 rules of a video, in the order and words of the Desain Akrab (PDF pages 11, 12 and 18), each a pure
// function over the post and its frames, giving one of the three states: lolos, cek manual, belum lolos. The codes are
// the `rejectRule` values "Minta revisi" stores (CONTENT_RULE_CODES). Posts without frames keep the four checks they had.
import type { RuleCheck } from '@/components/approval';
import type { PrismaClient } from '@/generated/prisma/client';
import { briefWords, contentChecks, narrationFits, NO_AI_PEOPLE, type CitedClaim } from '@/lib/content/rules';
import { breaksHouseRules } from '@/lib/agents/text';

import { framesText, lineCount, LINE, parseFrames, screenLines, type Frame } from './frames';

export type VideoRuleInput = {
  title: string;
  body: string;
  visualBrief: string | null;
  scheduledOn: string;
  topic: string;
  durationSec: number;
  shotList: string;
  onScreenText: string;
  frames: readonly Frame[];
  cited: readonly CitedClaim[];
  /** The text of the approved, valid claim `perusahaan.stpw`, or null while the registry has none. */
  stpw: string | null;
};

/** Every word the video says or shows: for the wording rules. */
const allText = (i: VideoRuleInput): string =>
  [i.title, i.body, briefWords(i.visualBrief), i.shotList, i.onScreenText, ...i.frames.flatMap((f) => [f.name, f.subtitle, ...f.motion, ...screenLines(f)])].join('\n').normalize('NFKC');

const PASSIVE = /passive\s+income|pasti\s+balik\s+modal|balik\s+modal\s+pasti/i;
const PROMISE = /pasti\s+untung|untung\s+pasti|dijamin|bebas\s+risiko|tanpa\s+risiko|penghasilan\s+pasti|kaya\s+raya|imbal\s+hasil|hasil\s+usaha\s+pasti/i;
const TESTIMONIAL = /testimoni|kesaksian|kata\s+pelanggan|kata\s+mitra/i;

/** About 15 characters a second, the same pace the narration is held to (narrationFits). A tenth of a second of slack: frames are cut in tenths. */
const READ_CPS = 15;
const SLACK_SEC = 0.1;

const auto = (pass: boolean, text: string, code: string): RuleCheck => ({ result: pass ? 'pass' : 'fail', text, automatic: true, code });
const content = (i: VideoRuleInput) =>
  contentChecks({ title: i.title, body: i.body, scheduledOn: i.scheduledOn, topic: i.topic, visualBrief: i.visualBrief, extraText: `${i.shotList}\n${i.onScreenText}\n${framesText(i.frames)}`, durationSec: i.durationSec }, i.cited);

export const ruleWording = (i: VideoRuleInput): RuleCheck =>
  auto(!breaksHouseRules(allText(i)) && !PASSIVE.test(allText(i)), 'Tanpa istilah kemitraan yang dilarang, passive income, atau janji pasti balik modal', 'wording');

export const rulePromise = (i: VideoRuleInput): RuleCheck => auto(!PROMISE.test(allText(i)), 'Tanpa janji imbal hasil atau hasil usaha', 'promise');

export const ruleNoAiPeople = (i: VideoRuleInput): RuleCheck =>
  auto((i.visualBrief ?? '').trimEnd().endsWith(NO_AI_PEOPLE) && !TESTIMONIAL.test(allText(i)), 'Tanpa testimoni, orang, atau depot buatan AI', 'brief');

/** Every cited claim approved and valid on the day, and every figure in the video from those claims (the registry holds the prospectus figures). */
export const ruleNumbers = (i: VideoRuleInput): RuleCheck => {
  const c = content(i);
  return auto(c.claims && c.numbers, 'Semua angka paket dari prospektus versi aktif', c.claims ? 'numbers' : 'claims');
};

/**
 * The narration is an AI voice, so the video carries the platform's own AI label, switched on by whoever uploads it (Meta and
 * TikTok ask for one on realistic AI audio). Nothing is drawn on the frames (owner, 8 Dec 2026): a check the approver ticks.
 */
export const AI_LABEL_CHECK = 'Saat mengunggah, nyalakan label AI bawaan platform: suara narasinya buatan AI (Instagram dan Facebook: label AI; TikTok: konten buatan AI)';
export const ruleLabel = (): RuleCheck => ({ result: 'manual', text: AI_LABEL_CHECK });

/** Subtitles stay at 2 lines, above the app buttons' zone (the renderer keeps them in the safe zone). */
export const ruleSubtitle = (i: VideoRuleInput): RuleCheck =>
  auto(i.frames.length > 0 && i.frames.every((f) => lineCount(f.subtitle, LINE[f.aspect]) <= 2), 'Subtitle di luar zona tombol aplikasi', 'subtitle');

/** A person watches without sound: manual, unless the narration or a frame is already too fast to read (then it fails on its own). */
export const ruleReadable = (i: VideoRuleInput): RuleCheck => {
  const slow = narrationFits(i.body, i.durationSec) && i.frames.every((f) => f.subtitle.length <= (f.endSec - f.startSec + SLACK_SEC) * READ_CPS);
  return slow
    ? { result: 'manual', text: 'Subtitle terbaca tanpa suara (tonton tanpa audio)' }
    : auto(false, 'Subtitle terbaca tanpa suara: ada narasi atau subtitle yang terlalu panjang untuk waktunya', 'fits');
};

export const ruleLegal = (i: VideoRuleInput): RuleCheck => {
  const text = 'Nama PT Indowater Air Minum dan nomor STPW di frame penutup';
  return auto(i.stpw !== null && i.frames.length > 0, i.stpw === null ? `${text}: nomor STPW masih kosong` : text, 'legal');
};

/** The 8 rules in the PDF's order. */
export const videoRuleChecks = (i: VideoRuleInput): RuleCheck[] => [ruleWording, rulePromise, ruleNoAiPeople, ruleNumbers, ruleLabel, ruleSubtitle, ruleReadable, ruleLegal].map((r) => r(i));

/** "Setujui" waits for these: no rule failed (the manual one is ticked by the person). */
export const videoRulesPass = (checks: readonly RuleCheck[]): boolean => checks.every((c) => c.result !== 'fail');

/** The STPW claim the closing frame names: approved and valid on the day (the same figure key the site footer reads). */
export async function stpwText(db: Pick<PrismaClient, 'claim'>, day: string): Promise<string | null> {
  const row = await db.claim.findFirst({
    where: { figureKey: 'perusahaan.stpw', status: 'APPROVED', validFrom: { lte: day }, OR: [{ validTo: null }, { validTo: { gte: day } }] },
    orderBy: { createdAt: 'desc' },
  });
  return row?.text ?? null;
}

/** The rule input of a loaded post, or null when it has no valid frames (old rows keep the four checks they had). */
export function videoRuleInput(
  item: { title: string; body: string; visualBrief: string | null; scheduledOn: string; topic: string; videoAsset: { durationSec: number; shotList: string; onScreenText: string; frames: unknown } | null },
  cited: readonly CitedClaim[],
  stpw: string | null,
): VideoRuleInput | null {
  const a = item.videoAsset;
  const frames = a ? parseFrames(a.frames, a.durationSec) : null;
  if (!a || !frames) return null;
  return { title: item.title, body: item.body, visualBrief: item.visualBrief, scheduledOn: item.scheduledOn, topic: item.topic, durationSec: a.durationSec, shotList: a.shotList, onScreenText: a.onScreenText, frames, cited, stpw };
}
