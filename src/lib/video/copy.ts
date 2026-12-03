// AI-18: the fixed words of a video script drafted from approved claims. No digit, "calon mitra" only; the claims go in
// verbatim, so no number is ever the template's own. Same input, same text.
import { ctaLine, withBriefRule } from '@/lib/content/rules';

import { templateFrames, type Frame } from './frames';

export const HOOK = 'Tahukah Anda bagaimana depot air minum isi ulang Hydromart bekerja?';
export const SHOT_INTRO = 'Adegan 1: Tampilkan depot yang sebenarnya, tanpa orang atau tempat buatan AI.';
export const ON_SCREEN_INTRO = 'Hydromart';
const VISUAL = 'Rekam di depot yang sebenarnya, dengan izin orang yang tampil.';

// AI-AK7b: the motion notes of the template's frames. They only guide the reading order (PDF page 18) and hold no figure.
const MOTION_OPEN = ['Garis gelombang biru dan hijau masuk dari kiri, ease-out', 'Subtitle muncul utuh, tanpa efek ketik'];
const MOTION_BODY = ['Subtitle tetap di tempat selama frame'];
const MOTION_CLOSE = ['Tombol Jadwalkan konsultasi naik dan muncul, lalu diam sampai akhir', 'Nama badan usaha dan nomor STPW tampil sejak awal frame'];

export type VideoDraft = { title: string; body: string; shotList: string; onScreenText: string; visualBrief: string; durationSec: number; frames: Frame[] | null };

/** Narration that fits the duration: hook, the claims, the call to action; claims are dropped from the end when too long. */
export function videoTemplateDraft(claims: readonly { text: string }[], durationSec: number, formOpen: boolean): VideoDraft {
  const max = durationSec * 15;
  const parts = [HOOK, ...claims.map((c) => c.text), ctaLine(formOpen)];
  while (parts.join(' ').length > max && parts.length > 2) parts.splice(parts.length - 2, 1);
  const body = parts.join(' ');
  return {
    title: 'Naskah video Hydromart',
    body,
    shotList: [SHOT_INTRO, ...claims.slice(0, parts.length - 2).map((_c, i) => `Adegan ${i + 2}: Tunjukkan bagian depot yang dibicarakan di narasi.`)].join('\n'),
    onScreenText: ON_SCREEN_INTRO,
    visualBrief: withBriefRule(VISUAL),
    durationSec,
    frames: templateFrames(
      [
        { name: 'Pembuka', text: parts[0]!, motion: MOTION_OPEN, screen: { headline: 'Depot air minum isi ulang HYDROMART' } },
        ...parts.slice(1, -1).map((text) => ({ name: 'Isi', text, motion: MOTION_BODY })),
        { name: 'Penutup', text: parts[parts.length - 1]!, motion: MOTION_CLOSE, closing: true as const },
      ],
      durationSec,
    ),
  };
}
