// AI-19/27: names the app knows (profile name, prospect name, the signed-in person) become [NAMA]
// before any byte leaves; phones, emails and the like are hidden afterwards by the LLM guard itself
// (hidePersonalData). Written with character tests, not a pattern built from a name.
export const NAME_MARK = '[NAMA]';

const isWordChar = (c: string | undefined): boolean => c !== undefined && (c.toLowerCase() !== c.toUpperCase() || (c >= '0' && c <= '9'));

/** The full name and each part of 3+ letters, longest first (so "Budi Santoso" goes before "Budi"). */
function nameForms(names: readonly (string | null | undefined)[]): string[] {
  const forms = new Set<string>();
  for (const name of names) {
    const full = name?.normalize('NFKC').trim().toLowerCase();
    if (!full) continue;
    forms.add(full);
    for (const part of full.split(' ')) if ([...part].length >= 3) forms.add(part);
  }
  return [...forms].sort((a, b) => b.length - a.length);
}

export function maskNames(text: string, names: readonly (string | null | undefined)[]): string {
  const forms = nameForms(names);
  const source = text.normalize('NFKC');
  if (forms.length === 0) return source;
  const lower = source.toLowerCase();
  // ponytail: a few letters change length when lowercased; then the whole text is masked unconditionally (over-masking is the safe side).
  if (lower.length !== source.length) return forms.reduce((t, f) => t.split(f).join(NAME_MARK), lower);
  let out = '';
  for (let i = 0; i < source.length; ) {
    const form = forms.find((f) => lower.startsWith(f, i) && !isWordChar(source[i - 1]) && !isWordChar(source[i + f.length]));
    if (form) {
      out += NAME_MARK;
      i += form.length;
    } else out += source[i++];
  }
  return out;
}

/** For display only, in server memory: the name goes back where [NAMA] stands. Never stored. */
export const restoreName = (text: string, name: string): string => text.split(NAME_MARK).join(name);
