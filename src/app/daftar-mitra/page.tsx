import type { Metadata } from 'next';

import { attributionOn } from '@/lib/attribution/rules';
import { leadFormConfig } from '@/lib/leads/config';
import { issueToken } from '@/lib/leads/token';

import { LeadForm } from './lead-form';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Daftar calon mitra', robots: { index: false, follow: false } };

/** hydromart's privacy policy page, from HYDROMART_WEB_URL; null when that is not set. */
function policyUrl(): string | null {
  try {
    return `${new URL(process.env.HYDROMART_WEB_URL ?? '').origin}/kebijakan-privasi`;
  } catch {
    return null;
  }
}

/**
 * AI-14: the public form for a calon mitra. No session: a page that never calls requireSession is
 * public here. Closed until the owner sets LEAD_FORM_* (src/lib/leads/config.ts).
 */
export default function DaftarMitraPage() {
  const config = leadFormConfig();
  if (!config) {
    return (
      <main className="mx-auto max-w-2xl px-5 py-7">
        <h1 className="type-display">Formulir belum dibuka.</h1>
        <p className="mt-4 text-text-2">Pendaftaran calon mitra Hydromart belum dibuka. Silakan kembali lagi nanti.</p>
      </main>
    );
  }
  return (
    <main className="mx-auto max-w-2xl px-5 py-7">
      <p className="type-kicker text-label">Kemitraan Hydromart</p>
      <h1 className="type-display mt-2">Daftar calon mitra.</h1>
      <p className="mt-4 text-text-2">Isi data singkat di bawah ini. Sales Hydromart akan menghubungi Anda untuk penjelasan lebih lanjut.</p>
      <LeadForm token={issueToken(config.secret)} policyUrl={policyUrl()} {...(attributionOn() ? { attribution: true } : {})} />
    </main>
  );
}
