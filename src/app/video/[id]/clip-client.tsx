'use client';

// AI-18b: the two parts of a frame's "Klip" row that run in the browser: the player of the clip on the frame (with its length,
// read from the file for display only) and the uploader. The uploader sends the file in 8 MiB chunks and resumes by itself
// after a dropped connection from what the server says it kept; picking the same file again (after it stopped, or after a
// reload) resumes the person's unfinished upload. When the last chunk is in, the clip goes on this frame.
import { unstable_rethrow } from 'next/navigation';
import { useRef, useState } from 'react';

import { ATTEST_TEXT, CHUNK_BYTES, cleanName, CLIP_TYPES, MAX_CLIP_BYTES, MAX_CLIP_SEC, startsLikeVideo } from '@/lib/video/clip-rules';

const mb = (n: number) => (n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0).replace('.', ',');
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function ClipPlayer({ src, name }: { src: string; name: string }) {
  const [sec, setSec] = useState<number | null>(null);
  return (
    <figure className="flex flex-col gap-1">
      <video controls playsInline preload="metadata" src={src} onLoadedMetadata={(e) => setSec(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : null)} className="max-h-80 w-full rounded-hm bg-ink" />
      <figcaption className="type-caption text-text-2">
        {name}
        {sec !== null ? ` · ${clock(sec)}` : ''}
        {sec !== null && sec > MAX_CLIP_SEC ? ` · lebih dari ${MAX_CLIP_SEC} detik, akan ditolak saat video dibuat` : ''}
      </figcaption>
    </figure>
  );
}

/** The length of a picked file in seconds, or null when this browser cannot read it (the server decides later anyway). */
function readSeconds(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    const done = (s: number | null) => {
      URL.revokeObjectURL(url);
      resolve(s);
    };
    const t = setTimeout(() => done(null), 5000);
    v.preload = 'metadata';
    v.onloadedmetadata = () => {
      clearTimeout(t);
      done(Number.isFinite(v.duration) ? v.duration : null);
    };
    v.onerror = () => {
      clearTimeout(t);
      done(null);
    };
    v.src = url;
  });
}

/** An unfinished upload of the person viewing; `modified` is the file's own time when it started (File.lastModified). */
export type Unfinished = { id: string; name: string; declared: number; modified: number | null };

