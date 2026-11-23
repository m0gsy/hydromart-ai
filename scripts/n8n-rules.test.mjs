import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { CREDENTIAL_TYPES, checkN8n, nodesInclude } from './n8n-rules.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const files = readdirSync(new URL('../n8n/workflows/', import.meta.url)).filter((f) => f.endsWith('.json')).sort();

/** The repository's own n8n/ as checkN8n takes it, deep-copied so a test can break it. */
function real() {
  const workflows = files.map((f) => ({ file: `n8n/workflows/${f}`, json: JSON.parse(read(`n8n/workflows/${f}`)) }));
  const summaries = Object.fromEntries(files.map((f) => [`n8n/workflows/${f}`, read(`n8n/workflows/${f.replace(/\.json$/, '.md')}`)]));
  return {
    workflows,
    summaries,
    manifest: JSON.parse(read('n8n/credentials.json')),
    include: nodesInclude(read('n8n/Dockerfile')),
  };
}

const FRANCHISE = 'n8n/workflows/hd-franchise-application-submitted.json';
const ALARM = 'n8n/workflows/alarm-on-failure.json';
const wf = (input, file) => input.workflows.find((w) => w.file === file).json;
const node = (input, file, type) => wf(input, file).nodes.find((n) => n.type === type);
const whys = (input) => checkN8n(input).map((v) => `${v.file}: ${v.why}`);

describe('the repository n8n/', () => {
  it('meets every rule', () => {
    expect(checkN8n(real())).toEqual([]);
  });

  it('reads the node allowlist from the image', () => {
    expect(real().include).toEqual(['n8n-nodes-base.webhook', 'n8n-nodes-base.httpRequest', 'n8n-nodes-base.errorTrigger']);
    expect(nodesInclude('FROM x')).toBeNull();
    expect(nodesInclude("ENV NODES_INCLUDE='[not json'")).toBeNull();
  });

  it('only lists credential types setup.mjs knows how to fill', () => {
    const setup = read('n8n/bin/setup.mjs');
    for (const type of CREDENTIAL_TYPES) expect(setup).toContain(`case '${type}':`);
  });
});

describe('each rule bites', () => {
  const cases = [
    ['a node the image does not load', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.httpRequest').type = 'n8n-nodes-base.code'), 'does not load (NODES_INCLUDE)'],
    ['a disabled node', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.httpRequest').disabled = true), 'is disabled'],
    ['a webhook without the token check', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.webhook').parameters.authentication = 'none'), "check the AI web's token"],
    ['a webhook answering before the run ends', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.webhook').parameters.responseMode = 'onReceived'), 'responseMode lastNode'],
    ['a webhook path the AI web does not post to', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.webhook').parameters.path = 'leads'), 'path must be hd-'],
    ['a webhook taking GET', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.webhook').parameters.httpMethod = 'GET'), 'must take POST'],
    ['a request to another host', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.httpRequest').parameters.url = 'https://evil.example/x'), 'may only call'],
    ['a computed URL', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.httpRequest').parameters.url = '={{ $json.url }}'), 'written out, not computed'],
    ['an origin trick', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.httpRequest').parameters.url = 'https://api.hydromart-digital.com.evil.example/x'), 'may only call'],
    ['no timeout', (i) => delete node(i, FRANCHISE, 'n8n-nodes-base.httpRequest').parameters.options.timeout, 'options.timeout'],
    ['following redirects', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.httpRequest').parameters.options.redirect = {}), 'must not follow redirects'],
    ['skipping certificate checks', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.httpRequest').parameters.options.allowUnauthorizedCerts = true), 'must check certificates'],
    ['a credential sent to a host it is not held to', (i) => (node(i, ALARM, 'n8n-nodes-base.httpRequest').parameters.url = 'https://api.hydromart-digital.com/x'), 'while it is held to aiweb'],
    ['a credential not in the list', (i) => (node(i, ALARM, 'n8n-nodes-base.httpRequest').credentials.httpHeaderAuth.id = 'zzzzzzzzzzzzzzzz'), 'not in n8n/credentials.json'],
    ['a written-out Authorization header', (i) => node(i, FRANCHISE, 'n8n-nodes-base.httpRequest') && (wf(i, FRANCHISE).nodes[2].parameters.headerParameters.parameters[0].value = 'Bearer abc'), 'Authorization header out'],
    ['a long hex secret', (i) => (wf(i, FRANCHISE).nodes[2].parameters.headerParameters.parameters[1].value = 'a'.repeat(40)), 'long hex string'],
    ['kept success data', (i) => (wf(i, FRANCHISE).settings.saveDataSuccessExecution = 'all'), 'saveDataSuccessExecution'],
    ['kept error data', (i) => (wf(i, FRANCHISE).settings.saveDataErrorExecution = 'all'), 'saveDataErrorExecution'],
    ['kept manual runs', (i) => (wf(i, FRANCHISE).settings.saveManualExecutions = true), 'saveManualExecutions'],
    ['no run limit', (i) => delete wf(i, FRANCHISE).settings.executionTimeout, 'executionTimeout'],
    ['another clock', (i) => (wf(i, FRANCHISE).settings.timezone = 'UTC'), 'Asia/Jakarta'],
    ['no alarm on failure', (i) => delete wf(i, FRANCHISE).settings.errorWorkflow, 'must be the alarm workflow'],
    ['an alarm that alarms itself', (i) => (wf(i, ALARM).settings.errorWorkflow = 'alarmonfailure01'), 'would call itself'],
    ['two alarm workflows', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.webhook').type = 'n8n-nodes-base.errorTrigger'), 'exactly one workflow must hold the Error Trigger'],
    ['pinned data', (i) => (wf(i, FRANCHISE).pinData = { x: [{ json: { name: 'Budi' } }] }), 'pinned data'],
    ['an active flag', (i) => (wf(i, FRANCHISE).active = true), 'sets active'],
    ['a bad id', (i) => (wf(i, FRANCHISE).id = 'short'), 'id must be 16'],
    ['a shared id', (i) => (wf(i, FRANCHISE).id = wf(i, ALARM).id), 'is used by another workflow'],
    ['a connection to nowhere', (i) => (wf(i, FRANCHISE).connections['Token akun mesin'].main[0][0].node = 'Nope'), 'which is not a node'],
    ['two nodes with one name', (i) => (wf(i, FRANCHISE).nodes[1].name = wf(i, FRANCHISE).nodes[2].name), 'is named twice'],
    ['a missing summary', (i) => (i.summaries[FRANCHISE] = null), 'plain-language summary'],
    ['a summary without its consent section', (i) => (i.summaries[FRANCHISE] = i.summaries[FRANCHISE].replace('## Cek consent', '## Lain')), '"## Cek consent"'],
    ['a credential held to no host', (i) => (i.manifest[0].allowedDomains = ''), 'exactly one host'],
    ['a credential type setup cannot fill', (i) => (i.manifest[0].type = 'oAuth2Api'), 'setup.mjs cannot fill'],
    ['no allowlist in the image', (i) => (i.include = null), 'NODES_INCLUDE'],
    ['a workflow that is not JSON', (i) => (i.workflows[0].json = 'Unexpected token'), 'is not JSON'],
  ];

  it.each(cases)('%s', (_name, breakIt, expected) => {
    const input = real();
    breakIt(input);
    expect(whys(input).join('\n')).toContain(expected);
  });
});
