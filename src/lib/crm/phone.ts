/**
 * An Indonesian mobile number as E.164 (+628...), or null for anything else. Takes 08..., 628...
 * and +628..., with spaces, dashes or dots between the digits. The same shape the database
 * holds (prospect_phones_shape): "8" then 7 to 11 more digits after the country code.
 */
export function toE164(input: string): string | null {
  const compact = input.trim().split(/[ .-]/).join('');
  let national: string;
  if (compact.startsWith('+62')) national = compact.slice(3);
  else if (compact.startsWith('62')) national = compact.slice(2);
  else if (compact.startsWith('0')) national = compact.slice(1);
  else return null;
  return /^8[0-9]{7,11}$/.test(national) ? `+62${national}` : null;
}
