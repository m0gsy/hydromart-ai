// Port of hydromart auth-service PhoneNumber
// (services/auth-service/src/domain/value-objects/phone-number.ts @ hydromart-digital 940818f0e).
// Indonesian mobile numbers only; landlines and foreign numbers are rejected.
const E164 = /^\+628\d{7,11}$/;

/** @param {unknown} raw @returns {string | null} the E.164 number, or null when it is not a mobile. */
export function normalizePhone(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\s\-().]/g, '');
  let out = cleaned;
  if (cleaned.startsWith('+62')) out = cleaned;
  else if (cleaned.startsWith('62')) out = `+${cleaned}`;
  else if (cleaned.startsWith('0')) out = `+62${cleaned.slice(1)}`;
  else if (cleaned.startsWith('8')) out = `+62${cleaned}`;
  return E164.test(out) ? out : null;
}

/**
 * The first valid mobile number of a list. `rejected` is true when the list had content but
 * nothing valid (landline or garbage), so the run report can count it honestly (spec Q6).
 * @param {unknown[]} list
 */
export function firstPhone(list) {
  let any = false;
  for (const raw of list) {
    if (typeof raw === 'string' && raw.trim() === '') continue;
    any = true;
    const p = normalizePhone(raw);
    if (p) return { phone: p, rejected: false };
  }
  return { phone: '', rejected: any };
}
