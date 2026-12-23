import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KNOWN_EVENTS } from './contract';
import { webhookPath } from './forward';

// AI-5: the AI web and n8n meet at a webhook path. An event the gate forwards with no workflow
// listening would be retried forever against a 404, and a workflow no event reaches is dead.
const dir = new URL('../../../n8n/workflows/', import.meta.url);
const paths = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .flatMap((f) => (JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as { nodes: { type: string; parameters: { path?: string } }[] }).nodes)
  .filter((n) => n.type === 'n8n-nodes-base.webhook')
  .map((n) => `/webhook/${n.parameters.path}`)
  .sort();

// Webhooks the AI web calls itself, in the request, not as an event it recorded (AI-10: the WhatsApp order lookup).
const NON_EVENT_PATHS = ['/webhook/hd-wa-order-status', '/webhook/hd-wa-order-catalog', '/webhook/hd-wa-order-quote', '/webhook/hd-wa-order-place', '/webhook/hd-wa-order-cancel'];

describe('the event gate and the n8n workflows', () => {
  it('meet: one webhook for every event the gate forwards, and none for any other', () => {
    expect(paths.filter((p) => !NON_EVENT_PATHS.includes(p))).toEqual(KNOWN_EVENTS.map(webhookPath).sort());
    expect(paths).toEqual(expect.arrayContaining(NON_EVENT_PATHS));
  });
});
