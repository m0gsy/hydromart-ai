import { KAB_KOTA, PROVINCES, type KabKota } from './wilayah-bps';

/** "Kecamatan dan kota rencana depot" (AK-5b): a free text matched to BPS codes; pure, no I/O. */

const clean = (s: string): string =>
  s.toLowerCase().replace(/\bkecamatan\b|\bkec\b\.?/g, ' ').replace(/\s*,\s*/g, ',').replace(/\s+/g, ' ').trim();

/** The text split at the LAST comma: [kecamatan, kab/kota]. Without a comma the whole text is the kab/kota. */
function split(text: string): { kec: string; kota: string } {
  const t = clean(text);
  const i = t.lastIndexOf(',');
  return i < 0 ? { kec: '', kota: t } : { kec: t.slice(0, i).trim(), kota: t.slice(i + 1).trim() };
}

/** The kab/kota the text names, or null when none or more than one fits ("Bekasi" alone is both a kabupaten and a kota). */
export function kabKotaOf(text: string): KabKota | null {
  const { kota } = split(text);
  const m = /^(kabupaten|kab|kota)(?:\.\s*|\s+)(.*)$/.exec(kota);
  const kind = m ? (m[1] === 'kota' ? 'kota' : 'kab') : null;
  const name = (m ? m[2]! : kota).trim();
  const hits = KAB_KOTA.filter((r) => r.name.toLowerCase() === name && (kind === null || r.kind === kind));
  return hits.length === 1 ? hits[0]! : null;
}

export type Located = {
  /** The kab/kota name as shown ("Kab. Bekasi"), or the text after the last comma when nothing matched. */
  city: string;
  province: string | null;
  districtCode: string | null;
  districtName: string | null;
};

export const kabKotaLabel = (r: KabKota): string => `${r.kind === 'kab' ? 'Kab.' : 'Kota'} ${r.name}`;

/** `kecamatan` = the kecamatan rows (7-digit BPS code + name) whose code starts with the matched kab/kota's code; ones outside it are ignored. */
export function matchLocation(text: string, kecamatan: readonly { code: string; name: string }[] = []): Located {
  const raw = text.trim();
  const tail = raw.slice(raw.lastIndexOf(',') + 1).trim();
  const fallback = (tail || raw).slice(0, 80);
  const kk = kabKotaOf(raw);
  if (!kk) return { city: fallback, province: null, districtCode: null, districtName: null };
  const want = split(raw).kec;
  const found = want ? kecamatan.filter((r) => r.code.startsWith(kk.code) && clean(r.name) === want) : [];
  const d = found.length === 1 ? found[0]! : null;
  return { city: kabKotaLabel(kk), province: PROVINCES[kk.code.slice(0, 2)] ?? null, districtCode: d?.code ?? null, districtName: d?.name ?? null };
}
