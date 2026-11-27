// AI-21: the pages of the role assistants. Server components. Every page has a deterministic part
// (tiles, the priority list, flags) that needs no LLM key; the question box only adds a worded answer.
import { Chip, type DataStatus, Note } from '@/components/data-state';
import { DenseTable, KpiCard } from '@/components/cards';
import { LockIcon, WarningIcon } from '@/components/icons';
import { Masthead } from '@/components/shell';
import { Link } from '@/components/ui';
import type { PrismaClient } from '@/generated/prisma/client';
import { mayViewFlags } from '@/lib/agents/finance/view';
import { RULE } from '@/lib/agents/labels';
import { NOT_A_DECISION } from '@/lib/agents/rules';
import { type Assistant, ASSISTANTS, assistantKeyReady, assistantsFor, type AssistantId } from '@/lib/assistants/registry';
import { type FactsCtx, field, isObj, num, supervisorInputs, supervisorTiles } from '@/lib/assistants/deterministic';
import { CAPPED_NOTICE, NO_KEY } from '@/lib/assistants/ask';
import { focusDepot, intentsOf } from '@/lib/assistants/plan';
import { citation, dataOf, type Got, loadSnapshot, type Snapshot } from '@/lib/assistants/read';
import { checklist, rankDepots, reasonText, type Ranked, TOP } from '@/lib/assistants/supervisor-rank';
import type { Session } from '@/lib/auth/session';
import { assistantCapState } from '@/lib/assistants/spend';
import { count, longDate, rupiah, wibDate } from '@/lib/read/format';
import { readerFor, Run } from '@/lib/read/load';
import type { Answer } from '@/lib/read/types';

import { NAV } from '../screens';
import { AskForm } from './[id]/ask-form';

export function AsistenFrame({ children, now = Date.now() }: { children: React.ReactNode; now?: number }) {
  return (
    <div className="@container bg-surface px-4 py-4 @min-[64rem]:px-8">
      <Masthead
        section="Asisten"
        items={NAV}
        meta={`${longDate(wibDate(now))} · sumber: Aplikasi Ops HYDROMART, dibaca dengan akses Anda sendiri · jawaban ${NOT_A_DECISION}`}
        metaShort={longDate(wibDate(now))}
        navLabel="Bagian"
      />
      <main>{children}</main>
    </div>
  );
}

const noAccess = (
  <Note title="Anda belum punya akses ke asisten ini." icon={<LockIcon />} look="border-dashed border-ink">
    Asisten ini dibuka untuk peran tertentu. Tanyakan ke HQ bila Anda merasa seharusnya bisa membukanya.
  </Note>
);

/** /asisten: only the cards of the role, each with its chip. */
export async function IndexBody({ session }: { session: Pick<Session, 'role'> }) {
  const mine = assistantsFor(session.role);
  const ready = await Promise.all(mine.map((a) => assistantKeyReady(a)));
  return (
    <AsistenFrame>
      <h1 className="type-display mt-4">Asisten</h1>
      <p className="mt-2 text-text-2">Asisten membaca angka dengan akses Anda sendiri dan menjawab dari angka itu. Jawabannya {NOT_A_DECISION}.</p>
      {mine.length === 0 ? (
        <div className="mt-4">{noAccess}</div>
      ) : (
        <ul className="mt-6 grid gap-4 @min-[48rem]:grid-cols-3">
          {mine.map((a, i) => (
            <li key={a.id} className="border-t border-ink pt-3">
              <h2 className="type-h2">
                <Link variant="action" href={`/asisten/${a.id}`}>
                  {a.name}
                </Link>
              </h2>
              <p className="mt-1 text-text-2">{a.blurb}</p>
              <div className="mt-2">
                <Chip kind={ready[i] ? 'complete' : 'empty'}>{ready[i] ? 'Siap' : 'Belum aktif'}</Chip>
              </div>
            </li>
          ))}
        </ul>
      )}
    </AsistenFrame>
  );
}

type Cell = { value: string; label?: string; comparisons?: { label: string; value: string }[]; status?: DataStatus };

