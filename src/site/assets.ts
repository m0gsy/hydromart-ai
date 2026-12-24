// The two kinds of file the site serves besides pages and the script: its two fonts and the logo PNGs, from public/
// (the standalone image ships public/ but not src/). Read once and served from /situs/font and /situs/brand, so they
// follow the same host rewrite as the script. Bricolage Grotesque is the Google Fonts latin file pinned to weight 800,
// the only weight the design draws; Source Sans 3 is the latin file as Google serves it. Both are under the OFL.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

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
const LOGOS = new Map<string, Buffer>();
export const logo = (name: string): Buffer | null => {
  if (!(LOGO_FILES as readonly string[]).includes(name)) return null;
  if (!LOGOS.has(name)) LOGOS.set(name, read(name));
  return LOGOS.get(name)!;
};
