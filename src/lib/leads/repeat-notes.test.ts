import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { REPEAT_NOTES } from './repeat-notes';

// The newest migration that defines crm_purge_expired is the body the database runs.
const DIR = join(process.cwd(), 'prisma/migrations');
const DEFINES = /CREATE (OR REPLACE )?FUNCTION "crm_purge_expired"/;
const newest = readdirSync(DIR)
  .sort()
  .reverse()
  .map((d) => {
    try {
      return readFileSync(join(DIR, d, 'migration.sql'), 'utf8');
    } catch {
      return '';
    }
  })
  .find((sql) => DEFINES.test(sql));

it.each(REPEAT_NOTES)('crm_purge_expired counts the repeat note "%s" as contact from the person', (note) => {
  expect(newest).toContain(`'${note}'`);
});
