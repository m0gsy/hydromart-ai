import type { Metadata } from 'next';

import { Wait } from '@/app/ringkasan/views';
import { Note } from '@/components/data-state';
import { teamAccess } from '@/lib/agents/access';
import { requireSession } from '@/lib/auth/session';
import { crmAccess } from '@/lib/crm/access';
import { readerFor, Run } from '@/lib/read/load';
import { cleanQuery } from '@/lib/search/cari';

import { Frame } from '../screens';
import { AgentSection, DepotSection, ProspectSection, Unreadable } from './sections';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Cari' };

/**
 * AK-4e: the header's search. Depot from the reader's own scope, agents for those Tim AI lets in, calon mitra by the
 * CRM's own rules: only a full-access reader searches calon mitra (names, a masked phone); aggregate readers get no section and no count, since a count would tell whether a name or number is a lead. The query is
 * personal data: it is never logged.
 */
export default async function CariPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const params = (await searchParams) ?? {};
  const q = cleanQuery(params.q);
  const session = await requireSession('/cari');
  const [crm, team] = await Promise.all([crmAccess(session.token), teamAccess(session.token)]);
  const run = new Run(readerFor(session).reader, Date.now(), session.role, '/cari');
  return (
    <Frame title="Cari" now={run.now} crm={crm.kind === 'full' || crm.kind === 'aggregate' ? crm.kind : 'none'}>
      <h1 className="type-display mt-4">Cari</h1>
      {q === null ? (
        <div className="mt-4">
          <Note title="Ketik minimal 2 huruf untuk mencari.">Paling banyak 80 huruf.</Note>
        </div>
      ) : (
        <div className="mt-4 flex flex-col gap-4">
          <Wait title="Depot">
            <DepotSection run={run} q={q} />
          </Wait>
          {team.kind === 'ok' ? (
            <Wait title="Agen">
              <AgentSection q={q} />
            </Wait>
          ) : team.kind === 'unavailable' ? (
            <Unreadable title="Agen" text="Agen belum bisa dicari: akses Tim AI tidak terbaca." />
          ) : null}
          {crm.kind === 'full' ? (
            <Wait title="Calon mitra">
              <ProspectSection q={q} entities={crm.legalEntities} />
            </Wait>
          ) : crm.kind === 'unavailable' ? (
            <Unreadable title="Calon mitra" text="Calon mitra belum bisa dicari: akses CRM tidak terbaca." />
          ) : null}
        </div>
      )}
    </Frame>
  );
}
