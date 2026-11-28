// SA-3: the "WhatsApp nomor 3" card on /calon-mitra/setelan (settings access only): status and the reason number 3
// refuses to start, caps per category, Meta's rate (blank until typed, never guessed), the monthly cost cap, the pause
// button and the approval state of the five templates. Server component; the writes are wa/actions.ts.
import { DenseTable } from '@/components/cards';
import { Chip, Note } from '@/components/data-state';
import { Link } from '@/components/ui';
import type { CrmAccess } from '@/lib/crm/access';
import { prisma } from '@/lib/db';
import { rupiah } from '@/lib/read/format';
import { waConfig } from '@/lib/wa/config';
import { loadSequenceCaps } from '@/lib/wa/sales/inbox';
import { sequencesOn } from '@/lib/wa/sales/sequences';
import { loadSettings, TEMPLATE_STATUSES } from '@/lib/wa/cs';
import { entityRefusal } from '@/lib/wa/sales/inbox-rules';
import { WA3_TEMPLATES } from '@/lib/wa/sales/templates';

import { Act, Field, one, Pick, Submit } from '../ui';
import { capAction, pauseAction, sequenceCapAction, sequencePauseAction, templateStatusAction } from './actions';
import { WaResult } from './ui';

const CATEGORY = { SERVICE: 'Layanan (balasan dalam 24 jam)', UTILITY: 'Utilitas', MARKETING: 'Pemasaran' } as const;
const STATUS_TEXT = Object.fromEntries(TEMPLATE_STATUSES.map((s) => [s, s])) as Record<string, string>;

