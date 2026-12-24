import type { Metadata } from 'next';

import { DenseTable } from '@/components/cards';
import { Chip, Note } from '@/components/data-state';
import { Link } from '@/components/ui';
import { prisma } from '@/lib/db';
import { dayMonth, rupiah, wibClock, wibDate } from '@/lib/read/format';
import { waConfig } from '@/lib/wa/config';
import { loadSettings, TEMPLATE_STATUSES } from '@/lib/wa/cs';
import { WA2_TEMPLATES } from '@/lib/wa/templates';

import { Act, Field, one, Pick, Submit } from '../../calon-mitra/ui';
import { capAction, eraseAction, pauseAction, templateStatusAction } from '../actions';
import { CapBanner, CsFrame, CsNav, csGate, openCs, Result } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Setelan CS' };

const at = (d: Date) => `${dayMonth(wibDate(d))}, ${wibClock(d)}`;
const CATEGORY: Record<string, string> = { SERVICE: 'Layanan (balasan dalam 24 jam)', UTILITY: 'Utilitas (template lanjutan)' };
const STATUS_TEXT = Object.fromEntries(TEMPLATE_STATUSES.map((s) => [s, s])) as Record<string, string>;

/** AI-11: the state of number 2, its caps and tarif, the template's approval, the pause button and the 20 latest audited changes. No message text. */
export default async function CsSettingsPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openCs('/cs/setelan');
  const stop = csGate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <CsFrame>
        <div className="mt-4">{stop}</div>
      </CsFrame>
    );
  }
  const cfg = waConfig();
  const who = { id: access.accountId, name: access.name, reply: access.reply, manage: access.manage };
  const settings = cfg.ready ? await loadSettings({ db: prisma, cfg }, who) : null;
  const paused = settings?.caps.some((c) => c.paused) ?? false;
  const confirming = one(q.jeda) === '1';
  const status = !cfg.ready ? { kind: 'attention' as const, text: 'Konfigurasi belum lengkap' } : paused ? { kind: 'hold' as const, text: 'Dijeda' } : { kind: 'complete' as const, text: 'Aktif' };
  const level = settings?.caps.some((c) => c.used >= c.monthlyMessages && c.monthlyMessages > 0) ? 'STOP' : settings?.caps.some((c) => c.monthlyMessages > 0 && c.used >= Math.ceil(c.monthlyMessages * 0.8)) ? 'WARN' : null;

  return (
    <CsFrame>
      <h1 className="type-display mt-4">Setelan CS</h1>
      <CsNav current="setelan" manage={access.manage} />
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span>Status WhatsApp nomor 2:</span>
        <Chip kind={status.kind}>{status.text}</Chip>
      </div>
      <Result e={one(q.e)} ok={one(q.ok)} />
      <CapBanner level={level} />
      {!cfg.ready && cfg.missing.length > 0 && access.manage ? (
        <div className="mt-4">
          <Note title="Kunci yang belum diisi">
            <ul className="list-disc pl-5">
              {cfg.missing.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
            Nilainya diisi di server lewat langkah env-set, bukan di repo.
          </Note>
        </div>
      ) : null}

      {access.manage && settings ? (
        <>
          <section className="mt-8 border-t border-ink pt-4" aria-label="Batas dan biaya">
            <h2 className="type-h2">Terkirim bulan ini, batas dan biaya</h2>
            <p className="mt-1 text-text-2">Batas pesan dan tarif diisi dari daftar resmi Meta. Tarif kosong berarti biaya belum bisa diperkirakan.</p>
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
                    used: (
                      <>
                        {c.used}
                        {c.monthlyMessages > 0 ? <progress className="ml-2 inline-block w-24 align-middle" max={c.monthlyMessages} value={Math.min(c.used, c.monthlyMessages)} aria-label={`${c.used} dari ${c.monthlyMessages}`} /> : null}
                      </>
                    ),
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
          </section>

          <section className="mt-8 border-t border-ink pt-4" aria-label="Template">
            <h2 className="type-h2">Template di luar jendela 24 jam</h2>
            <blockquote className="mt-2 max-w-2xl rounded-hm border border-rule p-3">{WA2_TEMPLATES.cs_lanjutan.text}</blockquote>
            <p className="type-caption mt-1 text-label">Kirim teks persis ini ke Meta sebagai kategori Utilitas. Statusnya Anda tandai di sini sampai Meta mengabari sendiri.</p>
            <p className="mt-2">
              Status sekarang: <strong>{STATUS_TEXT[settings.templates.find((t) => t.name === 'cs_lanjutan')?.status ?? 'DRAFT'] ?? 'DRAFT'}</strong>
            </p>
            <Act action={templateStatusAction} hidden={{ nama: 'cs_lanjutan' }} className="mt-2 flex flex-wrap items-end gap-2">
              <Pick label="Tandai sebagai" name="status" options={STATUS_TEXT} defaultValue="SUBMITTED" />
              <Submit tone="secondary">Simpan</Submit>
            </Act>
          </section>

          <section className="mt-8 border-t border-ink pt-4" aria-label="Hapus data nomor">
            <h2 className="type-h2">Hapus data satu nomor</h2>
            <p className="mt-1 max-w-2xl text-text-2">
              Untuk permintaan hapus data dari pemilik nomor (lewat privacy@hydromart-digital.com). Kontak, semua percakapan, pesan dan draf AI nomor itu di AI web terhapus dan tidak bisa dikembalikan. Catatan STOP dan bukti izin tetap disimpan. Data di aplikasi Hydromart (pesanan, notifikasi WhatsApp, izin DAFTAR) dihapus terpisah lewat permintaan penghapusan data di HD.
            </p>
            <Act action={eraseAction} className="mt-2 flex flex-wrap items-end gap-2">
              <Field label="Nomor WhatsApp" name="nomor" type="tel" required maxLength={20} />
              <label className="flex items-center gap-2">
                <input type="checkbox" name="yakin" value="ya" required />
                <span>Ya, hapus data nomor ini</span>
              </label>
              <Submit>Hapus data</Submit>
            </Act>
          </section>
        </>
      ) : null}

      <section className="mt-8 border-t border-ink pt-4" aria-label="Jeda pengiriman">
        <h2 className="type-h2">Jeda semua pengiriman</h2>
        <p className="mt-1 text-text-2">Untuk kejadian darurat. Pesan masuk tetap tersimpan dan CS tetap bisa membaca, tetapi bot dan CS tidak bisa mengirim, jadi pelanggan tidak dibalas.</p>
        {paused ? (
          access.manage ? (
            <Act action={pauseAction} hidden={{ aksi: 'lanjut', yakin: 'ya' }}>
              <Submit>Lanjutkan pengiriman</Submit>
            </Act>
          ) : (
            <p className="mt-2">Pengiriman sedang dijeda; hanya pengelola yang bisa melanjutkan.</p>
          )
        ) : confirming ? (
          <Act action={pauseAction} hidden={{ aksi: 'jeda' }}>
            <p role="alert" className="font-semibold">Jeda semua pengiriman WhatsApp CS? Pesan masuk tetap tersimpan.</p>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="yakin" value="ya" required />
              <span>Ya, jeda semua pengiriman sekarang</span>
            </label>
            <div className="flex gap-4">
              <Submit>Jeda semua pengiriman</Submit>
              <Link variant="action" href="/cs/setelan">
                Batal
              </Link>
            </div>
          </Act>
        ) : (
          <div className="mt-3">
            <Link variant="action" arrow href="/cs/setelan?jeda=1">
              Jeda semua pengiriman
            </Link>
          </div>
        )}
      </section>

      {access.manage && settings ? (
        <>
          <section className="mt-8 border-t border-ink pt-4" aria-label="Pesan gagal">
            <h2 className="type-h2">50 pesan gagal atau dibatalkan terakhir</h2>
            {settings.problems.length === 0 ? (
              <p className="mt-2 text-text-2">Tidak ada.</p>
            ) : (
              <ul className="mt-2 list-disc pl-5">
                {settings.problems.map((p) => (
                  <li key={p.id}>
                    {at(p.at)} · {p.category ?? '-'} · {p.status} · {p.errorCode ?? 'tanpa kode'}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="mt-8 border-t border-ink pt-4" aria-label="Riwayat">
            <h2 className="type-h2">Riwayat</h2>
            <p className="mt-1 text-text-2">20 tindakan terakhir. Hanya id dan jenis tindakan, tanpa isi pesan.</p>
            <ul className="mt-2 list-disc pl-5">
              {settings.history.map((h) => (
                <li key={h.id}>
                  {at(h.at)} · akun {h.actor.slice(0, 8)} · {h.action}
                  {h.conversationId ? ` · percakapan ${h.conversationId.slice(0, 8)}` : ''}
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </CsFrame>
  );
}
