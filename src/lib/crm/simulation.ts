// AI-16: saved runs of the business simulation. A run is recomputed here from the posted inputs
// and the parameters in force (never from posted results), then stored append-only with the exact
// parameter rows, their version and the active prospectus handover at that time.
import type { Prisma, PrismaClient } from '@/generated/prisma/client';
import type { Assumptions } from '@/lib/area/assumptions';
import { withLegalEntities } from '@/lib/legal-entity-scope';
import { parameterRows, SCENARIOS, simulate, summaryOf, type ParamRow, type RunInput } from '@/lib/sim/depot';

import { history, lockProspect, type Ctx, type Fail, type Ok } from './service';

const PACKAGE_NAME = { OWNER: 'Paket Owner', GROUP: 'Paket Grup' } as const;

/** The ACTIVE handover's version label of a prospect, inside a scoped transaction. */
export const activeHandover = (tx: Prisma.TransactionClient, prospectId: string) =>
  tx.prospectusHandover.findFirst({ where: { prospectId, status: 'ACTIVE' }, select: { id: true, versionLabel: true } });

export async function saveSimulation(ctx: Ctx, prospectId: string, a: Assumptions, input: RunInput): Promise<Ok<{ runId: string }> | Fail> {
  const at = ctx.now ?? new Date();
  return withLegalEntities(ctx.db, ctx.legalEntityIds, async (tx): Promise<Ok<{ runId: string }> | Fail> => {
    const p = await lockProspect(tx, prospectId);
    if (!p) return { ok: false, error: 'NOT_FOUND' };
    const handover = await activeHandover(tx, p.id);
    const rows = parameterRows(a, handover?.versionLabel ?? null);
    const run = simulate(rows, input);
    if (!run.ok) return { ok: false, error: 'SIM_INPUT_INVALID' };
    const { result } = run;
    const results = {
      package: result.package,
      depotCount: result.depotCount,
      investmentIdr: result.investmentIdr,
      avgPriceIdr: result.avgPriceIdr,
      scenarios: Object.fromEntries(SCENARIOS.map((s) => [s, summaryOf(result.scenarios[s])])),
    };
    const row = await tx.prospectSimulation.create({
      data: {
        prospectId: p.id,
        legalEntityId: p.legalEntityId,
        package: input.package,
        inputs: input as unknown as Prisma.InputJsonValue,
        parameters: rows as unknown as Prisma.InputJsonValue,
        parametersVersion: a.version,
        handoverId: handover?.id ?? null,
        prospectusVersionLabel: handover?.versionLabel ?? null,
        results,
        createdBy: ctx.actor,
        createdAt: at,
      },
    });
    await history(tx, p, 'SIMULATION', ctx.actor, { to: row.id.slice(0, 8), note: `${PACKAGE_NAME[input.package]}, parameter versi ${a.version ?? 'bawaan kode'}` }, at);
    return { ok: true, runId: row.id };
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type SavedRun = {
  id: string;
  package: string;
  inputs: RunInput;
  parameters: ParamRow[];
  parametersVersion: number | null;
  prospectusVersionLabel: string | null;
  results: { scenarios: Record<string, { paybackMonth: number | null }> };
  createdBy: string;
  createdAt: Date;
};

const asRun = (r: Awaited<ReturnType<PrismaClient['prospectSimulation']['findFirst']>> & object): SavedRun => ({
  id: r.id,
  package: r.package,
  inputs: r.inputs as unknown as RunInput,
  parameters: r.parameters as unknown as ParamRow[],
  parametersVersion: r.parametersVersion,
  prospectusVersionLabel: r.prospectusVersionLabel,
  results: r.results as unknown as SavedRun['results'],
  createdBy: r.createdBy,
  createdAt: r.createdAt,
});

/** The newest saved runs of a prospect (the detail page lists 5). */
export async function lastRuns(db: PrismaClient, entityIds: readonly string[], prospectId: string, take = 5): Promise<SavedRun[]> {
  if (!UUID.test(prospectId)) return [];
  const rows = await withLegalEntities(db, entityIds, (tx) => tx.prospectSimulation.findMany({ where: { prospectId }, orderBy: { createdAt: 'desc' }, take }));
  return rows.map(asRun);
}

export async function getRun(db: PrismaClient, entityIds: readonly string[], prospectId: string, runId: string): Promise<SavedRun | null> {
  if (!UUID.test(prospectId) || !UUID.test(runId)) return null;
  const row = await withLegalEntities(db, entityIds, (tx) => tx.prospectSimulation.findFirst({ where: { id: runId, prospectId } }));
  return row ? asRun(row) : null;
}
