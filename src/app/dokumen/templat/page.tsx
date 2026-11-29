import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { Chip } from '@/components/data-state';
import { Link } from '@/components/ui';
import { mayWriteClaim } from '@/lib/claims/rules';
import { prisma } from '@/lib/db';
import { docsConfig, quotesEnabled } from '@/lib/docs/config';
import { DOC_DONE, DOC_ERROR, KIND_TEXT, TEMPLATE_STATUS } from '@/lib/docs/labels';
import { DOC_KINDS } from '@/lib/docs/rules';

import { Act, one, Submit } from '../../calon-mitra/ui';
import { Notice } from '../../klaim/ui';
import { gate, openTeam, TimFrame } from '../../tim-ai/ui';
import { seedUpsellAction, startTemplateAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Templat dokumen' };

const OPEN = ['DRAFT', 'PENDING'];

/** AI-24a: the templates of quotes and proposals. Closed (404) until QUOTES_ENABLED is set. */
export default async function TemplatListPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  if (!quotesEnabled()) notFound();
  const q = (await searchParams) ?? {};
  const { access } = await openTeam('/dokumen/templat');
  const stop = gate(access);
  if (stop || access.kind !== 'ok') {
    return (
      <TimFrame section="Dokumen">
        <div className="mt-4">{stop}</div>
      </TimFrame>
    );
  }
  // AI-28: the offers to active partners show only while UPSELL_ENABLED is set.
  const kinds = docsConfig().upsell ? [...DOC_KINDS, 'UPSELL' as const] : [...DOC_KINDS];
  const templates = await prisma.quoteTemplate.findMany({ where: { kind: { in: kinds } }, orderBy: [{ kind: 'asc' }, { number: 'desc' }], select: { id: true, kind: true, number: true, status: true, title: true } });
  return (
    <TimFrame section="Dokumen">
      <h1 className="type-display mt-4">Templat penawaran dan proposal</h1>
      <p className="mt-2 max-w-3xl text-text-2">
        Templat adalah bank kalimat. Angka hanya lewat blok Klaim atau Angka resmi dari klaim yang disetujui. Satu orang menulis dan mengajukan, orang lain dengan hak aiTeamManage menyetujui. Hanya satu templat yang disetujui untuk tiap jenis.
      </p>
      <Notice e={one(q.e)} ok={one(q.ok)} errors={DOC_ERROR} done={DOC_DONE} />
      {kinds.map((kind) => {
        const rows = templates.filter((t) => t.kind === kind);
        return (
          <section key={kind} className="mt-6 border-t border-ink pt-4">
            <h2 className="type-h2">{KIND_TEXT[kind]}</h2>
            {rows.length === 0 ? <p className="mt-2 text-text-2">Belum ada templat.</p> : null}
            <ul className="mt-2 divide-y divide-rule border-y border-rule">
              {rows.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-2 p-3">
                  <Link variant="action" href={`/dokumen/templat/${t.id}`}>{`Templat ${t.number}: ${t.title}`}</Link>
                  <Chip kind={t.status === 'APPROVED' ? 'complete' : t.status === 'PENDING' ? 'attention' : 'empty'}>{TEMPLATE_STATUS[t.status] ?? t.status}</Chip>
                </li>
              ))}
            </ul>
            {kind === 'UPSELL' && rows.length === 0 && mayWriteClaim(access) ? (
              <Act action={seedUpsellAction}>
                <p className="text-text-2">Membuat dua draf judul saja: Tambah depot dan Paket tambahan. Isinya ditulis dari klaim yang disetujui, lalu satu disetujui orang lain. Hanya satu yang bisa disetujui sekaligus.</p>
                <div>
                  <Submit tone="secondary">Siapkan contoh</Submit>
                </div>
              </Act>
            ) : mayWriteClaim(access) && !rows.some((t) => OPEN.includes(t.status)) ? (
              <Act action={startTemplateAction} hidden={{ kind }}>
                <p className="text-text-2">Templat baru dimulai dari salinan templat terbaru jenis ini.</p>
                <div>
                  <Submit tone="secondary">Buat templat baru</Submit>
                </div>
              </Act>
            ) : null}
          </section>
        );
      })}
    </TimFrame>
  );
}
