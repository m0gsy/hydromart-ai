import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// A form control named after an HTMLFormElement property shadows it (LegacyOverrideBuiltIns): `form.id` becomes the
// <input>. React 19 then does temp.setAttribute('form', form.id) for the clicked button, which becomes
// "[object HTMLInputElement]", so the button's name/value (Op's `op`) never reaches the server action.
const SHADOWING = 'id name action method target enctype encoding elements length submit reset acceptCharset autocomplete noValidate rel relList'.split(' ');

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []));

/** The text of every `hidden = {...}` / `hidden={{...}}` expression, braces balanced, across lines. */
const hiddenSpans = (src: string): string[] =>
  [...src.matchAll(/\bhidden\s*=\s*\{/g)].map((m) => {
    let depth = 0;
    let i = m.index! + m[0].length - 1;
    const start = i;
    for (; i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}' && --depth === 0) break;
    }
    return src.slice(start, i + 1);
  });

/** The shadowing control names a source file declares: name="x" attributes and keys of its `hidden` objects. */
const shadowing = (src: string): string[] => {
  const spans = hiddenSpans(src);
  return SHADOWING.filter(
    (p) => new RegExp(String.raw`name=\{?["']${p}["']\}?`).test(src) || spans.some((s) => new RegExp(String.raw`(?<=[{,]\s*)${p}\s*[:,}]`).test(s)),
  );
};

describe('forms that render <Op>', () => {
  it('flags every shape of a shadowing control', () => {
    expect(shadowing('const hidden = { id: v.id, slug };')).toEqual(['id']);
    expect(shadowing('<Act hidden={{ entity, ...(id ? { id } : {}) }}>')).toEqual(['id']);
    expect(shadowing('const hidden = {\n  slug,\n  id : v.id,\n};')).toEqual(['id']);
    expect(shadowing('const hidden = { slug, id };')).toEqual(['id']);
    expect(shadowing('<input name="name" />')).toEqual(['name']);
    expect(shadowing('<input name={"id"} />')).toEqual(['id']);
    expect(shadowing('const hidden = { versionId: v.id, slug };')).toEqual([]);
    expect(shadowing('<Act hidden={{ entity, ...(id ? { accountId: id } : {}) }}>')).toEqual([]);
  });

  it('has no control named after an HTMLFormElement property', () => {
    const files = walk('src/app').filter((f) => /<Op\b/.test(readFileSync(f, 'utf8')));
    expect(files.length).toBeGreaterThanOrEqual(3);
    for (const f of files) expect(shadowing(readFileSync(f, 'utf8')), f).toEqual([]);
  });
});
