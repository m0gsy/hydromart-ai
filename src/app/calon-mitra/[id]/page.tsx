import type { Metadata } from 'next';

import { EmptyNote } from '@/components/data-state';
import { Link } from '@/components/ui';
import { prisma } from '@/lib/db';
import { advise } from '@/lib/crm/advice';
import { buildDraftBody, defaultDepotName, draftBlockers, readDraft, type DraftSource } from '@/lib/crm/draft';
import { BLOCKER, CAPITAL, CHECKLIST_ITEM, CHECKLIST_STATUS, HISTORY_KIND, LABEL, OWNERSHIP, RESPONSIVENESS, SERIOUSNESS, SOURCE, STAGE, START_PLAN } from '@/lib/crm/labels';
import { FACTOR_NAME, type Factor } from '@/lib/crm/score';
import { historyValue } from '@/lib/crm/history';
import { picCandidates, picName } from '@/lib/crm/pics';
import { getProspect } from '@/lib/crm/queries';
import { lastRuns } from '@/lib/crm/simulation';
import { invoicesEnabled, quotesEnabled } from '@/lib/docs/config';
import { dayLabel, longDate, wibClock, wibDate } from '@/lib/read/format';

import {
  addFollowUpAction,
  addNoteAction,
  assignPicAction,
  changeStageAction,
  completeFollowUpAction,
  createDraftAction,
  decideCorrectionAction,
  overrideLabelAction,
  purgeAction,
  recordProspectusAction,
  requestCorrectionAction,
  setChecklistAction,
  setAssessmentAction,
  setConsentAction,
  updateDetailsAction,
} from '../actions';
import { waChatPanel } from '../wa/chat-panel';
import { Act, Area, blocked, CrmFrame, Field, one, openCrm, Pick, picOptions, Result, SubNav, Submit } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Calon mitra' };

const at = (d: Date) => `${dayLabel(wibDate(d))}, ${wibClock(d)}`;
const H2 = 'type-h2 mt-8 border-t border-ink pt-4';