/** A function the page awaits (not an async component), so the page tests can render it. */
export async function waCapsCard({ access, q }: { access: Extract<CrmAccess, { kind: 'full' }>; q: Record<string, string | string[] | undefined> }): Promise<React.ReactNode> {
  const cfg = waConfig(process.env, 'SALES');
  const mine = cfg.ready && access.legalEntities.some((e) => e.id === cfg.legalEntityId);
  const settings = cfg.ready && mine ? await loadSettings({ db: prisma, cfg }, { id: '', name: '', reply: false, manage: true }) : null;
  const sequenceCaps = settings ? await loadSequenceCaps({ db: prisma, cfg }, { manage: true }) : null;
  const paused = settings?.caps.some((c) => c.paused) ?? false;
  const status = !cfg.ready ? (cfg.enabled ? { kind: 'attention' as const, text: 'Konfigurasi belum lengkap' } : { kind: 'plain' as const, text: 'Belum dibuka' }) : !mine ? { kind: 'attention' as const, text: 'Badan hukum tidak terbuka untuk Anda' } : paused ? { kind: 'hold' as const, text: 'Dijeda' } : { kind: 'complete' as const, text: 'Aktif' };
  const reason = !cfg.ready && cfg.enabled ? entityRefusal(process.env) : null;
  const confirming = one(q.wajeda) === '1';
  const state = (name: string) => settings?.templates.find((t) => t.name === name)?.status ?? 'DRAFT';

  return (
    <section aria-label="WhatsApp nomor 3">
      <h2 className="type-h2 mt-8 border-t border-ink pt-4">WhatsApp nomor 3</h2>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span>Status:</span>
        <Chip kind={status.kind}>{status.text}</Chip>
      </div>
      <WaResult e={one(q.wae)} ok={one(q.waok)} />
      {reason ? <p className="mt-2 text-attention-text">{reason}</p> : null}
      {!cfg.ready && cfg.enabled && cfg.missing.length > 0 ? (
        <div className="mt-3">
          <Note title="Kunci yang belum diisi atau tidak sah">
            <ul className="list-disc pl-5">
              {cfg.missing.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
            Nilainya diisi di server lewat langkah env-set, bukan di repo.
          </Note>
        </div>
      ) : null}

      {settings ? (
        <>
          <p className="mt-3 text-text-2">Batas pesan dan tarif diisi dari daftar resmi Meta. Tarif kosong berarti biaya belum bisa diperkirakan; batas kosong berarti kategori itu tidak mengirim.</p>
          <div className="mt-3">
            <DenseTable
              columns={[
                { key: 'cat', label: 'Kategori' },
                { key: 'used', label: 'Terkirim bulan ini', numeric: true },
                { key: 'cap', label: 'Batas', numeric: true },
                { key: 'cost', label: 'Perkiraan biaya', numeric: true },
                { key: 'edit', label: 'Ubah' },
              ]}
              rows={settings.caps.map((c) => ({
                id: c.category,
                cells: {
                  cat: (
                    <>
                      {CATEGORY[c.category]}
                      {c.paused ? ' (dijeda)' : ''}
                    </>
                  ),
                  used: c.used,
                  cap: c.monthlyMessages > 0 ? String(c.monthlyMessages) : 'belum diisi',
                  cost: c.rateIdr === null ? 'Tarif belum diisi' : rupiah(c.used * c.rateIdr),
                  edit: (
                    <Act action={capAction} hidden={{ kategori: c.category }} className="flex flex-wrap items-end gap-2">
                      <Field label="Batas pesan" name="batas" required defaultValue={c.monthlyMessages} maxLength={7} />
                      <Field label="Tarif per pesan (Rp)" name="tarif" defaultValue={c.rateIdr ?? ''} maxLength={12} />
                      <Field label="Batas biaya (Rp)" name="biaya" defaultValue={c.monthlyCostIdr ?? ''} maxLength={12} />
                      <Submit tone="secondary">Simpan</Submit>
                    </Act>
                  ),
                },
              }))}
            />
          </div>

          <h3 className="type-h3 mt-6">Urutan otomatis</h3>
          <p className="mt-1 text-text-2">
            {sequencesOn(cfg) ? 'Urutan otomatis aktif.' : 'Urutan otomatis belum dibuka (SALES_SEQUENCES_ENABLED kosong).'} Batas kosong berarti urutan itu tidak mengirim. Paling banyak satu pesan otomatis per calon mitra per 24 jam, tiga per 7 hari, enam per 30 hari, Senin sampai Sabtu pukul 08.00 sampai 20.00 WIB.
          </p>
          <div className="mt-3">
            <DenseTable
              columns={[
                { key: 'seq', label: 'Urutan' },
                { key: 'used', label: 'Terkirim bulan ini', numeric: true },
                { key: 'cap', label: 'Batas', numeric: true },
                { key: 'edit', label: 'Ubah' },
              ]}
              rows={(sequenceCaps ?? []).map((c) => ({
                id: c.sequence,
                cells: {
                  seq: (
                    <>
                      {c.label}
                      {c.paused ? ' (dijeda)' : ''}
                    </>
                  ),
                  used: c.used,
                  cap: c.monthlyMessages > 0 ? String(c.monthlyMessages) : 'belum diisi',
                  edit: (
                    <div className="flex flex-wrap items-end gap-2">
                      <Act action={sequenceCapAction} hidden={{ urutan: c.sequence }} className="flex flex-wrap items-end gap-2">
                        <Field label="Batas pesan" name="batas" required defaultValue={c.monthlyMessages} maxLength={6} />
                        <Submit tone="secondary">Simpan</Submit>
                      </Act>
                      <Act action={sequencePauseAction} hidden={{ urutan: c.sequence, aksi: c.paused ? 'lanjut' : 'jeda' }} className="flex">
                        <Submit tone="secondary">{c.paused ? 'Lanjutkan' : 'Jeda'}</Submit>
                      </Act>
                    </div>
                  ),
                },
              }))}
            />
          </div>

          <h3 className="type-h3 mt-6">Template</h3>
          <p className="type-caption mt-1 text-label">Kirim teksnya persis ke Meta sebagai kategori yang tertulis. Statusnya Anda tandai di sini sampai Meta mengabari sendiri.</p>
          <ul className="mt-2 flex flex-col gap-4">
            {(Object.keys(WA3_TEMPLATES) as (keyof typeof WA3_TEMPLATES)[]).map((name) => (
              <li key={name} className="max-w-2xl">
                <p className="font-semibold">
                  {name} · {WA3_TEMPLATES[name].category === 'MARKETING' ? 'Pemasaran' : 'Utilitas'} · status {state(name)}
                </p>
                <blockquote className="mt-1 rounded-hm border border-rule p-3">{WA3_TEMPLATES[name].text}</blockquote>
                <Act action={templateStatusAction} hidden={{ nama: name }} className="mt-2 flex flex-wrap items-end gap-2">
                  <Pick label="Tandai sebagai" name="status" options={STATUS_TEXT} defaultValue={state(name)} />
                  <Submit tone="secondary">Simpan</Submit>
                </Act>
              </li>
            ))}
          </ul>

          <h3 className="type-h3 mt-6">Jeda semua pengiriman</h3>
          <p className="mt-1 text-text-2">Untuk kejadian darurat. Pesan masuk tetap tersimpan, tetapi bot dan Sales tidak bisa mengirim.</p>
          {paused ? (
            <Act action={pauseAction} hidden={{ aksi: 'lanjut' }}>
              <Submit>Lanjutkan pengiriman</Submit>
            </Act>
          ) : confirming ? (
            <Act action={pauseAction} hidden={{ aksi: 'jeda' }}>
              <p role="alert" className="font-semibold">Jeda semua pengiriman WhatsApp nomor 3? Pesan masuk tetap tersimpan.</p>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="yakin" value="ya" required />
                <span>Ya, jeda semua pengiriman sekarang</span>
              </label>
              <div className="flex gap-4">
                <Submit>Jeda semua pengiriman</Submit>
                <Link variant="action" href="/calon-mitra/setelan">
                  Batal
                </Link>
              </div>
            </Act>
          ) : (
            <div className="mt-3">
              <Link variant="action" arrow href="/calon-mitra/setelan?wajeda=1">
                Jeda semua pengiriman
              </Link>
            </div>
          )}
        </>
      ) : null}
    </section>
  );
}
