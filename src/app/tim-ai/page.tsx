import type { Metadata } from 'next';

import { DenseTable } from '@/components/cards';
import { Chip } from '@/components/data-state';
import { Link } from '@/components/ui';
import type { TeamAccess } from '@/lib/agents/rules';
import { filterOf } from '@/lib/agents/tim';
import { ASSISTANT_IDS, ASSISTANTS, assistantKeyReady } from '@/lib/assistants/registry';
import { assistantUsage } from '@/lib/assistants/spend';
import { prisma } from '@/lib/db';
import { rupiah } from '@/lib/read/format';
import { readerFor, Run, yesterdayOf } from '@/lib/read/load';

import { Wait } from '../ringkasan/views';
import { Act, Area, Field, one, Submit } from '../calon-mitra/ui';
import { assistantSwitchAction, setAssistantCapAction, stopAllAction } from './actions';
import { ListHeadline, ListKpis, ListTable, Safe } from './blocks';
import { TimListLayout } from './compose';
import { TQ } from './questions';
import { gate, openTeam, Result, TimFrame } from './ui';
import { Section } from './views';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Tim AI' };

/** The assistants: their own caps and switches, outside the agent team's cap. Restyled; the actions are unchanged. */
async function Assistants({ access, run }: { access: TeamAccess; run: Run }) {
  const scope = await run.scope(yesterdayOf(run.now));
  const usage = await assistantUsage(prisma, scope.view.data?.scope.legalEntityIds ?? []);
  const engaged = new Set((await prisma.killSwitch.findMany({ where: { engaged: true } }).catch(() => null))?.map((k) => k.scope) ?? ['all']);
  const ready = await Promise.all(ASSISTANT_IDS.map((id) => assistantKeyReady(ASSISTANTS[id])));
  const off = (id: string) => engaged.has(`assistant:${id}`);
  return (
    <Section title={TQ.assistants}>
      <p className="text-text-2">Asisten Supervisor, Keuangan dan SDM punya plafon sendiri, di luar plafon tim agen. Biaya per akun memakai id yang dipendekkan dan peran, tanpa nama.</p>
      <DenseTable
        columns={[
          { key: 'name', label: 'Asisten' },
          { key: 'status', label: 'Status' },
          { key: 'cap', label: 'Plafon bulanan', numeric: true },
          { key: 'spent', label: 'Terpakai bulan ini', numeric: true },
          { key: 'answers', label: 'Jawaban tertulis', numeric: true },
          { key: 'edit', label: 'Ubah plafon' },
          { key: 'switch', label: 'Hentikan atau nyalakan' },
        ]}
        rows={usage.map((u, i) => ({
          id: u.id,
          cells: {
            name: ASSISTANTS[u.id].name,
            status: <Chip kind={off(u.id) ? 'hold' : u.cap.capped ? 'attention' : ready[i] ? 'complete' : 'empty'}>{off(u.id) ? 'Dihentikan' : u.cap.capped ? 'Plafon tercapai' : ready[i] ? 'Siap' : 'Belum aktif'}</Chip>,
            cap: u.cap.capIdr === null ? 'belum diatur' : rupiah(u.cap.capIdr),
            spent: rupiah(u.cap.spentIdr),
            answers: String(u.answers),
            edit: access.manage ? (
              <Act action={setAssistantCapAction} hidden={{ assistant: u.id }} className="flex items-end gap-2">
                <Field label="Plafon (Rp)" name="plafon" required maxLength={9} />
                <Submit tone="secondary">Simpan</Submit>
              </Act>
            ) : (
              'hanya dibaca'
            ),
            switch:
              access.manage || access.stop ? (
                <Act action={assistantSwitchAction} hidden={{ assistant: u.id, aksi: off(u.id) ? 'start' : 'stop' }} className="flex items-end gap-2">
                  <Field label="Alasan" name="alasan" required maxLength={500} />
                  <Submit tone="secondary">{off(u.id) ? 'Nyalakan' : 'Hentikan'}</Submit>
                </Act>
              ) : (
                'hanya dibaca'
              ),
          },
        }))}
      />
      {usage.some((u) => u.users.length > 0) ? (
        <ul className="list-disc pl-5">
          {usage.flatMap((u) =>
            u.users.map((x) => (
              <li key={`${u.id}-${x.actorId}`}>
                {ASSISTANTS[u.id].name}: akun {x.actorId.slice(0, 8)} ({x.role}), {x.answers} jawaban, {rupiah(x.costIdr)}
              </li>
            )),
          )}
        </ul>
      ) : null}
    </Section>
  );
}

/** "Hentikan semua agen?": the second confirmation, a card of its own. It claims only what stopAll does (switches of each agent; Tanya AI untouched). */
function Confirm() {
  return (
    <Section title="Hentikan semua agen?">
      <p>
        Setiap agen dimatikan lewat saklarnya sendiri. Tanya AI tetap berjalan. Pesan WhatsApp pelanggan langsung diteruskan ke CS, pemesanan lewat WhatsApp berhenti, dan lead iklan Meta ditahan. Menyalakan lagi dilakukan per agen.
      </p>
      <Act action={stopAllAction}>
        <Area label="Alasan" name="alasan" required maxLength={500} />
        <label className="flex items-center gap-2">
          <input type="checkbox" name="yakin" value="ya" required />
          <span>Ya, hentikan semua agen sekarang</span>
        </label>
        <div className="flex gap-4">
          <Submit>Hentikan semua agen</Submit>
          <Link variant="action" href="/tim-ai">
            Batal
          </Link>
        </div>
      </Act>
    </Section>
  );
}

/** AK-4d: Tim agen AI (Desain Akrab pages 22 and 23): three figures, the filter links, the table of agents with their switches. */
export default async function TimAiPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access, session } = await openTeam('/tim-ai');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame>
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const run = new Run(readerFor(session).reader, Date.now(), session.role, '/tim-ai');
  const confirming = one(q.hentikan) === 'semua' && (access.manage || access.stop);
  return (
    <TimFrame now={run.now}>
      <Result e={one(q.e)} ok={one(q.ok)} />
      <TimListLayout
        headline={
          <Wait title="Tim agen AI" card={false}>
            <Safe title="Tim agen AI" card={false} make={() => ListHeadline()} />
          </Wait>
        }
        kpis={
          <Wait title="Angka tim" card={false}>
            <Safe title="Angka tim" card={false} make={() => ListKpis()} />
          </Wait>
        }
        confirm={confirming ? <Confirm /> : null}
        list={
          <Wait title="Daftar agen">
            <Safe title="Daftar agen" make={() => ListTable({ access, filter: filterOf(one(q.tampil)) })} />
          </Wait>
        }
        assistants={
          <Wait title={TQ.assistants}>
            <Safe title={TQ.assistants} make={() => Assistants({ access, run })} />
          </Wait>
        }
      />
      <p className="mt-6">
        <Link variant="action" arrow href="/briefing">
          Buka briefing pagi
        </Link>
      </p>
    </TimFrame>
  );
}
