// AI-30: the fields of a post, empty for a new one and filled for a draft being edited.
import { CHANNEL_TEXT, FORMAT_TEXT, TOPIC_TEXT } from '@/lib/content/labels';
import type { ContentInput } from '@/lib/content/service';

import { Area, Field, Pick } from '../calon-mitra/ui';

export type PickableClaim = { id: string; text: string; validFrom: string; validTo: string | null };

export function ContentFields({ v, claims, cited = [] }: { v?: Partial<ContentInput>; claims: PickableClaim[]; cited?: string[] }) {
  return (
    <>
      <Field label="Hari tayang" name="tanggal" type="date" required defaultValue={v?.scheduledOn} />
      <Pick label="Kanal" name="kanal" options={CHANNEL_TEXT} defaultValue={v?.channel} />
      <Pick label="Format" name="format" options={FORMAT_TEXT} defaultValue={v?.format} />
      <Pick label="Topik" name="topik" options={TOPIC_TEXT} defaultValue={v?.topic} />
      <Field label="Judul (paling banyak 100 karakter)" name="judul" required maxLength={100} defaultValue={v?.title} />
      <Area label="Isi naskah (paling banyak 2000 karakter)" name="isi" required maxLength={2000} defaultValue={v?.body} />
      <Area label="Brief visual (foto asli dari tim, tanpa orang atau depot buatan AI)" name="brief" maxLength={300} defaultValue={v?.visualBrief} />
      <fieldset className="flex flex-col gap-2">
        <legend className="type-label text-ink">Klaim yang dikutip</legend>
        <p className="type-caption text-label">Hanya klaim yang disetujui dan masih berlaku. Setiap angka di naskah harus ada di salah satu klaim yang dikutip.</p>
        {claims.length === 0 ? <p>Belum ada klaim yang disetujui.</p> : null}
        {claims.map((c) => (
          <label key={c.id} className="flex min-h-11 items-start gap-2">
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
