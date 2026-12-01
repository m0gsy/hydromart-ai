'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button, FOCUS } from '@/components/ui';
import { CAPITAL, OWNERSHIP, START_PLAN } from '@/lib/crm/labels';
import { FORM_CONSENT_TEXT, FORM_CONSENT_VERSION } from '@/lib/leads/consent-text';

const INPUT = `min-h-12 w-full rounded-hm border border-ink bg-surface px-3 text-ink ${FOCUS}`;
const SRC = /^[a-z0-9][a-z0-9._-]{0,63}$/;

// The fixed words for each answer of the route: server text is never shown.
const MESSAGES: Record<string, string> = {
  CLOSED: 'Formulir belum dibuka.',
  TOO_FAST: 'Isi formulir dengan tenang, lalu kirim lagi.',
  EXPIRED: 'Formulir sudah kedaluwarsa. Muat ulang halaman ini.',
  TOKEN: 'Formulir perlu dimuat ulang. Muat ulang halaman ini.',
  LIMIT: 'Terlalu banyak kiriman dari jaringan ini. Coba lagi nanti.',
  BUSY: 'Formulir sedang ramai. Coba lagi besok.',
  RETRY: 'Formulir belum terkirim. Coba lagi sebentar.',
};

type Errors = Record<string, string>;

/** The kode of the link the person came from (`?src=` or `?utm_source=`), or null. */
function sourceCode(): string | null {
  const q = new URLSearchParams(window.location.search);
  const raw = (q.get('src') ?? q.get('utm_source') ?? '').trim().toLowerCase();
  return SRC.test(raw) ? raw : null;
}

function Field({ label, name, error, children }: { label: string; name: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={name} className="type-label text-ink">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${name}-error`} role="alert" className="type-caption text-attention-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** The UTM tags of the link (`utm_campaign`, `utm_content`) and the `?ref=` code, only when attribution is on (AI-17); each is checked again on the server. */
function trackingFields(form: FormData): Record<string, string> {
  const q = new URLSearchParams(window.location.search);
  const tag = (k: string) => (q.get(k) ?? '').trim().toLowerCase();
  const typed = typeof form.get('ref') === 'string' ? (form.get('ref') as string).trim() : '';
  return { utmCampaign: SRC.test(tag('utm_campaign')) ? tag('utm_campaign') : '', utmContent: SRC.test(tag('utm_content')) ? tag('utm_content') : '', ref: typed || (q.get('ref') ?? '').trim() };
}

export function LeadForm({ token, policyUrl, attribution = false }: { token: string; policyUrl: string | null; attribution?: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [status, setStatus] = useState('');

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const get = (k: string) => (typeof form.get(k) === 'string' ? (form.get(k) as string) : '');
    setPending(true);
    setErrors({});
    setStatus('');
    try {
      const res = await fetch('/api/public/leads', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          fullName: get('fullName'),
          phone: get('phone'),
          city: get('city'),
          province: get('province'),
          capitalRange: get('capitalRange'),
          locationOwnership: get('locationOwnership'),
          startPlan: get('startPlan'),
          src: sourceCode(),
          consent: form.get('consent') === 'on',
          consentVersion: FORM_CONSENT_VERSION,
          formToken: token,
          kantor_url: get('kantor_url'),
          ...(attribution ? trackingFields(form) : {}),
        }),
      });
      if (res.ok) {
        router.push('/daftar-mitra/terima-kasih');
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { code?: string; errors?: Errors };
      if (body.code === 'INVALID' && body.errors) {
        setErrors(body.errors);
        setStatus('Ada isian yang belum benar. Periksa tanda di bawah.');
      } else setStatus(MESSAGES[body.code ?? ''] ?? MESSAGES.RETRY!);
    } catch {
      setStatus(MESSAGES.RETRY!);
    }
    setPending(false);
  }

  const select = (name: string, table: Record<string, string>, first?: string) => (
    <select id={name} name={name} defaultValue={first ?? ''} className={INPUT}>
      {Object.entries(table).map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  );

  return (
    <form onSubmit={submit} noValidate className="mt-6 flex max-w-xl flex-col gap-5">
      <Field label="Nama lengkap" name="fullName" error={errors.fullName}>
        <input id="fullName" name="fullName" autoComplete="name" maxLength={120} required className={INPUT} aria-describedby={errors.fullName ? 'fullName-error' : undefined} />
      </Field>
      <Field label="Nomor HP / WhatsApp" name="phone" error={errors.phone}>
        <input id="phone" name="phone" type="tel" autoComplete="tel" inputMode="tel" maxLength={20} required className={INPUT} aria-describedby={errors.phone ? 'phone-error' : undefined} />
      </Field>
      <Field label="Kota" name="city" error={errors.city}>
        <input id="city" name="city" maxLength={80} required className={INPUT} aria-describedby={errors.city ? 'city-error' : undefined} />
      </Field>
      <Field label="Provinsi" name="province" error={errors.province}>
        <input id="province" name="province" maxLength={80} required className={INPUT} aria-describedby={errors.province ? 'province-error' : undefined} />
      </Field>
      <Field label="Perkiraan dana yang Anda siapkan" name="capitalRange" error={errors.capitalRange}>
        {select('capitalRange', CAPITAL, 'UNKNOWN')}
      </Field>
      <Field label="Lokasi usaha" name="locationOwnership" error={errors.locationOwnership}>
        {select('locationOwnership', OWNERSHIP, 'UNKNOWN')}
      </Field>
      <Field label="Rencana mulai" name="startPlan" error={errors.startPlan}>
        {select('startPlan', START_PLAN, 'UNDECIDED')}
      </Field>
      {attribution ? (
        <Field label="Kode referensi (jika punya)" name="ref">
          <input id="ref" name="ref" maxLength={12} autoComplete="off" className={INPUT} />
        </Field>
      ) : null}
      {/* Honeypot: out of sight, out of the tab order, ignored by screen readers. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>
          Kantor
          <input name="kantor_url" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <div className="flex flex-col gap-2">
        <label className="flex min-h-12 cursor-pointer items-start gap-3 py-2">
          <input type="checkbox" name="consent" className="mt-1 size-5 shrink-0" aria-describedby={errors.consent || errors.consentVersion ? 'consent-error' : undefined} />
          <span>
            {FORM_CONSENT_TEXT.split('Kebijakan Privasi Hydromart')[0]}
            {policyUrl ? (
              <a href={policyUrl} target="_blank" rel="noopener noreferrer" className="text-accent underline">
                Kebijakan Privasi Hydromart
              </a>
            ) : (
              'Kebijakan Privasi Hydromart'
            )}
            {FORM_CONSENT_TEXT.split('Kebijakan Privasi Hydromart')[1]}
          </span>
        </label>
        {errors.consent || errors.consentVersion ? (
          <p id="consent-error" role="alert" className="type-caption text-attention-text">
            {errors.consent ?? errors.consentVersion}
          </p>
        ) : null}
      </div>
      <div>
        <Button type="submit" isPending={pending} isDisabled={pending}>
          {pending ? 'Mengirim' : 'Kirim'}
        </Button>
      </div>
      <p role="status" className={status ? 'type-body text-attention-text' : 'sr-only'}>
        {status}
      </p>
    </form>
  );
}