/** AI-13b: one calon mitra: who, the stage and its history, follow-ups, notes, prospectus and checklist. */
export default async function DetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const q = (await searchParams) ?? {};
  const { session, access } = await openCrm(`/calon-mitra/${id}`);
  const stop = blocked(access, false);
  if (stop || access.kind !== 'full') {
    return (
      <CrmFrame access={access}>
        <div className="mt-4">{stop}</div>
      </CrmFrame>
    );
  }
  const entityIds = access.legalEntities.map((e) => e.id);
  const [p, people, runs] = await Promise.all([getProspect(prisma, entityIds, id), picCandidates(session.token), lastRuns(prisma, entityIds, id)]);
  // What HQ did with the draft is asked only of a calon mitra that can have one, and fails soft.
  const draft = p && (p.stage === 'WON' || p.stage === 'ONBOARDING') ? await readDraft(session.token, p.id) : null;
  const nm = (account: string) => picName(people, account, session.sub);
  const frame = (body: React.ReactNode) => (
    <CrmFrame access={access}>
      <SubNav access={access} current="daftar" />
      <Result e={one(q.e)} ok={one(q.ok)} d={one(q.d)} />
      {body}
    </CrmFrame>
  );
  if (!p) return frame(<div className="mt-4"><EmptyNote title="Calon mitra tidak ditemukan di badan hukum Anda" /></div>);

  const closed = p.stage === 'WON' || p.stage === 'LOST' || p.stage === 'ONBOARDING';
  const active = p.handovers.find((h) => h.status === 'ACTIVE');
  const pending = p.handovers.find((h) => h.status === 'PENDING_CORRECTION');
  const label = p.scoreLabelOverride ?? p.scoreLabel;
  const stageChoices = Object.fromEntries(Object.entries(STAGE).filter(([k]) => k !== p.stage && k !== 'ONBOARDING'));
  const me = session.sub;
  const saran = advise(
    {
      stage: p.stage,
      label,
      createdAt: p.createdAt,
      openFollowUps: p.followUps.filter((f) => !f.doneAt).map((f) => f.dueAt),
      followUpsEver: p.followUps.length,
      handedOn: active?.handedOn ?? null,
    },
    new Date(),
  );
  const factors = Array.isArray(p.scoreFactors) ? (p.scoreFactors as unknown as Factor[]) : [];

  return frame(
    <>
      <h1 className="type-display mt-4">{p.fullName}</h1>
      <p className="mt-1 text-text-2">
        {STAGE[p.stage]} · {p.city}
        {p.province ? `, ${p.province}` : ''} · sumber {SOURCE[p.source]} · PIC {nm(p.picAccountId)} · label {label ? LABEL[label] : 'belum dinilai'}
      </p>
      <dl className="mt-4 grid max-w-3xl grid-cols-1 gap-x-8 gap-y-1 @min-[40rem]:grid-cols-2">
        {[
          ['Lokasi rencana depot', p.locationText ? `${p.locationText}${p.districtName ? ` (kecamatan ${p.districtName}, kode ${p.districtCode})` : ''}` : 'belum diisi'],
          ['Pekerjaan', p.occupation ?? 'belum diisi'],
          ['Kisaran modal', CAPITAL[p.capitalRange]],
          ['Lokasi', OWNERSHIP[p.locationOwnership]],
          ['Paket diminati', p.packageInterest ?? 'belum diisi'],
          ['Rencana mulai', START_PLAN[p.startPlan]],
          ['Tindak lanjut berikut', p.nextFollowUpAt ? at(p.nextFollowUpAt) : 'belum dijadwalkan'],
        ].map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4 border-b border-rule py-1">
            <dt className="text-label">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>

      {saran.length > 0 ? (
        <section aria-label="Saran" className="mt-4 rounded-hm border border-rule p-3">
          <p className="type-kicker text-label">Saran</p>
          <ul className="mt-1">
            {saran.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <h2 className={H2}>Skor</h2>
      {p.scoreValue === null ? (
        <p className="mt-2 text-text-2">Belum dihitung.</p>
      ) : (
        <>
          <p className="mt-2">
            Skor <strong>{p.scoreValue}</strong> dari 100
            {p.scoreLabel ? ', label dari skor: ' + LABEL[p.scoreLabel] : ''}
            {p.scoreLabelOverride ? '. Label diubah manual, jadi yang tampil: ' + LABEL[p.scoreLabelOverride] : ''}.
          </p>
          <table className="type-table mt-2 w-full max-w-xl">
            <thead>
              <tr className="border-b border-ink">
                <th scope="col" className="type-caption px-2 py-2 text-left text-label">Faktor</th>
                <th scope="col" className="type-caption px-2 py-2 text-right text-label">Poin (maksimum 20)</th>
              </tr>
            </thead>
            <tbody>
              {factors.map((f) => (
                <tr key={f.key} className="border-b border-rule">
                  <th scope="row" className="px-2 py-2 text-left font-normal">{FACTOR_NAME[f.key] ?? f.key}</th>
                  <td className="px-2 py-2 text-right">{f.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <Act action={setAssessmentAction} hidden={{ id: p.id }} className="mt-4 flex max-w-xl flex-wrap items-end gap-4">
        <Pick label="Keseriusan" name="seriousness" options={SERIOUSNESS} defaultValue={p.seriousness} />
        <Pick label="Respons" name="responsiveness" options={RESPONSIVENESS} defaultValue={p.responsiveness} />
        <Submit tone="secondary">Simpan penilaian</Submit>
      </Act>
      <Act action={overrideLabelAction} hidden={{ id: p.id }} className="mt-4 flex max-w-xl flex-col gap-3">
        <Pick label="Ubah label dengan tangan" name="label" options={LABEL} defaultValue={p.scoreLabelOverride ?? ''} empty="Pakai label dari skor" />
        <Field label="Catatan (wajib)" name="note" required maxLength={2000} />
        <div>
          <Submit tone="secondary">Simpan label</Submit>
        </div>
      </Act>

      <h2 className={H2}>Ubah data</h2>
      <Act action={updateDetailsAction} hidden={{ id: p.id }} className="mt-3 flex max-w-2xl flex-col gap-3">
        <Field label="Nama lengkap" name="fullName" required maxLength={120} defaultValue={p.fullName} />
        <Field label="Kota" name="city" required maxLength={80} defaultValue={p.city} />
        <Field label="Provinsi" name="province" maxLength={80} defaultValue={p.province ?? ''} />
        <Field label="Pekerjaan" name="occupation" maxLength={80} defaultValue={p.occupation ?? ''} />
        <Pick label="Kisaran modal" name="capitalRange" options={CAPITAL} defaultValue={p.capitalRange} />
        <Pick label="Kepemilikan lokasi" name="locationOwnership" options={OWNERSHIP} defaultValue={p.locationOwnership} />
        <Field label="Paket yang diminati" name="packageInterest" maxLength={60} defaultValue={p.packageInterest ?? ''} />
        <Pick label="Rencana mulai" name="startPlan" options={START_PLAN} defaultValue={p.startPlan} />
        <Pick label="Sumber info" name="source" options={SOURCE} defaultValue={p.source} />
        <div>
          <Submit tone="secondary">Simpan data</Submit>
        </div>
      </Act>

      <h2 className={H2}>Nomor WhatsApp</h2>
      <ul className="mt-2">
        {p.phones.map((ph) => {
          const consented = ph.consent && !ph.withdrawnAt;
          return (
            <li key={ph.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-rule py-2">
              <span>
                {ph.e164}
                {ph.isPrimary ? ' (utama)' : ''} · {consented ? `setuju dihubungi sejak ${at(ph.consentAt as Date)}` : ph.withdrawnAt ? `persetujuan dicabut ${at(ph.withdrawnAt)}` : 'belum ada persetujuan'}
              </span>
              <Act action={setConsentAction} hidden={{ id: p.id, phoneId: ph.id, give: consented ? '0' : '1' }} className="flex">
                <Submit tone="secondary">{consented ? 'Cabut persetujuan' : 'Catat persetujuan'}</Submit>
              </Act>
            </li>
          );
        })}
      </ul>

      {await waChatPanel({ access, prospectId: p.id, me: session.sub })}

      <h2 className={H2}>Tahap</h2>
      {closed ? (
        <p className="mt-2 text-text-2">
          Tahap {STAGE[p.stage]} tidak diubah dengan tangan.
          {p.lostReason ? ` Alasan: ${p.lostReason}` : ''}
          {p.agreementSignedOn ? ` Perjanjian ditandatangani ${longDate(p.agreementSignedOn)}.` : ''}
        </p>
      ) : (
        <Act action={changeStageAction} hidden={{ id: p.id }}>
          <Pick label="Pindah ke tahap" name="to" options={stageChoices} />
          <Area label="Catatan (wajib untuk mundur)" name="note" />
          <Area label="Alasan kalah (wajib untuk Kalah)" name="lostReason" />
          <Field label="Tanggal perjanjian ditandatangani (untuk Closing)" name="agreementSignedOn" type="date" hint="Paling cepat 14 hari kalender setelah prospektus diserahkan, dan tidak setelah hari ini." />
          <div>
            <Submit>Ubah tahap</Submit>
          </div>
        </Act>
      )}

      <h2 className={H2}>PIC</h2>
      <Act action={assignPicAction} hidden={{ id: p.id }}>
        <Pick label="PIC baru" name="pic" options={picOptions(people, me, p.picAccountId)} defaultValue={p.picAccountId} />
        <Field label="Catatan" name="note" maxLength={2000} />
        <div>
          <Submit tone="secondary">Ganti PIC</Submit>
        </div>
      </Act>

      <h2 className={H2}>Tindak lanjut</h2>
      {p.followUps.length === 0 ? <p className="mt-2 text-text-2">Belum ada tindak lanjut.</p> : null}
      <ul className="mt-2">
        {p.followUps.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-rule py-2">
            <span>
              {at(f.dueAt)} · {nm(f.assignedTo)}
              {f.note ? ` · ${f.note}` : ''} · {f.doneAt ? `selesai ${at(f.doneAt)}` : 'belum selesai'}
            </span>
            {f.doneAt ? null : (
              <Act action={completeFollowUpAction} hidden={{ id: p.id, followUpId: f.id }} className="flex">
                <Submit tone="secondary">Tandai selesai</Submit>
              </Act>
            )}
          </li>
        ))}
      </ul>
      <Act action={addFollowUpAction} hidden={{ id: p.id }}>
        <Field label="Jadwal (WIB)" name="dueAt" type="datetime-local" required />
        <Field label="Catatan" name="note" maxLength={2000} />
        <div>
          <Submit>Tambah tindak lanjut</Submit>
        </div>
      </Act>

      <h2 className={H2}>Prospektus</h2>
      {active ? (
        <p className="mt-2">
          Diserahkan {longDate(active.handedOn)} · versi {active.versionLabel} · bukti {active.receiptRef}
          <br />
          <span className="type-caption break-all text-label">SHA-256 {active.sha256}</span>
        </p>
      ) : (
        <p className="mt-2 text-text-2">Belum ada serah terima prospektus. Mencatatnya memindahkan calon mitra ke Presentasi.</p>
      )}
      {pending ? (
        <div className="mt-3 rounded-hm border border-rule p-3">
          <p>
            Koreksi menunggu persetujuan: tanggal {longDate(pending.handedOn)}, versi {pending.versionLabel}, bukti {pending.receiptRef}. Diajukan{' '}
            {pending.recordedBy === me ? 'oleh Anda, jadi harus diputuskan orang lain' : `oleh ${nm(pending.recordedBy)}`}.
          </p>
          {pending.recordedBy === me ? null : (
            <div className="mt-3 flex flex-wrap gap-3">
              <Act action={decideCorrectionAction} hidden={{ id: p.id, handoverId: pending.id, decision: 'approve' }} className="flex">
                <Submit>Setujui koreksi</Submit>
              </Act>
              <Act action={decideCorrectionAction} hidden={{ id: p.id, handoverId: pending.id, decision: 'reject' }} className="flex">
                <Submit tone="secondary">Tolak koreksi</Submit>
              </Act>
            </div>
          )}
        </div>
      ) : null}
      {closed || pending ? null : (
        <Act action={active ? requestCorrectionAction : recordProspectusAction} hidden={{ id: p.id }} enctype="multipart/form-data">
          <p className="type-caption text-label">
            {active ? 'Tanggal serah terima terkunci. Untuk mengubahnya, ajukan koreksi yang harus disetujui orang lain.' : 'Berkas PDF dihitung SHA-256-nya di server dan tidak disimpan.'}
          </p>
          <Field label="Tanggal diserahkan" name="handedOn" type="date" required />
          <Field label="Versi prospektus" name="versionLabel" required maxLength={40} />
          <Field label="ID pesan atau tanda terima" name="receiptRef" required maxLength={200} />
          <label className="flex flex-col gap-1">
            <span className="type-label text-ink">Berkas PDF prospektus</span>
            <input name="pdf" type="file" accept="application/pdf" required className="min-h-12" />
          </label>
          <div>
            <Submit>{active ? 'Ajukan koreksi' : 'Catat serah terima'}</Submit>
          </div>
        </Act>
      )}

      {quotesEnabled() ? (
        <>
          <h2 className={H2}>Penawaran</h2>
          <p className="mt-2">
            <Link variant="action" arrow href={`/calon-mitra/${p.id}/penawaran`}>
              Buka penawaran dan proposal
            </Link>
          </p>
        </>
      ) : null}

      {invoicesEnabled() ? (
        <>
          <h2 className={H2}>Invoice</h2>
          <p className="mt-2">
            <Link variant="action" arrow href={`/calon-mitra/${p.id}/invoice`}>
              Buka invoice
            </Link>
          </p>
        </>
      ) : null}

      <h2 className={H2}>Simulasi usaha</h2>
      <p className="mt-2">
        <Link variant="action" arrow href={`/calon-mitra/${p.id}/simulasi`}>
          Buka simulasi usaha
        </Link>
      </p>
      {runs.length > 0 ? (
        <ul className="mt-2">
          {runs.map((r) => (
            <li key={r.id} className="border-b border-rule py-2">
              {at(r.createdAt)} · {r.inputs.package === 'GROUP' ? 'Paket Grup' : 'Paket Owner'} · {r.inputs.gallonsPerDay} galon/hari · dasar:{' '}
              {r.results.scenarios.dasar?.paybackMonth ? `pengembalian modal bulan ${r.results.scenarios.dasar.paybackMonth}` : 'pengembalian modal lebih dari 36 bulan'} · parameter{' '}
              {r.parametersVersion === null ? 'bawaan kode' : `versi ${r.parametersVersion}`} · oleh {nm(r.createdBy)}{' '}
              <Link variant="action" href={`/calon-mitra/${p.id}/simulasi/${r.id}`}>
                Buka
              </Link>
            </li>
          ))}
        </ul>
      ) : null}

      <h2 className={H2}>Daftar periksa</h2>
      <ul className="mt-2">
        {(Object.keys(CHECKLIST_ITEM) as (keyof typeof CHECKLIST_ITEM)[]).map((item) => {
          const row = p.checklist.find((c) => c.item === item);
          return (
            <li key={item} className="border-b border-rule py-2">
              <p>
                <strong className="font-semibold">{CHECKLIST_ITEM[item]}</strong>: {CHECKLIST_STATUS[row?.status ?? 'NOT_STARTED']}
                {row?.note ? ` · ${row.note}` : ''}
              </p>
              <Act action={setChecklistAction} hidden={{ id: p.id, item }} className="mt-2 flex flex-wrap items-end gap-3">
                <Pick label="Status" name="status" options={CHECKLIST_STATUS} defaultValue={row?.status ?? 'NOT_STARTED'} />
                <Field label="Catatan" name="note" maxLength={2000} />
                <Submit tone="secondary">Simpan</Submit>
              </Act>
            </li>
          );
        })}
      </ul>

      <h2 className={H2}>Catatan</h2>
      <Act action={addNoteAction} hidden={{ id: p.id }}>
        <Area label="Catatan baru" name="body" required />
        <div>
          <Submit>Simpan catatan</Submit>
        </div>
      </Act>
      <ul className="mt-3">
        {p.notes.map((n) => (
          <li key={n.id} className="border-b border-rule py-2">
            <p className="type-caption text-label">
              {at(n.at)} · {nm(n.byAccountId)}
            </p>
            <p className="whitespace-pre-wrap">{n.body}</p>
          </li>
        ))}
      </ul>

      <h2 className={H2}>Riwayat</h2>
      <ol className="mt-2">
        {p.history.map((h) => (
          <li key={h.id} className="border-b border-rule py-2">
            <p className="type-caption text-label">
              {at(h.at)} · {h.byAccountId === null ? 'sistem' : nm(h.byAccountId)} · {HISTORY_KIND[h.kind]}
            </p>
            <p>
              {h.fromValue ? `${historyValue(h.kind, h.fromValue, nm)} menjadi ` : ''}
              {historyValue(h.kind, h.toValue, nm)}
              {h.note ? ` (${h.note})` : ''}
            </p>
          </li>
        ))}
      </ol>

      {p.stage === 'WON' || p.stage === 'ONBOARDING' ? (
        <>
          <h2 className={H2}>Depot di hydromart</h2>
          {p.stage === 'ONBOARDING' ? (
            <p className="mt-2">
              Depot sudah aktif{p.onboardedDepotCode ? `, kode ${p.onboardedDepotCode}` : ''}{p.onboardedAt ? ` sejak ${at(p.onboardedAt)}` : ''}.
            </p>
          ) : (
            <>
              {draft?.kind === 'unavailable' ? <p className="mt-2 text-text-2">Status draft belum bisa dibaca dari hydromart.</p> : null}
              {draft?.kind === 'none' ? <p className="mt-2 text-text-2">Belum ada draft depot.</p> : null}
              {draft?.kind === 'ok' && draft.draft.status === 'DRAFT' ? <p className="mt-2">Draft sudah dikirim dan menunggu persetujuan HQ.</p> : null}
              {draft?.kind === 'ok' && draft.draft.status === 'ACTIVATED' ? (
                <p className="mt-2">HQ sudah mengaktifkan depot{draft.draft.depotCode ? `, kode ${draft.draft.depotCode}` : ''}. Tahap berubah sendiri ke Onboarding.</p>
              ) : null}
              {draft?.kind === 'ok' && draft.draft.status === 'REJECTED' ? (
                <p className="mt-2">HQ menolak draft{draft.draft.decisionNote ? `: ${draft.draft.decisionNote}` : ''}. Perbaiki lalu buat draft lagi.</p>
              ) : null}
              {(() => {
                const waiting = draft?.kind === 'ok' && (draft.draft.status === 'DRAFT' || draft.draft.status === 'ACTIVATED');
                if (waiting) return null;
                const source = p as unknown as DraftSource;
                const blockers = draftBlockers(source);
                if (blockers.length > 0) {
                  return (
                    <div className="mt-3">
                      <p className="text-text-2">Draft depot belum bisa dibuat:</p>
                      <ul className="list-disc pl-6">
                        {blockers.map((b) => (
                          <li key={b}>{BLOCKER[b]}</li>
                        ))}
                      </ul>
                    </div>
                  );
                }
                return buildDraftBody(p.id, source, defaultDepotName(p.city)) ? (
                  <Act action={createDraftAction} hidden={{ id: p.id }}>
                    <Field label="Nama depot yang diusulkan" name="proposedName" required maxLength={80} defaultValue={p.proposedDepotName ?? defaultDepotName(p.city)} hint="3 sampai 80 karakter. Tidak ada yang dikirim ke calon mitra; HQ yang memutuskan." />
                    <div>
                      <Submit>Buat draft depot di hydromart</Submit>
                    </div>
                  </Act>
                ) : null;
              })()}
            </>
          )}
        </>
      ) : null}

      <h2 className={H2}>Hapus atas permintaan</h2>
      {p.stage === 'WON' || p.stage === 'ONBOARDING' ? (
        <p className="mt-2 text-text-2">Calon mitra yang sudah menandatangani perjanjian tidak bisa dihapus.</p>
      ) : (
        <Act action={purgeAction} hidden={{ id: p.id }}>
          <p className="text-text-2">Menghapus calon mitra ini beserta nomor, catatan, riwayat, dan prospektusnya, saat itu juga. Tidak bisa dibatalkan.</p>
          <label className="flex min-h-12 items-center gap-3">
            <input type="checkbox" name="confirm" required className="size-5" />
            <span>Saya yakin, hapus sekarang</span>
          </label>
          <div>
            <Submit tone="secondary">Hapus calon mitra</Submit>
          </div>
        </Act>
      )}
    </>,
  );
}
