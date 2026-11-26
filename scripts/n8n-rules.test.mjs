import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { CREDENTIAL_TYPES, REQUIRED_ENV, checkN8n, imageEnv, nodesInclude } from './n8n-rules.mjs';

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
    dockerfile: read('n8n/Dockerfile'),
  };
}

const FRANCHISE = 'n8n/workflows/hd-franchise-application-submitted.json';
const ALARM = 'n8n/workflows/alarm-on-failure.json';
const MORNING = 'n8n/workflows/hd-morning-summary.json';
const CUSTOMER = 'n8n/workflows/hd-customer-reminders.json';
const MAINT = 'n8n/workflows/hd-maintenance-due.json';
const ACCESS = 'n8n/workflows/ai-access-request.json';
const SALES = 'n8n/workflows/ai-sales-weekly.json';
const FINANCE_SCAN = 'n8n/workflows/ai-finance-scan.json';
const named = (input, file, name) => wf(input, file).nodes.find((n) => n.name === name);
const wf = (input, file) => input.workflows.find((w) => w.file === file).json;
const node = (input, file, type) => wf(input, file).nodes.find((n) => n.type === type);
const whys = (input) => checkN8n(input).map((v) => `${v.file}: ${v.why}`);

describe('the repository n8n/', () => {
  it('holds the three reminder schedules and the daily maintenance sweep, each calling its own route', () => {
    const input = real();
    const rules = wf(input, CUSTOMER).nodes.filter((n) => n.type === 'n8n-nodes-base.scheduleTrigger').map((n) => n.parameters.rule.interval[0]);
    expect(rules).toEqual([
      { field: 'days', daysInterval: 1, triggerAtHour: 17, triggerAtMinute: 0 },
      { field: 'days', daysInterval: 1, triggerAtHour: 10, triggerAtMinute: 0 },
      { field: 'minutes', minutesInterval: 10 },
    ]);
    const bodies = wf(input, CUSTOMER).nodes.filter((n) => n.parameters.url?.endsWith('/customer-reminders')).map((n) => /kind: '([A-Z_]+)'/.exec(n.parameters.jsonBody)[1]);
    expect(bodies).toEqual(['SUBSCRIPTION_TOMORROW', 'POINTS_EXPIRING', 'UNPAID_ORDER']);
    expect(node(input, MAINT, 'n8n-nodes-base.scheduleTrigger').parameters.rule.interval).toEqual([{ field: 'days', daysInterval: 1, triggerAtHour: 7, triggerAtMinute: 30 }]);
    expect(wf(input, MAINT).nodes[2].parameters.url).toBe('https://api.hydromart-digital.com/crm/api/v1/notifications/external/maintenance-due');
  });

  it('meets every rule', () => {
    expect(checkN8n(real())).toEqual([]);
  });

  it('reads the node allowlist from the image', () => {
    expect(nodesInclude(real().dockerfile)).toEqual(['n8n-nodes-base.webhook', 'n8n-nodes-base.httpRequest', 'n8n-nodes-base.scheduleTrigger', 'n8n-nodes-base.errorTrigger', 'n8n-nodes-base.if', 'n8n-nodes-base.stopAndError']);
    for (const [key, value] of Object.entries(REQUIRED_ENV)) expect(imageEnv(real().dockerfile)[key]).toBe(value);
    expect(nodesInclude('FROM x')).toBeNull();
    expect(nodesInclude("ENV NODES_INCLUDE='[not json'")).toBeNull();
  });

  it('takes headers whose keypair form an editor export leaves out (n8n default)', () => {
    const input = real();
    delete wf(input, FRANCHISE).nodes[2].parameters.specifyHeaders;
    expect(checkN8n(input)).toEqual([]);
  });

  it('takes the channel bullets in any Markdown list form', () => {
    const input = real();
    input.summaries[FRANCHISE] = input.summaries[FRANCHISE]
      .replace('- Lonceng + push:', '1. **Lonceng  +push**:')
      .replace('- Email:', `* \`Email${String.fromCodePoint(0x200b)}\` (akun):`)
      .replace('- WhatsApp:', '2) _WhatsApp_, nanti:');
    expect(checkN8n(input)).toEqual([]);
    const dotted = real();
    dotted.summaries[FRANCHISE] = dotted.summaries[FRANCHISE].replace('- Email:', '- Email. Dari email hydromart');
    expect(checkN8n(dotted)).toEqual([]);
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
    ['a timeout above 30 s on an ordinary node', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.httpRequest').parameters.options.timeout = 31_000), 'at most 30000'],
    ['a long timeout on another node of the sales report workflow', (i) => (named(i, SALES, 'Minta hydromart memberi tahu pembaca laporan').parameters.options.timeout = 31_000), 'at most 30000'],
    ['the finance scan node past 120 s', (i) => (named(i, FINANCE_SCAN, 'Pindai di web AI').parameters.options.timeout = 121_000), 'at most 30000'],
    ['the long node past 120 s', (i) => (named(i, SALES, 'Hitung laporan di web AI').parameters.options.timeout = 121_000), 'at most 30000'],
    ['no timeout', (i) => delete node(i, FRANCHISE, 'n8n-nodes-base.httpRequest').parameters.options.timeout, 'options.timeout'],
    ['following redirects', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.httpRequest').parameters.options.redirect = {}), 'must not follow redirects'],
    ['skipping certificate checks', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.httpRequest').parameters.options.allowUnauthorizedCerts = true), 'must check certificates'],
    ['a credential sent to a host it is not held to', (i) => (node(i, ALARM, 'n8n-nodes-base.httpRequest').parameters.url = 'https://api.hydromart-digital.com/x'), 'while it is held to aiweb'],
    ['a credential not in the list', (i) => (node(i, ALARM, 'n8n-nodes-base.httpRequest').credentials.httpHeaderAuth.id = 'zzzzzzzzzzzzzzzz'), 'not in n8n/credentials.json'],
    ['a written-out Authorization header', (i) => node(i, FRANCHISE, 'n8n-nodes-base.httpRequest') && (wf(i, FRANCHISE).nodes[2].parameters.headerParameters.parameters[0].value = 'Bearer abc'), 'Authorization header out'],
    ['a long hex secret', (i) => (wf(i, FRANCHISE).nodes[2].parameters.headerParameters.parameters[1].value = 'a'.repeat(40)), 'long hex string'],
    ['kept success data', (i) => (wf(i, FRANCHISE).settings.saveDataSuccessExecution = 'all'), 'saveDataSuccessExecution'],
    ['a failed run not kept', (i) => (wf(i, FRANCHISE).settings.saveDataErrorExecution = 'none'), 'saveDataErrorExecution must be "all"'],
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
    ['a summary without its channel section', (i) => (i.summaries[ALARM] = i.summaries[ALARM].replace('## Kanal', '## Lain')), '"## Kanal"'],
    ['a staff notification without WhatsApp', (i) => (i.summaries[FRANCHISE] = i.summaries[FRANCHISE].replace(/WhatsApp/g, 'SMS')), 'missing: WhatsApp'],
    ['a staff notification without email', (i) => (i.summaries[FRANCHISE] = i.summaries[FRANCHISE].replace(/email/gi, 'surat')), 'missing: Email'],
    ['channels only named in passing, as a denial', (i) => (i.summaries[FRANCHISE] = i.summaries[FRANCHISE].replace(/^## Kanal$[\s\S]*?(?=^## Template$)/m, '## Kanal\n\nTidak lewat lonceng, push, email, atau WhatsApp.\n\n')), 'missing: Lonceng + push, Email, WhatsApp'],
    ['a bullet whose name only starts like a channel', (i) => (i.summaries[FRANCHISE] = i.summaries[FRANCHISE].replace('- Email:', '- Emailnya:')), 'missing: Email'],
    ['a channel name joined to a suffix', (i) => (i.summaries[FRANCHISE] = i.summaries[FRANCHISE].replace('- Email:', '- Email-nya:').replace('- WhatsApp:', '- WhatsApp/SMS:')), 'missing: Email, WhatsApp'],
    ['channel bullets outside "## Kanal"', (i) => {
      i.summaries[FRANCHISE] = i.summaries[FRANCHISE].replace(/^## Kanal$[\s\S]*?(?=^## Template$)/m, '## Kanal\n\nLihat di bawah.\n\n');
      i.summaries[FRANCHISE] += '\n- Lonceng + push: ya.\n- Email: ya.\n- WhatsApp: ya.\n';
    }, 'missing: Lonceng + push, Email, WhatsApp'],
    ['the route spelled another way', (i) => {
      wf(i, FRANCHISE).nodes[2].parameters.url = 'https://api.hydromart-digital.com//CRM/api/v1/x/../notifications/external/franchise-application-submitted';
      i.summaries[FRANCHISE] = i.summaries[FRANCHISE].replace(/WhatsApp/g, 'SMS');
    }, 'missing: WhatsApp'],
    ['the route without its trailing slash', (i) => {
      wf(i, FRANCHISE).nodes[2].parameters.url = 'https://api.hydromart-digital.com/crm/api/v1/notifications/external';
      i.summaries[FRANCHISE] = i.summaries[FRANCHISE].replace(/WhatsApp/g, 'SMS');
    }, 'missing: WhatsApp'],
    ['a percent-encoded URL', (i) => (wf(i, FRANCHISE).nodes[2].parameters.url = 'https://api.hydromart-digital.com/crm/api/v1/%6Eotifications/external/franchise-application-submitted'), 'without percent-encoding'],
    ['a credential held to no host', (i) => (i.manifest[0].allowedDomains = ''), 'exactly one host'],
    ['a credential type setup cannot fill', (i) => (i.manifest[0].type = 'oAuth2Api'), 'setup.mjs cannot fill'],
    ['no allowlist in the image', (i) => (i.dockerfile = i.dockerfile.replace(/NODES_INCLUDE='[^']*'/, 'NODES_INCLUDE=x')), 'NODES_INCLUDE'],
    ['a lock dropped from the image', (i) => (i.dockerfile = i.dockerfile.replace('N8N_SSRF_PROTECTION_ENABLED=true', 'N8N_SSRF_PROTECTION_ENABLED=false')), 'N8N_SSRF_PROTECTION_ENABLED must be true'],
    ['failed runs dropped by the image', (i) => (i.dockerfile = i.dockerfile.replace('EXECUTIONS_DATA_SAVE_ON_ERROR=all', 'EXECUTIONS_DATA_SAVE_ON_ERROR=none')), 'EXECUTIONS_DATA_SAVE_ON_ERROR must be all'],
    ['failed runs kept past 72 hours', (i) => (i.dockerfile = i.dockerfile.replace('EXECUTIONS_DATA_MAX_AGE=72', 'EXECUTIONS_DATA_MAX_AGE=336')), 'EXECUTIONS_DATA_MAX_AGE must be 72'],
    ['an image followed by tag', (i) => (i.dockerfile = i.dockerfile.replace(/@sha256:[0-9a-f]{64}/, '')), 'pinned by digest'],
    ['a node that continues on error', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.httpRequest').onError = 'continueRegularOutput'), 'continues on error'],
    ['a node that continues on fail', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.httpRequest').continueOnFail = true), 'continues on fail'],
    ['a node that always outputs data', (i) => (node(i, FRANCHISE, 'n8n-nodes-base.httpRequest').alwaysOutputData = true), 'always outputs data'],
    ['a request that never errors', (i) => (wf(i, FRANCHISE).nodes[2].parameters.options.response = { response: { neverError: true } }), 'no neverError'],
    ['headers given as JSON', (i) => (wf(i, FRANCHISE).nodes[2].parameters.specifyHeaders = 'json'), 'one by one'],
    ['a query string', (i) => (wf(i, FRANCHISE).nodes[2].parameters.sendQuery = true), 'query string'],
    ['an extra SSRF key', (i) => (i.dockerfile += '\nENV N8N_SSRF_ALLOWED_IP_RANGES=10.0.0.0/8\n'), 'widens the SSRF guard'],
    ['a loaded node no workflow uses', (i) => (i.dockerfile = i.dockerfile.replace('"n8n-nodes-base.stopAndError"]', '"n8n-nodes-base.stopAndError","n8n-nodes-base.set"]')), 'which no workflow uses'],
    ['a workflow that is not JSON', (i) => (i.workflows[0].json = 'Unexpected token'), 'is not JSON'],
    ['a schedule faster than daily', (i) => (node(i, MORNING, 'n8n-nodes-base.scheduleTrigger').parameters.rule.interval[0].field = 'hours'), 'at most once a day'],
    ['a schedule without its hour', (i) => delete node(i, MORNING, 'n8n-nodes-base.scheduleTrigger').parameters.rule.interval[0].triggerAtHour, 'write out its hour'],
    ['a schedule with two rules', (i) => node(i, MORNING, 'n8n-nodes-base.scheduleTrigger').parameters.rule.interval.push({ field: 'days', triggerAtHour: 19 }), 'exactly one schedule rule'],
    ['a morning summary without WhatsApp', (i) => (i.summaries[MORNING] = i.summaries[MORNING].replace(/WhatsApp/g, 'SMS')), 'missing: WhatsApp'],
    ['an access request without WhatsApp', (i) => (i.summaries[ACCESS] = i.summaries[ACCESS].replace(/WhatsApp/g, 'SMS')), 'missing: WhatsApp'],
    ['a schedule rule without its field', (i) => delete node(i, MORNING, 'n8n-nodes-base.scheduleTrigger').parameters.rule.interval[0].field, 'not unset'],
    ['a cron schedule', (i) => (node(i, MORNING, 'n8n-nodes-base.scheduleTrigger').parameters.rule.interval = [{ field: 'cronExpression', expression: '* * * * *' }]), 'not cronExpression'],
    ['an hour past 23', (i) => (node(i, MORNING, 'n8n-nodes-base.scheduleTrigger').parameters.rule.interval[0].triggerAtHour = 24), 'write out its hour'],
    ['a minute past 59', (i) => (node(i, MORNING, 'n8n-nodes-base.scheduleTrigger').parameters.rule.interval[0].triggerAtMinute = 60), 'triggerAtMinute must be 0 to 59'],
    ['a misspelt schedule key', (i) => (node(i, MORNING, 'n8n-nodes-base.scheduleTrigger').parameters.rule.interval[0].triggerAtHours = 7), 'sets triggerAtHours'],
    ['a zero day interval', (i) => (node(i, MORNING, 'n8n-nodes-base.scheduleTrigger').parameters.rule.interval[0].daysInterval = 0), 'daysInterval must be a whole number from 1'],
    ['four schedules in one workflow', (i) => wf(i, MORNING).nodes.push(...['a', 'b', 'c'].map((name, k) => ({ ...structuredClone(node(i, MORNING, 'n8n-nodes-base.scheduleTrigger')), id: `0b9f6f8e-3c4a-4d4e-9d1b-1a2b3c4d5e6${k}`, name }))), 'more than three Schedule Triggers'],
    ['a schedule every minute', (i) => (node(i, CUSTOMER, 'n8n-nodes-base.scheduleTrigger').parameters.rule.interval = [{ field: 'minutes', minutesInterval: 1 }]), 'minutesInterval must be 10 to 59'],
    ['a minutes schedule with an hour', (i) => (node(i, CUSTOMER, 'n8n-nodes-base.scheduleTrigger').parameters.rule.interval = [{ field: 'minutes', minutesInterval: 10, triggerAtHour: 3 }]), 'sets triggerAtHour'],
    ['customer reminders that do not say opt-in', (i) => (i.summaries[CUSTOMER] = i.summaries[CUSTOMER].replace(/opt-in/g, 'otomatis')), 'must say the channels are opt-in'],
    ['customer reminders that do not mention WhatsApp', (i) => (i.summaries[CUSTOMER] = i.summaries[CUSTOMER].replace(/WhatsApp/g, 'SMS')), 'must say the channels are opt-in'],
    ['a maintenance sweep without email', (i) => (i.summaries[MAINT] = i.summaries[MAINT].replace('- Email:', '- Surel:')), 'missing: Email'],
    ['endless retries', (i) => (wf(i, MORNING).nodes[2].maxTries = 50), 'maxTries must be 2 to 5'],
    ['a long wait between retries', (i) => (wf(i, MORNING).nodes[2].waitBetweenTries = 60000), 'waitBetweenTries must be 0 to 5000 ms'],
  ];

  it.each(cases)('%s', (_name, breakIt, expected) => {
    const input = real();
    breakIt(input);
    expect(whys(input).join('\n')).toContain(expected);
  });
});
