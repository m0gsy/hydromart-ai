'use server';

// AREA-4: the writes of the Data pasar screens. Every action checks the session, asks
// hydromart-digital for the person's access AGAIN (the token's role is up to 15 minutes old, and a
// form posted after a grant was taken back must not work), and hands the decision to src/lib/area.
// The person is the session's, never a field of the form. The answer travels back as a code (and
// at most a row number, a column name and a reason code) in the query string.
import { redirect } from 'next/navigation';

import { teamAccess } from '@/lib/agents/access';
import type { TeamAccess } from '@/lib/agents/rules';
import { requireSession } from '@/lib/auth/session';
import { HOUSEHOLD_BYTES, importHouseholds, saveAssumptions } from '@/lib/area/control';
import { answerQuery, fail, type Result } from '@/lib/area/labels';
import { setCurrent, uploadMarket, type Who } from '@/lib/area/upload';
import { prisma } from '@/lib/db';

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === 'string' ? v.trim() : '';
};
const blob = (form: FormData, key: string) => {
  const v = form.get(key);
  return v instanceof Blob ? v : null;
};

// The same six lines as the Tim AI screens' wrapper (that one is not exported).
async function act(path: string, run: (who: Who, access: TeamAccess) => Promise<Result>, okPath = path): Promise<never> {
  const session = await requireSession(path);
  const access = await teamAccess(session.token);
  if (access.kind !== 'ok') redirect(`${path}?e=NOT_ALLOWED`);
  const result = await run({ sub: session.sub, role: access.role }, access);
  redirect(`${result.ok ? okPath : path}?${answerQuery(result)}`);
}

export async function uploadMarketAction(form: FormData) {
  await act(
    '/data-pasar/unggah',
    (who, a) => uploadMarket(prisma, who, a, { csv: blob(form, 'csv'), meta: blob(form, 'meta'), laporan: blob(form, 'laporan') }),
    '/data-pasar',
  );
}

export async function setCurrentAction(form: FormData) {
  await act('/data-pasar', (who, a) => setCurrent(prisma, who, a, text(form, 'dataset')));
}

export async function saveAssumptionsAction(form: FormData) {
  const posted: Record<string, string> = {};
  for (const [name, value] of form.entries()) if (typeof value === 'string' && /^[vt]:/.test(name)) posted[name] = value;
  const depot = text(form, 'depotKode');
  if (depot) {
    posted[`v:fixedCostIdr|depot:${depot}`] = text(form, 'depotBiaya');
    posted[`v:capacityGallons|depot:${depot}`] = text(form, 'depotKapasitas');
  }
  await act('/data-pasar/asumsi', (who, a) =>
    saveAssumptions(prisma, who, a, { effectiveFrom: text(form, 'bulan'), note: text(form, 'alasan'), fromSurvey: text(form, 'survei') === 'ya', posted }),
  );
}

export async function importHouseholdsAction(form: FormData) {
  await act('/data-pasar/asumsi', async (who, a) => {
    const file = blob(form, 'berkas');
    if (!file || file.size === 0) return fail('NO_FILE');
    if (file.size > HOUSEHOLD_BYTES) return fail('TOO_BIG');
    return importHouseholds(prisma, who, a, Buffer.from(await file.arrayBuffer()).toString('utf8'));
  });
}