/** One tile: the view's own state when there is no figure (HD's reason, said as HD said it), else the figure. */
function Tile({ got, question, label, make }: { got: Got | undefined; question: string; label: string; make: (a: Answer) => Cell | null }) {
  const a = dataOf(got);
  const cell = a ? make(a) : null;
  const status = cell?.status ?? got?.view.status ?? { state: 'empty' as const, reason: 'Belum dibaca.' };
  return (
    <KpiCard
      question={question}
      status={cell && !cell.status ? got!.view.status : status}
      label={cell?.label ?? a?.label ?? label}
      value={cell?.value ?? ''}
      comparisons={cell?.comparisons}
    />
  );
}

const hidden = (reason: string): DataStatus => ({ state: 'hidden', reason, partial: false });
const small = hidden('Karyawan di balik angka ini kurang dari 3, jadi angkanya tidak diberikan.');

function Tiles({ id, snap, ctx }: { id: AssistantId; snap: Snapshot; ctx: FactsCtx }) {
  const g = snap.gots;
  if (id === 'supervisor') {
    const t = supervisorTiles(ctx);
    return (
      <div className="mt-6 grid gap-4 @min-[48rem]:grid-cols-2 @min-[64rem]:grid-cols-4">
        <Tile got={g['V-01']} question="Berapa kunjungan bulan ini?" label="kunjungan selesai bulan ini" make={() => (t.visitsMonth === null ? null : { value: count(t.visitsMonth, 'kunjungan') })} />
        <Tile got={g['V-03']} question="Berapa tindak lanjut yang masih terbuka?" label="tindak lanjut terbuka" make={() => (t.open === null ? null : { value: count(t.open, 'tindak lanjut') })} />
        <Tile got={g['V-03']} question="Berapa yang sudah lewat tenggat?" label="tindak lanjut lewat tenggat" make={() => (t.overdue === null ? null : { value: count(t.overdue, 'tindak lanjut') })} />
        <Tile got={g['V-02']} question="Berapa depot belum dikunjungi lebih dari 14 hari?" label="depot" make={() => (t.notVisited === null ? null : { value: count(t.notVisited, 'depot') })} />
      </div>
    );
  }
  if (id === 'keuangan') {
    const n = (a: Answer) => num(a.value);
    return (
      <div className="mt-6 grid gap-4 @min-[48rem]:grid-cols-2 @min-[64rem]:grid-cols-3">
        <Tile got={g['P-03']} question="Berapa omzet bersih bulan ini?" label="omzet bersih" make={(a) => (n(a) === null ? null : { value: rupiah(n(a)!) })} />
        <Tile
          got={g['U-04']}
          question="Berapa kas COD yang belum disetor?"
          label="COD belum disetor"
          make={(a) => {
            const t = isObj(a.value) && 'total' in a.value ? a.value.total : a.value;
            const un = num(field(t, 'undepositedIdr'));
            return un === null ? null : { value: rupiah(un), comparisons: [{ label: 'Kekurangan setoran', value: rupiah(num(field(t, 'shortfallIdr')) ?? 0) }, { label: 'Kelebihan setoran', value: rupiah(num(field(t, 'surplusIdr')) ?? 0) }] };
          }}
        />
        <Tile
          got={g['U-05']}
          question="Berapa selisih laci kasir bulan ini?"
          label="selisih laci kasir"
          make={(a) => {
            const v = field(a.value, 'shiftVariance');
            const short = num(field(v, 'shortfallIdr'));
            if (short === null) return { value: '', status: { state: 'empty', reason: isObj(v) && typeof v.reason === 'string' ? v.reason : 'Selisih shift belum terbaca.' } };
            return { value: rupiah(short), comparisons: [{ label: 'Kelebihan', value: rupiah(num(field(v, 'surplusIdr')) ?? 0) }] };
          }}
        />
        <Tile
          got={g['U-02']}
          question="Berapa pembayaran menunggu 8 hari atau lebih?"
          label="pembayaran menunggu 8 hari atau lebih"
          make={(a) => {
            const t = isObj(a.value) && 'total' in a.value ? a.value.total : a.value;
            const old = field(field(t, 'byAge'), '8+');
            return isObj(field(t, 'byAge')) ? { value: rupiah(num(field(old, 'amountIdr')) ?? 0), comparisons: [{ label: 'Transaksi', value: count(num(field(old, 'count')) ?? 0, '') }] } : null;
          }}
        />
        <Tile got={g['L-06']} question="Berapa laba kotor bulan ini?" label="laba kotor" make={(a) => (n(a) === null ? null : { value: rupiah(n(a)!) })} />
        <Tile
          got={g['L-07']}
          question="Berapa laba bersih dan marginnya?"
          label="laba bersih"
          make={(a) => (n(a) === null ? null : { value: rupiah(n(a)!), comparisons: num(g['L-08']?.view.data?.value) === null ? [{ label: 'Margin', value: 'belum final' }] : [{ label: 'Margin bersih', value: `${num(g['L-08']!.view.data!.value)}%` }] })}
        />
        <Tile got={g['L-09']} question="Berapa arus kas bulan ini?" label="arus kas" make={(a) => (n(a) === null ? null : { value: rupiah(n(a)!) })} />
      </div>
    );
  }
  const rate = (a: Answer) => field(a.value, 'rate');
  return (
    <div className="mt-6 grid gap-4 @min-[48rem]:grid-cols-3">
      <Tile
        got={g['H-01']}
        question="Berapa karyawan aktif sekarang?"
        label="karyawan aktif"
        make={(a) => {
          const total = num(field(a.value, 'total'));
          return total === null ? { value: '', status: small } : { value: count(total, 'karyawan') };
        }}
      />
      <Tile
        got={g['H-02']}
        question="Bagaimana kehadiran bulan terakhir yang sudah tutup?"
        label="tingkat kehadiran dari hari kerja terjadwal"
        make={(a) => {
          const r = rate(a);
          if (!isObj(r) || r.status !== 'ok' || num(r.value) === null) return { value: '', status: isObj(r) && r.status === 'belum_ada' ? { state: 'empty', reason: String(r.reason ?? 'Belum ada data.') } : small };
          const cell = (k: string) => (num(field(a.value, k)) === null ? 'kurang dari 3' : count(num(field(a.value, k))!, 'hari'));
          return { value: `${r.value}%`, comparisons: [{ label: 'Hadir', value: cell('present') }, { label: 'Terlambat', value: cell('late') }, { label: 'Tidak hadir', value: cell('absent') }, { label: 'Cuti', value: cell('leave') }, { label: 'Menunggu keputusan', value: cell('pending') }] };
        }}
      />
      <Tile
        got={g['H-07']}
        question="Berapa turnover bulan lalu?"
        label="turnover bulan lalu"
        make={(a) => {
          const v = num(a.value) ?? num(field(a.value, 'rate'));
          return v === null ? null : { value: `${v}%` };
        }}
      />
    </div>
  );
}

