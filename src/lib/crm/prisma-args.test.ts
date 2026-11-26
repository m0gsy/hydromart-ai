import { PrismaPg } from '@prisma/adapter-pg';
import { describe, expect, it } from 'vitest';
import { PrismaClient } from '@/generated/prisma/client';

// Prisma checks a query's arguments before it touches the database, and the generated types are
// looser than that check (a nested child of the composite (prospectId, legalEntityId) relation
// type-checks with legalEntityId and is refused at run time). So the shapes service.ts sends are
// run here against a database that is not there: a validation error is a bug, anything else
// (cannot reach the server) means the arguments were accepted.
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: 'postgresql://x:y@127.0.0.1:1/z', connectionTimeoutMillis: 300 }) });
const [e, p, a] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
const prospect = { legalEntityId: e, fullName: 'Ab', city: 'C', source: 'OTHER' as const, picAccountId: a, createdBy: a };
const accepted = (run: () => Promise<unknown>) => run().then(() => null, (error: Error) => error.name);

describe('the arguments the CRM service sends', () => {
  it('are accepted by Prisma, with the children created flat (prospectId and legalEntityId)', async () => {
    const calls = {
      prospect: () => db.prospect.create({ data: prospect }),
      phones: () => db.prospectPhone.createMany({ data: [{ prospectId: p, legalEntityId: e, e164: '+628111111111' }] }),
      history: () => db.prospectHistory.create({ data: { prospectId: p, legalEntityId: e, kind: 'STAGE', byAccountId: a } }),
      handover: () =>
        db.prospectusHandover.create({ data: { prospectId: p, legalEntityId: e, handedOn: '2026-01-01', versionLabel: 'v', sha256: 'a'.repeat(64), receiptRef: 'r', status: 'ACTIVE', recordedBy: a } }),
      followUp: () => db.prospectFollowUp.create({ data: { prospectId: p, legalEntityId: e, dueAt: new Date(), assignedTo: a, createdBy: a } }),
      note: () => db.prospectNote.create({ data: { prospectId: p, legalEntityId: e, body: 'x', byAccountId: a } }),
      checklist: () =>
        db.prospectChecklist.upsert({
          where: { prospectId_item: { prospectId: p, item: 'KTP_NPWP' } },
          create: { prospectId: p, legalEntityId: e, item: 'KTP_NPWP', updatedBy: a },
          update: { status: 'VERIFIED' },
        }),
      update: () => db.prospect.update({ where: { id: p }, data: { stage: 'LOST', lostReason: 'x', picAccountId: a } }),
    };
    for (const [name, run] of Object.entries(calls)) expect(await accepted(run), name).not.toBe('PrismaClientValidationError');
  }, 30_000);

  it('would be refused when a child is nested under the composite relation (why they are flat)', async () => {
    // @ts-expect-error a literal written out is checked; the service's mapped one was not
    const nested = () => db.prospect.create({ data: { ...prospect, phones: { create: [{ legalEntityId: e, e164: '+628111111111' }] } } });
    expect(await accepted(nested)).toBe('PrismaClientValidationError');
  });
});
