export type Health = {
  status: 'ok' | 'degraded';
  database: 'ok' | 'unreachable';
  /**
   * Whether this connection is held to row level security (AI-4). `bypassed`: the app's
   * database role is a superuser or BYPASSRLS, so isolation per legal entity does not hold.
   */
  rowSecurity: 'enforced' | 'bypassed' | 'unknown';
  checkedAt: string;
};

/** What a ping learns: the database answered, and whether this role gets around RLS. */
export type Ping = () => Promise<{ rowSecurityBypassed: boolean }>;

/**
 * One answer for both the page a person reads and the probe a deploy waits on. The ping is
 * passed in, so the test needs no database. A ping that hangs counts as a failure after
 * `timeoutMs`: a probe that never answers holds the deploy gate open.
 *
 * A role that gets around row level security is a failure too: every legal entity's rows
 * would be open to every caller, and nothing else would look wrong. Only ALLOW_RLS_BYPASS=1
 * outside production turns that into a report, for a laptop whose compose database user is a
 * superuser; a production build refuses whatever the environment says.
 */
export async function checkHealth(
  ping: Ping,
  {
    timeoutMs = 2000,
    now = () => new Date(),
    uptime = () => process.uptime(),
    requireRowSecurity = !(process.env.ALLOW_RLS_BYPASS === '1' && process.env.NODE_ENV !== 'production'),
  } = {},
): Promise<Health> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
  });
  try {
    const { rowSecurityBypassed } = await Promise.race([ping(), timeout]);
    const failing = rowSecurityBypassed && requireRowSecurity;
    if (failing) console.error('health: the database role bypasses row level security');
    return {
      status: failing ? 'degraded' : 'ok',
      database: 'ok',
      rowSecurity: rowSecurityBypassed ? 'bypassed' : 'enforced',
      checkedAt: now().toISOString(),
    };
  } catch (error) {
    // The reason goes to the server log; a public probe says only that it failed.
    // The first probe after a recreate meets a cold connection and times out; the compose start_period is 60 s, so that is not an error yet.
    if (uptime() < 60) console.warn(`health: database not answering yet during startup (${error instanceof Error ? error.message : String(error)})`);
    else console.error('health: database ping failed', error);
    return {
      status: 'degraded',
      database: 'unreachable',
      rowSecurity: 'unknown',
      checkedAt: now().toISOString(),
    };
  } finally {
    clearTimeout(timer);
  }
}