function Priority({ ranked, ctx, focus }: { ranked: Ranked[]; ctx: FactsCtx; focus: string | null }) {
  const named = (r: Ranked) => (
    <ul className="list-disc pl-5">
      {r.reasons.map((x) => (
        <li key={x.code}>{reasonText(x, String(x.n ?? ''))}</li>
      ))}
    </ul>
  );
  const focused = focus ? rankDepots(supervisorInputs(ctx), Number.POSITIVE_INFINITY).find((r) => r.depotId === focus) : undefined;
  const shown = focused && !ranked.some((r) => r.depotId === focus) ? [focused, ...ranked] : ranked;
  return (
    <section className="mt-8 border-t border-ink pt-4" aria-label="Depot yang perlu dikunjungi">
      <h2 className="type-h2">Depot yang perlu dikunjungi</h2>
      <p className="mt-1 text-text-2">Urutan dihitung aplikasi dari aturan poin yang tetap, bukan oleh AI. Bukan penilaian atas orang.</p>
      {shown.length === 0 ? (
        <p className="mt-3">Tidak ada depot yang perlu diprioritaskan menurut data yang terbaca.</p>
      ) : (
        <div className="mt-3">
          <DenseTable
            columns={[
              { key: 'depot', label: 'Depot' },
              { key: 'points', label: 'Poin', numeric: true },
              { key: 'why', label: 'Alasan' },
              { key: 'todo', label: 'Yang dicek' },
            ]}
            rows={shown.slice(0, focus ? TOP + 1 : TOP).map((r) => ({
              id: r.depotId,
              cells: {
                depot: r.depotId === focus ? `${r.name} (dipilih)` : r.name,
                points: String(r.points),
                why: named(r),
                todo: (
                  <ul className="list-disc pl-5">
                    {checklist(r).map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ),
              },
            }))}
          />
        </div>
      )}
      {focus && !focused ? <p className="mt-3 text-text-2">Depot yang dipilih tidak punya alasan untuk diprioritaskan menurut data yang terbaca.</p> : null}
    </section>
  );
}

function Flags({ flags, snap }: { flags: { rule: string; depotId: string | null; period: string }[]; snap: Snapshot }) {
  const name = (id: string | null) => (id ? (snap.depots.find((d) => d.depotId === id)?.name ?? 'depot tanpa nama') : 'seluruh jaringan');
  return (
    <section className="mt-8 border-t border-ink pt-4" aria-label="Kejanggalan kas yang masih terbuka">
      <h2 className="type-h2">Kejanggalan kas yang masih terbuka</h2>
      {flags.length === 0 ? (
        <p className="mt-3">Tidak ada tanda yang masih terbuka.</p>
      ) : (
        <ul className="mt-3 list-disc pl-5">
          {flags.map((f, i) => (
            <li key={i}>
              {RULE[f.rule] ?? 'Tanda kas'}: {name(f.depotId)}, periode {f.period}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3">
        <Link variant="action" arrow href="/tim-ai/keuangan">
          Buka layar tanda kejanggalan
        </Link>
      </div>
    </section>
  );
}

/** /asisten/<id>: the tiles and lists first, then the question box. `db` is for the hold state and the flags. */
export async function AssistantBody({ session, id, depot, db, path }: { session: Session; id: AssistantId; depot?: string; db: PrismaClient; path: string }) {
  const assistant: Assistant = ASSISTANTS[id];
  if (!assistant.roles.includes(session.role)) {
    return (
      <AsistenFrame>
        <h1 className="type-display mt-4">{assistant.name}</h1>
        <div className="mt-4">{noAccess}</div>
      </AsistenFrame>
    );
  }
  const { reader } = readerFor(session);
  const run = new Run(reader, Date.now(), session.role, path);
  const [snap, ready, cap] = await Promise.all([loadSnapshot(run, id), assistantKeyReady(assistant), assistantCapState(db, id, new Date(run.now))]);
  const focus = id === 'supervisor' ? focusDepot(depot, snap.depots) : null;
  const ctx: FactsCtx = { snap, now: run.now, role: session.role, focus };
  if (id === 'supervisor') {
    const holds = await db.depotHoldState.findMany({ where: { depotId: { in: snap.depots.map((d) => d.depotId) } }, select: { depotId: true, status: true } });
    ctx.holds = new Map(holds.map((h) => [h.depotId, h.status === 'ACTIVE']));
  }
  const flags = id === 'keuangan' && mayViewFlags(session.role) ? await db.financeFlag.findMany({ where: { status: 'OPEN' }, select: { rule: true, depotId: true, period: true }, orderBy: { createdAt: 'desc' }, take: 50 }) : null;
  const ranked = id === 'supervisor' ? rankDepots(supervisorInputs(ctx)) : [];
  const note = !ready ? NO_KEY : cap.capped ? CAPPED_NOTICE : null;
  return (
    <AsistenFrame now={run.now}>
      <h1 className="type-display mt-4">{assistant.name}</h1>
      <p className="mt-2 text-text-2">{assistant.blurb} Jawaban {NOT_A_DECISION}.</p>
      <Tiles id={id} snap={snap} ctx={ctx} />
      {id === 'supervisor' ? <Priority ranked={ranked} ctx={ctx} focus={focus} /> : null}
      {flags ? <Flags flags={flags} snap={snap} /> : null}
      <p className="type-caption mt-4 text-label">{citation(Object.values(snap.gots)) || 'Belum ada angka yang terbaca.'}</p>
      <section className="mt-8 border-t border-ink pt-4" aria-label="Tanya asisten">
        <h2 className="type-h2">Tanya {assistant.name.replace('Asisten ', 'asisten ')}</h2>
        {note ? (
          <p role="status" className="mt-2 rounded-hm border border-attention-fill bg-attention-bg p-3 text-attention-text">
            <WarningIcon /> {note}
          </p>
        ) : null}
        {cap.warn && mayViewFlags(session.role) ? <p className="mt-2 text-text-2">Plafon asisten ini sudah terpakai {cap.usedPercent}% bulan ini.</p> : null}
        <AskForm assistantId={id} depot={focus ?? ''} chips={intentsOf(id).map((i) => ({ key: i.key, question: i.question }))} />
      </section>
    </AsistenFrame>
  );
}

