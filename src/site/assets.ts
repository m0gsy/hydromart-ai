// AK-5a: the two kinds of file the site serves besides pages and the script: the Plus Jakarta Sans font (the same
// woff2 as the AI web, copied under public/ because the standalone image ships public/ but not src/) and the logo PNGs.
// Both are read once and served from /situs/font and /situs/brand, so they follow the same host rewrite as the script.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (name: string): Buffer => readFileSync(join(process.cwd(), 'public', 'brand', name));

export const FONT: Buffer = read('PlusJakartaSans-latin.woff2');
/** The file name carries the content hash, so the file may be cached for a year and a change ships under a new name. */
export const FONT_FILE = `${createHash('sha256').update(FONT).digest('hex').slice(0, 16)}.woff2`;

export const LOGO_FILES = ['hydromart-horizontal.png', 'hydromart-horizontal@2x.png'] as const;
const LOGOS = new Map<string, Buffer>();
export const logo = (name: string): Buffer | null => {
  if (!(LOGO_FILES as readonly string[]).includes(name)) return null;
  if (!LOGOS.has(name)) LOGOS.set(name, read(name));
  return LOGOS.get(name)!;
};