export function ClipUploader({ contentId, n, unfinished, attach }: { contentId: string; n: number; unfinished: Unfinished[]; attach: (form: FormData) => Promise<void> }) {
  const [attested, setAttested] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [sent, setSent] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Uploads started on this page since it loaded (newest first): `unfinished` only knows those of earlier visits. One that
  // finished goes on the frame again when its file is picked again, without being sent twice.
  const started = useRef<Unfinished[]>([]);
  const busy = sent !== null && error === null;
  const base = `/api/video/${contentId}/clips`;

  /** Where the server says the upload stands, or null when it cannot be asked now (or the upload is gone). */
  const standing = async (id: string): Promise<number | null> => {
    try {
      const r = await fetch(`${base}/${id}/status`, { cache: 'no-store' });
      const b = (await r.json()) as { bytes?: unknown };
      return r.ok && typeof b.bytes === 'number' ? b.bytes : null;
    } catch {
      return null;
    }
  };

  async function upload() {
    if (!file) return setError('Pilih berkas klip dulu.');
    if (!attested) return setError('Centang dulu pernyataan di atas tombol unggah.');
    const type = file.type || (/\.mov$/i.test(file.name) ? 'video/quicktime' : /\.mp4$/i.test(file.name) ? 'video/mp4' : '');
    if (!CLIP_TYPES[type]) return setError('Klip harus berkas video MP4 atau MOV dari ponsel.');
    if (file.size < 1 || file.size > MAX_CLIP_BYTES) return setError('Klip paling besar 200 MB.');
    setError(null);
    setSent(0);
    const stop = (why: string) => {
      setSent(null);
      setError(why);
    };
    if (!startsLikeVideo(new Uint8Array(await file.slice(0, 8).arrayBuffer()))) return stop('Berkas ini bukan video MP4 atau MOV. Pilih rekaman dari kamera ponsel.');
    const sec = await readSeconds(file);
    if (sec !== null && sec > MAX_CLIP_SEC) return stop(`Klip ini ${clock(sec)}: paling lama ${MAX_CLIP_SEC} detik. Potong dulu di ponsel.`);
    // The same file (name, size and its own time) of an upload of this person that did not finish carries on from where the server stands.
    const again = [...started.current, ...unfinished].find((u) => u.name === cleanName(file.name) && u.declared === file.size && u.modified === file.lastModified);
    let id: string | null = again?.id ?? null;
    let at = id ? ((await standing(id)) ?? 0) : 0;
    let restarted = false;
    let tries = 0;
    while (id === null || at < file.size) {
      if (id === null) {
        try {
          const r = await fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: file.name, size: file.size, type, attest: true, modified: file.lastModified }) });
          const b = (await r.json().catch(() => ({}))) as { id?: string; message?: string };
          if (!r.ok || !b.id) return stop(b.message ?? 'Unggahan tidak bisa dimulai. Coba lagi.');
          id = b.id;
          at = 0;
          started.current = [{ id: b.id, name: cleanName(file.name) ?? '', declared: file.size, modified: file.lastModified }, ...started.current];
        } catch {
          return stop('Koneksi terputus. Coba lagi.');
        }
      }
      const clip: string = id;
      setSent(at);
      try {
        const r = await fetch(`${base}/${clip}?offset=${at}`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: file.slice(at, Math.min(at + CHUNK_BYTES, file.size)) });
        const b = (await r.json().catch(() => ({}))) as { bytes?: unknown; code?: string; message?: string };
        if (r.ok && typeof b.bytes === 'number') {
          at = b.bytes;
          tries = 0;
          continue;
        }
        // OFFSET: resume where the server stands. DONE: the clip is READY, and a READY clip holds its whole declared size.
        if (r.status === 409 && typeof b.bytes === 'number') {
          at = b.bytes;
          continue;
        }
        if (r.status === 404 && !restarted) {
          // The upload is gone (cleaned up after a day, or its file was lost): start it again once, from the first byte.
          restarted = true;
          id = null;
          continue;
        }
        // The progress stays only while the upload can still be resumed (a new session, a better connection).
        if (r.status === 401) return setError('Sesi Anda berakhir. Muat ulang halaman, lalu pilih berkas yang sama: unggahan dilanjutkan dari bagian yang sudah tersimpan.');
        // DISK: trying again in a few seconds would not free the disk; the chunk can be sent again once there is room.
        if (r.status === 507) return setError(`${b.message ?? 'Penyimpanan server hampir penuh. Kabari admin.'} Bagian yang sudah terkirim tetap tersimpan: pilih berkas yang sama nanti untuk melanjutkan.`);
        if (r.status < 500) return stop(b.message ?? 'Unggahan ditolak.');
      } catch {
        // the connection dropped: wait, then ask where the server stands
      }
      tries += 1;
      if (tries > 12) return setError('Koneksi terputus terlalu lama. Pilih berkas yang sama untuk melanjutkan unggahan.');
      await sleep(Math.min(30_000, 1000 * 2 ** Math.min(tries, 5)));
      const s = await standing(clip);
      if (s !== null) at = s;
    }
    setSent(file.size);
    const form = new FormData();
    form.set('id', contentId);
    form.set('frame', String(n));
    form.set('klip', id);
    try {
      await attach(form);
    } catch (e) {
      // The action's redirect to the page with its result: Next follows it. This form stays on that page, so its button is
      // given back first, or the clip could not be changed again without a reload.
      setSent(null);
      unstable_rethrow(e);
      return stop('Klip sudah terunggah, tetapi belum terpasang di frame. Pilih klipnya di daftar klip frame ini, lalu Simpan pilihan.');
    }
    setSent(null);
  }

  return (
    <div className="flex flex-col gap-2">
      {unfinished.length > 0 ? (
        <p className="type-caption text-text-2">
          Unggahan yang belum selesai: {unfinished.map((u) => u.name).join(', ')}. Pilih berkas yang sama untuk melanjutkannya.
        </p>
      ) : null}
      <label className="flex flex-col gap-1">
        <span className="type-label text-ink">Berkas klip (MP4 atau MOV, paling besar 200 MB, paling lama 60 detik)</span>
        <input type="file" accept="video/mp4,video/quicktime,.mp4,.mov" disabled={busy} onChange={(e) => setFile(e.currentTarget.files?.[0] ?? null)} className="min-h-12 w-full rounded-hm border border-ink bg-surface px-3 py-2 text-ink" />
      </label>
      <label className="flex min-h-12 items-start gap-3 py-2">
        <input type="checkbox" checked={attested} disabled={busy} onChange={(e) => setAttested(e.currentTarget.checked)} className="mt-1 size-5 shrink-0" />
        <span>{ATTEST_TEXT}</span>
      </label>
      <div>
        <button type="button" onClick={upload} disabled={busy} className="inline-flex min-h-12 cursor-pointer items-center justify-center rounded-hm bg-data px-5 font-semibold text-surface hover:bg-data-strong disabled:cursor-default disabled:opacity-60">
          {busy ? 'Mengunggah...' : 'Unggah klip ke frame ini'}
        </button>
      </div>
      {sent !== null && file ? (
        <div className="flex flex-col gap-1">
          <progress value={sent} max={file.size} aria-label={`Unggahan klip frame ${n}`} className="h-3 w-full" />
          <p role="status" className="type-caption text-text-2">
            {sent >= file.size ? 'Selesai diunggah. Memasang klip di frame...' : `${mb(sent)} dari ${mb(file.size)} MB terkirim`}
          </p>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-hm border border-attention-fill bg-attention-bg p-3 text-attention-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
