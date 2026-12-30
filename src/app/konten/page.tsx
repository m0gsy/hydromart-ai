import type { Metadata } from 'next';

import { Note } from '@/components/data-state';
import { Link } from '@/components/ui';
import { keyReady } from '@/lib/agents/registry';
import { mayWriteClaim } from '@/lib/claims/rules';
import { AUTHOR_TEXT, CHANNEL_TEXT, CONTENT_DONE, CONTENT_ERROR, STATUS_TEXT, TOPIC_TEXT } from '@/lib/content/labels';
import { prisma } from '@/lib/db';
import { GBP_DONE, GBP_ERROR } from '@/lib/gbp/labels';
import { leadFormEntityId } from '@/lib/leads/config';
import { addDays, dayLabel, wibDate } from '@/lib/read/format';
import { videoEnabled } from '@/lib/video/config';

import { one, Pick } from '../calon-mitra/ui';
import { Notice, StatusChip } from '../klaim/ui';
import { gate, openTeam, TimFrame } from '../tim-ai/ui';
import { GbpBlock } from './gbp-block';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Kalender konten' };

/** AI-30: the next four weeks of posts, by WIB day. Nothing here publishes: a post is made by hand on its channel. */
export default async function KontenPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openTeam('/konten');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Konten">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  const status = Object.hasOwn(STATUS_TEXT, one(q.status) ?? '') ? one(q.status) : undefined;
  const channel = Object.hasOwn(CHANNEL_TEXT, one(q.kanal) ?? '') ? one(q.kanal) : undefined;
  const today = wibDate(Date.now());
  const [items, hasKey] = await Promise.all([
    prisma.contentItem.findMany({
      where: { scheduledOn: { gte: today, lt: addDays(today, 28) }, ...(status ? { status: status as never } : {}), ...(channel ? { channel: channel as never } : {}) },
      orderBy: [{ scheduledOn: 'asc' }, { createdAt: 'asc' }],
      take: 200,
    }),
    keyReady('konten'),
  ]);
  const days = [...new Set(items.map((i) => i.scheduledOn))];
  const gbp = await GbpBlock({ access });
  return (
    <TimFrame section="Konten">
      <h1 className="type-display mt-4">Kalender konten</h1>
      <p className="mt-2 text-text-2">
        Empat minggu ke depan. Agen Konten hanya menulis draf dari klaim yang disetujui; draf yang lulus semua pemeriksaan disetujui otomatis, selebihnya seseorang membaca dan mengajukannya lalu orang lain menyetujuinya. Tim menayangkannya sendiri di kanal. Tayang sesudah disetujui.
      </p>
      {hasKey ? null : (
        <div className="mt-4">
          <Note title="Naskah dari agen memakai templat">Naskah dari agen memakai templat sampai HQ memasukkan kunci LLM. Semua aturan klaim tetap berlaku.</Note>
        </div>
      )}
      {hasKey && !leadFormEntityId() ? (
        <div className="mt-4">
          <Note title="Agen memakai templat">Agen memakai templat: badan hukum untuk jejak jawaban AI belum diatur.</Note>
        </div>
      ) : null}
      <Notice e={one(q.e)} ok={one(q.ok)} errors={{ ...CONTENT_ERROR, ...GBP_ERROR }} done={{ ...CONTENT_DONE, ...GBP_DONE }} />
      <form method="get" className="mt-4 flex flex-wrap items-end gap-4">
        <Pick label="Status" name="status" options={STATUS_TEXT} defaultValue={status} empty="Semua" />
        <Pick label="Kanal" name="kanal" options={CHANNEL_TEXT} defaultValue={channel} empty="Semua" />
        <button type="submit" className="inline-flex min-h-12 items-center rounded-hm border border-ink px-5 font-semibold">
          Terapkan
        </button>
      </form>
      <div className="mt-4 flex flex-wrap gap-6">
        {mayWriteClaim(access) ? (
          <Link variant="action" arrow href="/konten/baru">
            Tambah naskah
          </Link>
        ) : null}
        {videoEnabled() ? (
          <Link variant="action" arrow href="/video">
            Pustaka video
          </Link>
        ) : null}
        <Link variant="action" arrow href="/klaim">
          Registri klaim
        </Link>
      </div>
      {days.length === 0 ? (
        <div className="mt-4">
          <Note title="Belum ada naskah di empat minggu ini">Tanpa klaim yang disetujui, agen Konten melewati setiap slot dan menghitungnya di log kerjanya.</Note>
        </div>
      ) : (
        days.map((day) => (
          <section key={day} className="mt-6 border-t border-ink pt-4" aria-label={dayLabel(day)}>
            <h2 className="type-h2">{dayLabel(day)}</h2>
            <ul className="mt-2 divide-y divide-rule border-y border-rule">
              {items
                .filter((i) => i.scheduledOn === day)
                .map((i) => (
                  <li key={i.id} className="flex flex-col gap-1 p-3">
                    <Link variant="action" href={`/konten/${i.id}`}>
                      {i.title}
                    </Link>
                    <p className="type-caption text-text-2">
                      {CHANNEL_TEXT[i.channel]} · {TOPIC_TEXT[i.topic]} · {AUTHOR_TEXT[i.author]}
                    </p>
                    <div>
                      <StatusChip status={i.status} text={STATUS_TEXT[i.status] ?? i.status} />
                    </div>
                  </li>
                ))}
            </ul>
          </section>
        ))
      )}
      {gbp}
    </TimFrame>
  );
}
