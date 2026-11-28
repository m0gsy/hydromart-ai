/** Meta lets us write free text for 24 hours after the customer's last message. */
export const WINDOW_MS = 24 * 3_600_000;

/** The window after a customer message at `messageAt`: it only ever moves forward. */
export function windowUntil(current: Date | null, messageAt: Date): Date {
  const next = messageAt.getTime() + WINDOW_MS;
  return new Date(current ? Math.max(current.getTime(), next) : next);
}

/** Open strictly before `until`: at exactly 24 h it is closed. */
export const windowOpen = (until: Date, now: Date): boolean => now.getTime() < until.getTime();

/** "5 j 12 m" left, or null when closed; under a minute reads "0 m". */
export function windowLeft(until: Date, now: Date): string | null {
  if (!windowOpen(until, now)) return null;
  const minutes = Math.floor((until.getTime() - now.getTime()) / 60_000);
  return `${Math.floor(minutes / 60)} j ${minutes % 60} m`;
}
