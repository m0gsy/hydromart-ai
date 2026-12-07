import { afterEach, expect, vi } from 'vitest';

// The shell asks the router for the current path; a page test has none (see src/components/pathname.ts).
vi.mock('@/components/pathname', () => ({ usePathname: () => null }));

// AI-8: no test may reach an LLM vendor. A call to one of their hosts through the global fetch
// is refused here, and the test that made it fails afterwards even when the code under test
// swallowed the error (as the providers' callers do); tests hand the providers a stand-in fetch
// (src/lib/llm/test-vendors.ts) instead. The run against real vendors (vitest.eval.config.ts) is
// the one config that does not load this file.
// AI-18c: and no test reaches ElevenLabs (narration): src/lib/video/tts.ts takes a stand-in fetch the same way.
const VENDOR_HOSTS = ['api.anthropic.com', 'api.openai.com', 'generativelanguage.googleapis.com', 'api.elevenlabs.io'];
const realFetch = globalThis.fetch;
// Shared with vendor-block.test.ts, which makes attempts on purpose and clears them.
const attempts: string[] = [];
(globalThis as { vendorFetchAttempts?: string[] }).vendorFetchAttempts = attempts;

function hostOf(input: Parameters<typeof fetch>[0]): string {
  try {
    // A trailing dot (api.openai.com.) names the same host.
    return new URL(input instanceof Request ? input.url : String(input)).hostname.toLowerCase().replace(/\.+$/, '');
  } catch {
    return '';
  }
}

globalThis.fetch = ((input, init) => {
  const host = hostOf(input);
  if (VENDOR_HOSTS.some((vendor) => host === vendor || host.endsWith(`.${vendor}`))) {
    attempts.push(host);
    return Promise.reject(new Error(`a test tried to call an LLM vendor (${host}): give the provider a stand-in fetch`));
  }
  return realFetch(input, init);
}) as typeof fetch;

afterEach(() => {
  expect([...attempts], 'a test reached an LLM vendor through the global fetch').toEqual([]);
  attempts.length = 0;
});
