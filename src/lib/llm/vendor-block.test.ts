import { describe, expect, it } from 'vitest';

// vitest.setup.ts: the global fetch refuses every LLM vendor's host, and records the attempt so
// that the test that made it fails even when the code under test swallowed the error.
const attempts = (globalThis as { vendorFetchAttempts?: string[] }).vendorFetchAttempts!;

describe('the vendor block in the test setup', () => {
  it.each([
    'https://api.anthropic.com/v1/messages',
    'https://api.openai.com/v1/chat/completions',
    'https://generativelanguage.googleapis.com/v1beta/models/x:generateContent',
    'https://EU.API.OPENAI.COM/v1/x',
    'https://api.openai.com./v1/x',
    'https://api.anthropic.com.:443/v1/messages',
    // AI-18c: the narration vendor too.
    'https://api.elevenlabs.io/v1/text-to-speech/Zan123/with-timestamps?output_format=mp3_44100_128',
  ])('refuses %s, loudly, in every shape a URL takes', async (url) => {
    await expect(fetch(url, { method: 'POST' })).rejects.toThrow(/LLM vendor/);
    await expect(fetch(new URL(url))).rejects.toThrow(/LLM vendor/);
    await expect(fetch(new Request(url))).rejects.toThrow(/LLM vendor/);
    expect(attempts).toHaveLength(3);
    attempts.length = 0; // this test made them on purpose; the afterEach hook would fail it otherwise
  });

  it('passes any other host on to the real fetch', async () => {
    // Nothing listens on port 1: a refusal from the network, not from the block.
    await expect(fetch('http://127.0.0.1:1/')).rejects.not.toThrow(/LLM vendor/);
    expect(attempts).toEqual([]);
  });
});
