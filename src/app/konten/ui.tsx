// AI-30: the fields of a post, empty for a new one and filled for a draft being edited.
import { CHANNEL_TEXT, FORMAT_TEXT, TOPIC_TEXT } from '@/lib/content/labels';
import type { ContentInput } from '@/lib/content/service';
import { gbpConfig } from '@/lib/gbp/config';
import { ASPECT_TEXT, renderEnabled, videoEnabled } from '@/lib/video/config';

import { Area, Field, Pick } from '../calon-mitra/ui';

export type PickableClaim = { id: string; text: string; validFrom: string; validTo: string | null };

const without = (o: Record<string, string>, ...keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));

export function ContentFields({ v, claims, cited = [] }: { v?: Partial<ContentInput>; claims: PickableClaim[]; cited?: string[] }) {
  const video = videoEnabled();
  const render = renderEnabled();
  return (
    <>
      <Field label="Hari tayang" name="tanggal" type="date" required defaultValue={v?.scheduledOn} />
      <Pick label="Kanal" name="kanal" options={without(CHANNEL_TEXT, ...(video ? [] : ['YOUTUBE']), ...(gbpConfig().enabled ? [] : ['GOOGLE_BUSINESS']))}defaultValue={v?.channel} />
      <Pick label="Format" name="format" options={video ? FORMAT_TEXT : without(FORMAT_TEXT, 'VIDEO')} defaultValue={v?.format} />
      <Pick label="Topik" name="topik" options={TOPIC_TEXT} defaultValue={v?.topic} />
      <Field label="Judul (paling banyak 100 karakter)" name="judul" required maxLength={100} defaultValue={v?.title} />
      <Area label="Isi naskah (paling banyak 2000 karakter)" name="isi" required maxLength={2000} defaultValue={v?.body} />
      {render && v?.format === 'VIDEO' ? (
        <p className="type-caption text-label">Mengubah isi, durasi, rasio, daftar adegan, atau teks di layar menyusun ulang frame storyboard. Klip tetap terpasang di frame yang teks dan waktunya tidak berubah; di frame lain klip terlepas dan perlu dipasang lagi.</p>
      ) : null}
      <Area label="Brief visual (foto asli dari tim, tanpa orang atau depot buatan AI)" name="brief" maxLength={300} defaultValue={v?.visualBrief} />
      {video ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="type-label text-ink">Detail video (diisi bila format Video)</legend>
          <p className="type-caption text-label">
            {render ? 'Naskah di atas adalah narasinya. Klip depot dipasang per frame di halaman storyboard.' : 'Naskah di atas adalah narasinya. Video direkam dan diunggah sendiri oleh tim; tidak ada berkas video di sini.'}
          </p>
          <Field label="Durasi (detik, 5 sampai 600)" name="durasi" type="number" min={5} max={600} defaultValue={v?.video?.durationSec} />
          <Pick label="Rasio layar" name="rasio" options={ASPECT_TEXT} defaultValue={v?.video?.aspect} />
          <Area label="Daftar adegan (satu baris per adegan: Adegan N: gambar)" name="adegan" maxLength={1200} defaultValue={v?.video?.shotList} />
          <Area label="Teks di layar (paling banyak 300 karakter)" name="teks_layar" maxLength={300} defaultValue={v?.video?.onScreenText} />
        </fieldset>
      ) : null}
      <fieldset className="flex flex-col gap-2">
        <legend className="type-label text-ink">Klaim yang dikutip</legend>
        <p className="type-caption text-label">Hanya klaim yang disetujui dan masih berlaku. Setiap angka di naskah harus ada di salah satu klaim yang dikutip.</p>
        {claims.length === 0 ? <p>Belum ada klaim yang disetujui.</p> : null}
        {claims.map((c) => (
          <label key={c.id} className="flex min-h-12 items-start gap-2">
            <input type="checkbox" name="klaim" value={c.id} defaultChecked={cited.includes(c.id)} className="mt-1" />
            <span>
              {c.text} <span className="type-caption text-label">(berlaku {c.validFrom}{c.validTo ? ` sampai ${c.validTo}` : ''})</span>
            </span>
          </label>
        ))}
      </fieldset>
    </>
  );
}
