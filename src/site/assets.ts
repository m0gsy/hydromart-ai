// The files the site serves besides pages and the script: its two fonts, the logo PNGs, the photos and the proposal, from public/
// (the standalone image ships public/ but not src/). Read once and served from /situs/font and /situs/brand, so they
// follow the same host rewrite as the script. Bricolage Grotesque is the Google Fonts latin file pinned to weight 800,
// the only weight the design draws; Source Sans 3 is the latin file as Google serves it. Both are under the OFL.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { promoAktif, proposalPdf } from './content';
import { PHOTOS, VIDEOS } from './photos';

const read = (name: string): Buffer => readFileSync(join(process.cwd(), 'public', 'brand', name));

/** The file name carries the content hash, so the file may be cached for a year and a change ships under a new name. */
const font = (name: string) => {
  const bytes = read(name);
  return { bytes, file: `${createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.woff2` };
};
export const DISPLAY_FONT = font('BricolageGrotesque-800-latin.woff2');
export const TEXT_FONT = font('SourceSans3-latin.woff2');
export const fontBytes = (file: string): Buffer | null => [DISPLAY_FONT, TEXT_FONT].find((f) => f.file === file)?.bytes ?? null;

export const LOGO_FILES = ['hydromart-horizontal.png', 'hydromart-horizontal@2x.png'] as const;
/** The H of the logo for the browser tab and for Google's results, 192 px square: the icon of hydromart-digital.com. */
export const ICON_FILE = 'hydromart-ikon.png';
const FILES: ReadonlySet<string> = new Set([...LOGO_FILES, ICON_FILE, ...Object.values(PHOTOS).map((p) => p.file), ...VIDEOS.map((v) => `video-${v.name}.webp`), ...(proposalPdf ? [proposalPdf] : [])]);
const loaded = new Map<string, Buffer>();
/** A logo, a photo or the proposal by its file name; null for any other name, so the route never reads a path a visitor made up. */
export const brandFile = (name: string): Buffer | null => {
  if (!FILES.has(name)) return null;
  // When the promo is over the same address gives the copy without it, so a link shared before never shows an ended price.
  const file = name === proposalPdf && !promoAktif() ? 'proposal-paket-owner-2027.pdf' : name;
  if (!loaded.has(file)) loaded.set(file, read(file));
  return loaded.get(file)!;
};

const CLIPS: ReadonlySet<string> = new Set(VIDEOS.map((v) => `video-${v.name}.mp4`));
/** A depot clip on disk, never kept in memory like the files above; null for any other name. */
export const clipFile = (name: string): { path: string; size: number } | null => {
  if (!CLIPS.has(name)) return null;
  const path = join(process.cwd(), 'public', 'brand', name);
  return { path, size: statSync(path).size };
};
