import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

// A form control named after an HTMLFormElement property shadows it (LegacyOverrideBuiltIns): `form.id` becomes the
// <input>. React 19 then does temp.setAttribute('form', form.id) for the clicked button, which becomes
// "[object HTMLInputElement]", so the button's name/value (Op's `op`) never reaches the server action.
const SHADOWING = 'id name action method target enctype encoding elements length submit reset acceptCharset autocomplete noValidate rel relList'.split(' ');

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : /\.tsx$/.test(e.name) && !/\.test\./.test(e.name) ? [join(dir, e.name)] : []));

/** The shadowing control names a source file declares: name="x" attributes and keys of the `hidden` objects. */
const shadowing = (src: string): string[] =>
  SHADOWING.filter((p) => new RegExp(`name=["']${p}["']|hidden[^\n]*(?<![.\w])${p}\s*[:,}]`).test(src));

describe('forms that render <Op>', () => {
  it('flags the old shadowing form and passes the current files', () => {
    expect(shadowing('const hidden = { id: v.id, slug };')).toEqual(['id']);
    expect(shadowing('<input name="name" />')).toEqual(['name']);
    expect(shadowing('const hidden = { versionId: v.id, slug };')).toEqual([]);
  });

  it('has no control named after an HTMLFormElement property', () => {
    const imports = /import\s*\{[^}]*\bOp\b[^}]*\}\s*from\s*'[^']*\/ui'/;
    const files = walk('src/app').filter((f) => imports.test(readFileSync(f, 'utf8')));
    expect(files.length).toBeGreaterThanOrEqual(3);
    for (const f of files) expect(shadowing(readFileSync(f, 'utf8')), f).toEqual([]);
  });
});
