import { toE164 } from '@/lib/crm/phone';

/** A customer's number as Meta writes it (`wa_id`): digits `62...`, no plus; null for anything that is not an Indonesian mobile number. */
export function normalizeWaPhone(input: string): string | null {
  return toE164(input)?.slice(1) ?? null;
}
