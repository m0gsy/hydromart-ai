import type { Metadata } from 'next';

import { Note } from '@/components/data-state';
import { Link } from '@/components/ui';
import { mayWriteClaim } from '@/lib/claims/rules';
import { CHANNEL_TEXT, CONTENT_ERROR, TOPIC_TEXT } from '@/lib/content/labels';
import { prisma } from '@/lib/db';
import { wibDate } from '@/lib/read/format';
import { videoEnabled } from '@/lib/video/config';

import { Act, Field, one, Pick, Submit } from '../../calon-mitra/ui';
import { Notice } from '../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';
import { createContentAction, draftVideoAction } from '../actions';
import { ContentFields } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Tambah naskah' };

/** AI-30: a post written by a person, saved as a draft. */
export default async function KontenBaruPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openTeam('/konten/baru');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Konten">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const today = wibDate(Date.now());
  const claims = mayWriteClaim(access)
    ? await prisma.claim.findMany({ where: { status: 'APPROVED', OR: [{ validTo: null }, { validTo: { gte: today } }] }, orderBy: { createdAt: 'desc' }, take: 200 })
    : [];
  return (
    <TimFrame section="Konten">
      <h1 className="type-display mt-4">Tambah naskah</h1>
      {mayWriteClaim(access) ? (
        <>
          <Notice e={one(q.e)} errors={CONTENT_ERROR} done={{}} />
          <Act action={createContentAction}>
            <ContentFields claims={claims} v={q.format === 'VIDEO' && videoEnabled() ? { format: 'VIDEO' } : undefined} />
            <Submit>Simpan sebagai draf</Submit>
          </Act>
          {videoEnabled() ? (
            <>
              <h2 className="type-h2 mt-8 border-t border-ink pt-4">Buat naskah video dari klaim</h2>
              <p className="mt-2 text-text-2">Naskah dari templat tetap dan kalimat klaim apa adanya (pilih 1 sampai 3 klaim). Hasilnya draf: baca, ubah, lalu ajukan seperti naskah lain.</p>
              <Act action={draftVideoAction}>
                <Field label="Hari tayang" name="tanggal" type="date" required />
                <Pick label="Kanal" name="kanal" options={CHANNEL_TEXT} defaultValue="TIKTOK" />
                <Pick label="Topik" name="topik" options={TOPIC_TEXT} />
                <Field label="Durasi (detik, 5 sampai 600)" name="durasi" type="number" required min={5} max={600} defaultValue={30} />
                <fieldset className="flex flex-col gap-2">
                  <legend className="type-label text-ink">Klaim (paling banyak 3)</legend>
                  {claims.map((c) => (
                    <label key={c.id} className="flex min-h-12 items-start gap-2">
                      <input type="checkbox" name="klaim" value={c.id} className="mt-1" />
                      <span>{c.text}</span>
                    </label>
                  ))}
                </fieldset>
                <Submit tone="secondary">Buat naskah video</Submit>
              </Act>
            </>
          ) : null}
        </>
      ) : (
        <div className="mt-4">
          <Note title="Peran Anda hanya boleh melihat kalender konten.">Naskah ditulis oleh Marketing atau pemegang hak aiTeamManage.</Note>
        </div>
      )}
      <div className="mt-6">
        <Link variant="action" href="/konten">
          Kembali ke kalender
        </Link>
      </div>
    </TimFrame>
  );
}
