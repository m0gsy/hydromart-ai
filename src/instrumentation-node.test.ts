import { afterEach, expect, it, vi } from 'vitest';

const { startSweeps } = vi.hoisted(() => ({ startSweeps: vi.fn() }));
vi.mock('@/lib/sweeps', () => ({ startSweeps }));
vi.mock('@/lib/db', () => ({ prisma: {} }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it('starts the sweeps in the staff app (and its preview), never in the public site (SITE_MODE=live) or a build', async () => {
  const cases = [
    ['', '', 1],
    ['preview', '', 1],
    ['live', '', 0],
    ['', 'phase-production-build', 0],
  ] as const;
  for (const [mode, phase, starts] of cases) {
    vi.stubEnv('SITE_MODE', mode);
    vi.stubEnv('NEXT_PHASE', phase);
    vi.resetModules();
    startSweeps.mockClear();
    await import('./instrumentation-node');
    expect(startSweeps, `SITE_MODE=${mode} NEXT_PHASE=${phase}`).toHaveBeenCalledTimes(starts);
  }
});
