import type { Vendor } from './providers';

/**
 * Test helpers for AI-8: a stand-in for all three vendors, answering in each one's own format, so
 * a test runs the real providers end to end without a key or a network. Never used by the app.
 */

/** Keys and a rate for tests; made up, and shaped like nothing real. */
export const TEST_ENV = {
  LLM_ANTHROPIC_API_KEY: 'test-anthropic-key-0000',
  LLM_OPENAI_API_KEY: 'test-openai-key-0000',
  LLM_GEMINI_API_KEY: 'test-gemini-key-0000',
  LLM_USD_IDR: '16500',
};

/** A finished answer in the vendor's own response format. */
export function vendorAnswer(vendor: Vendor, text: string, tokensIn = 1000, tokensOut = 200): unknown {
  switch (vendor) {
    case 'anthropic':
      return {
        content: [{ type: 'text', text }],
        stop_reason: 'end_turn',
        usage: { input_tokens: tokensIn, output_tokens: tokensOut },
      };
    case 'openai':
      return {
        choices: [{ message: { role: 'assistant', content: text, refusal: null }, finish_reason: 'stop' }],
        usage: { prompt_tokens: tokensIn, completion_tokens: tokensOut },
      };
    case 'gemini':
      return {
        candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: tokensIn, candidatesTokenCount: tokensOut },
      };
  }
}

export interface SentRequest {
  vendor: Vendor;
  url: string;
  init: RequestInit;
  body: Record<string, unknown>;
  /** The system prompt and every message, as the vendor received them. */
  prompt: string;
  /** The last user message. */
  question: string;
}

function read(vendor: Vendor, body: Record<string, unknown>): { prompt: string; question: string } {
  if (vendor === 'gemini') {
    const system = (body.systemInstruction as { parts: { text: string }[] } | undefined)?.parts[0]?.text ?? '';
    const turns = (body.contents as { parts: { text: string }[] }[]).map((c) => c.parts[0]?.text ?? '');
    return { prompt: [system, ...turns].join('\n'), question: turns.at(-1) ?? '' };
  }
  const turns = (body.messages as { content: string }[]).map((m) => m.content);
  const system = typeof body.system === 'string' ? body.system : '';
  return { prompt: [system, ...turns].join('\n'), question: turns.at(-1) ?? '' };
}

/**
 * The three vendors at once. `answer` gets each request and returns the answer's text, a status
 * for an error, or a whole body to send as it is.
 */
export function standIn(answer: (request: SentRequest) => string | number | { body: unknown }) {
  const sent: SentRequest[] = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const path = new URL(url).pathname;
    const vendor: Vendor | undefined =
      path === '/v1/messages'
        ? 'anthropic'
        : path === '/v1/chat/completions'
          ? 'openai'
          : path.endsWith(':generateContent')
            ? 'gemini'
            : undefined;
    if (!vendor) return new Response('{}', { status: 404 });
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const request = { vendor, url, init: init ?? {}, body, ...read(vendor, body) };
    sent.push(request);
    const reply = answer(request);
    if (typeof reply === 'number') return new Response('{"error":"stand-in"}', { status: reply });
    const json = typeof reply === 'string' ? vendorAnswer(vendor, reply) : reply.body;
    return new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { impl, sent };
}
