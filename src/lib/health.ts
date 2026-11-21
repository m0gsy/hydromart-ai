export type Health = {
  status: 'ok' | 'degraded';
  database: 'ok' | 'unreachable';
  checkedAt: string;
};

/**
 * One answer for both the page a person reads and the probe a deploy waits on. The ping is
 * passed in, so the test needs no database. A ping that hangs counts as a failure after
 * `timeoutMs`: a probe that never answers holds the deploy gate open.
 */
export async function checkHealth(
  ping: () => Promise<unknown>,
  { timeoutMs = 2000, now = () => new Date() } = {},
): Promise<Health> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
  });
  try {
    await Promise.race([ping(), timeout]);
    return { status: 'ok', database: 'ok', checkedAt: now().toISOString() };
  } catch (error) {
    // The reason goes to the server log; a public probe says only that it failed.
    console.error('health: database ping failed', error);
    return { status: 'degraded', database: 'unreachable', checkedAt: now().toISOString() };
  } finally {
    clearTimeout(timer);
  }
}
