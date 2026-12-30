// AI-5: the rules every n8n workflow in git must meet (Plan Eksekusi section 4, "n8n": workflows
// live in git, are linted, and change only through a PR with a plain-language summary for the
// process owner). scripts/check-n8n-workflows.mjs runs them in CI; scripts/n8n-rules.test.mjs
// proves each one bites. Pure: no file is read here.

/** Where a workflow may send a request: hydromart-digital's public API and the AI web. */
export const ALLOWED_ORIGINS = ['https://api.hydromart-digital.com', 'http://aiweb:3000'];

/** The credential types n8n/bin/setup.mjs knows how to fill. */
export const CREDENTIAL_TYPES = ['httpHeaderAuth', 'httpCustomAuth'];

/**
 * The one node allowed a timeout above 30 s, up to 240 s (workflow file to node name): the AI web
 * writes several texts one after another, each possibly an LLM call of up to half a minute.
 */
/**
 * The one call that may read an error answer itself (neverError): hd-quality-hold ends well on 2xx and on
 * 400 (an ENDED hold older than 24 h, which no retry can mend) and stops with an error on anything else, in the nodes after it.
 */
const NEVER_ERROR = { 'n8n/workflows/hd-quality-hold.json': 'Kirim notifikasi quality hold ke staf' };

export const LONG_TIMEOUT = {
  'n8n/workflows/ai-sales-weekly.json': 'Hitung laporan di web AI',
  'n8n/workflows/ai-finance-scan.json': 'Pindai di web AI',
  'n8n/workflows/ai-agent-scan.json': 'Periksa di web AI',
  'n8n/workflows/ai-content-plan.json': 'Susun kalender di web AI',
  'n8n/workflows/ai-ads-weekly.json': 'Tulis variasi iklan di web AI',
  'n8n/workflows/ai-gbp-sync.json': 'Posting ke Google lewat web AI',
  'n8n/workflows/ai-competitor-weekly.json': 'Susun ringkasan di web AI',
  'n8n/workflows/ai-doc-reminders.json': 'Kirim pengingat tagihan di web AI',
};

/** The headings a workflow's plain-language summary (n8n/workflows/<name>.md) must have. */
export const SUMMARY_HEADINGS = ['Pemicu', 'Penerima', 'Kanal', 'Template', 'Jadwal', 'Cek consent'];

/**
 * hydromart-digital's machine route for notifications to its staff (crm-service). A workflow that
 * calls it raises a staff notification, and every staff notification from n8n goes out on all
 * three channels (owner rule, 24 Nov 2026): the bell + push, email, and WhatsApp once Meta's
 * number and templates are ready. hydromart-digital sends them all from that one call; the
 * summary's "## Kanal" has to say so to the process owner, naming each channel. A workflow that
 * comes to notify staff some other way must be added here first.
 */
export const STAFF_NOTIFY_PREFIX = 'https://api.hydromart-digital.com/crm/api/v1/notifications/external/';

/**
 * The bullets "## Kanal" must start, one per channel, for a staff notification. A fixed form,
 * so a summary cannot pass by naming a channel in passing ("tidak lewat email").
 */
export const STAFF_CHANNELS = ['Lonceng + push', 'Email', 'WhatsApp'];

/**
 * The one route that reaches CUSTOMERS, not staff (hydromart-digital HD-18): in-app inbox and
 * push for a customer who has not switched them off, WhatsApp 'pending' until per-number consent.
 * It is not held to the three staff channels, but its summary must say it is opt-in.
 */
export const CUSTOMER_NOTIFY_ROUTE = `${STAFF_NOTIFY_PREFIX}customer-reminders`;

/**
 * Whether a node calls the staff notification route. Dot segments, case and repeated slashes are
 * folded and the route's own address counts without its trailing slash, so another spelling of
 * it does not slip past the rule (percent-encoding is refused for every URL, further down).
 */
function foldedUrl(n) {
  const url = n?.parameters?.url;
  if (typeof url !== 'string' || isExpression(url)) return null;
  try {
    const u = new URL(url.toLowerCase());
    return `${u.origin}${u.pathname.replace(/\/{2,}/g, '/')}/`;
  } catch {
    return null;
  }
}
const notifiesCustomers = (n) => foldedUrl(n)?.startsWith(`${CUSTOMER_NOTIFY_ROUTE}/`) ?? false;
const notifiesStaff = (n) => (foldedUrl(n)?.startsWith(STAFF_NOTIFY_PREFIX) ?? false) && !notifiesCustomers(n);

/** The text under a summary's "## <heading>" line, up to the next "## " heading; null if absent. */
function section(text, heading) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trimEnd() === `## ${heading}`);
  if (start < 0) return null;
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n');
}

/**
 * The keys n8n's Schedule Trigger reads for a rule firing at most once a day, per field
 * (n8n-nodes-base.scheduleTrigger 1.2, n8n 2.48).
 */
export const SCHEDULE_KEYS = {
  days: ['field', 'daysInterval', 'triggerAtHour', 'triggerAtMinute'],
  // Not more often than every 10 minutes (HD-18's unpaid-order reminder is the one that needs it).
  minutes: ['field', 'minutesInterval'],
  weeks: ['field', 'weeksInterval', 'triggerAtDay', 'triggerAtHour', 'triggerAtMinute'],
  months: ['field', 'monthsInterval', 'triggerAtDayOfMonth', 'triggerAtHour', 'triggerAtMinute'],
};

const N8N_ID = /^[A-Za-z0-9]{16}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;

/**
 * The locked configuration n8n/Dockerfile must carry, key by value. Each one closes a door the
 * Plan names (public API, community code, phoning home, private addresses, kept run data), so
 * dropping or loosening one fails CI rather than passing silently.
 */
export const REQUIRED_ENV = {
  N8N_PUBLIC_API_DISABLED: 'true',
  N8N_PUBLIC_API_SWAGGERUI_DISABLED: 'true',
  N8N_COMMUNITY_PACKAGES_ENABLED: 'false',
  N8N_VERIFIED_PACKAGES_ENABLED: 'false',
  N8N_UNVERIFIED_PACKAGES_ENABLED: 'false',
  N8N_COMMUNITY_PACKAGES_PREVENT_LOADING: 'true',
  N8N_PYTHON_ENABLED: 'false',
  N8N_BLOCK_ENV_ACCESS_IN_NODE: 'true',
  N8N_BLOCK_FILE_ACCESS_TO_N8N_FILES: 'true',
  N8N_DIAGNOSTICS_ENABLED: 'false',
  N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
  N8N_VERSION_NOTIFICATIONS_WHATS_NEW_ENABLED: 'false',
  N8N_DYNAMIC_BANNERS_ENABLED: 'false',
  N8N_TEMPLATES_ENABLED: 'false',
  N8N_PERSONALIZATION_ENABLED: 'false',
  N8N_HIRING_BANNER_ENABLED: 'false',
  N8N_AI_ENABLED: 'false',
  N8N_INSTANCE_AI_ENABLED: 'false',
  N8N_MCP_ACCESS_ENABLED: 'false',
  N8N_LICENSE_AUTO_RENEW_ENABLED: 'false',
  N8N_SSRF_PROTECTION_ENABLED: 'true',
  N8N_SSRF_ALLOWED_HOSTNAMES: 'aiweb',
  EXECUTIONS_DATA_SAVE_ON_SUCCESS: 'none',
  // A failed run is kept for the editor, about 72 hours (gone within ~74; owner decision 24 Nov 2026).
  EXECUTIONS_DATA_SAVE_ON_ERROR: 'all',
  EXECUTIONS_DATA_MAX_AGE: '72',
  EXECUTIONS_DATA_SAVE_ON_PROGRESS: 'false',
  EXECUTIONS_DATA_SAVE_MANUAL_EXECUTIONS: 'false',
  EXECUTIONS_DATA_PRUNE: 'true',
  EXECUTIONS_DATA_PRUNE_HARD_DELETE_INTERVAL: '1',
};

/** `KEY=value` pairs of the Dockerfile's ENV instruction (quotes kept on a quoted value). */
export function imageEnv(dockerfile) {
  const env = {};
  for (const m of dockerfile.matchAll(/^\s*(?:ENV\s+)?([A-Z][A-Z0-9_]*)=('[^']*'|[^\s\\]+)/gm)) env[m[1]] = m[2];
  return env;
}

/** The node allowlist the image loads: n8n/Dockerfile's `ENV NODES_INCLUDE='[...]'`. */
export function nodesInclude(dockerfile) {
  const match = /NODES_INCLUDE='(\[[^']*\])'/.exec(dockerfile);
  if (!match) return null;
  try {
    const list = JSON.parse(match[1]);
    return Array.isArray(list) && list.every((t) => typeof t === 'string') ? list : null;
  } catch {
    return null;
  }
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isExpression = (v) => typeof v === 'string' && v.startsWith('=');

/**
 * Every violation of the rules, as `{ file, why }`. `workflows` is `[{ file, json }]` with the
 * parsed JSON (or the parse error as a string), `summaries` maps a workflow file to its summary's
 * text (null when missing), `manifest` is n8n/credentials.json parsed, `dockerfile` the text of
 * n8n/Dockerfile.
 */
export function checkN8n({ workflows, summaries, manifest, dockerfile }) {
  const out = [];
  const bad = (file, why) => out.push({ file, why });

  // The image: pinned by digest, with every lock in place.
  if (!/^FROM n8nio\/n8n:[0-9.]+@sha256:[0-9a-f]{64}$/m.test(dockerfile)) {
    bad('n8n/Dockerfile', 'must start FROM n8nio/n8n:<version>@sha256:<digest>, one version pinned by digest');
  }
  const env = imageEnv(dockerfile);
  for (const [key, value] of Object.entries(REQUIRED_ENV)) {
    if (env[key] !== value) bad('n8n/Dockerfile', `ENV ${key} must be ${value} (is ${env[key] ?? 'unset'})`);
  }
  // Pinning the listed SSRF keys is not enough: another one (an allowed IP range) would open
  // private addresses beside them. Only the listed ones may be set.
  for (const key of Object.keys(env)) {
    if (key.startsWith('N8N_SSRF_') && !(key in REQUIRED_ENV)) bad('n8n/Dockerfile', `ENV ${key} widens the SSRF guard: only ${Object.keys(REQUIRED_ENV).filter((k) => k.startsWith('N8N_SSRF_')).join(' and ')} may be set`);
  }
  const include = nodesInclude(dockerfile);
  if (!include) bad('n8n/Dockerfile', "no ENV NODES_INCLUDE='[...]' allowlist to hold the workflows to");
  const allowed = new Set(include ?? []);

  // The credentials the workflows may name.
  const creds = new Map();
  if (!Array.isArray(manifest)) {
    bad('n8n/credentials.json', 'is not a list');
  } else {
    for (const c of manifest) {
      if (!isObject(c) || !N8N_ID.test(c.id ?? '')) {
        bad('n8n/credentials.json', `an entry has no 16-character id: ${JSON.stringify(c)}`);
        continue;
      }
      if (typeof c.name !== 'string' || !c.name.trim()) bad('n8n/credentials.json', `${c.id} has no name`);
      if (!CREDENTIAL_TYPES.includes(c.type)) bad('n8n/credentials.json', `${c.id} has a type setup.mjs cannot fill: ${c.type}`);
      if (typeof c.allowedDomains !== 'string' || !HOST.test(c.allowedDomains)) {
        bad('n8n/credentials.json', `${c.id} must be held to exactly one host (allowedDomains)`);
      }
      if (creds.has(c.id)) bad('n8n/credentials.json', `${c.id} is listed twice`);
      creds.set(c.id, c);
    }
  }

  const parsed = [];
  for (const { file, json } of workflows) {
    if (typeof json === 'string') bad(file, `is not JSON: ${json}`);
    else if (!isObject(json)) bad(file, 'is not a JSON object');
    else parsed.push({ file, w: json });
  }
  if (parsed.length === 0) bad('n8n/workflows', 'holds no workflow');

  const alarms = parsed.filter(({ w }) => Array.isArray(w.nodes) && w.nodes.some((n) => n?.type === 'n8n-nodes-base.errorTrigger'));
  if (alarms.length !== 1) bad('n8n/workflows', `exactly one workflow must hold the Error Trigger (the alarm), found ${alarms.length}`);
  const alarmId = alarms.length === 1 ? alarms[0].w.id : null;

  const ids = new Set();
  const names = new Set();
  const paths = new Set();
  for (const { file, w } of parsed) {
    if (!N8N_ID.test(w.id ?? '')) bad(file, 'id must be 16 letters or digits (n8n keeps it on import)');
    else if (ids.has(w.id)) bad(file, `id ${w.id} is used by another workflow`);
    ids.add(w.id);
    if (typeof w.name !== 'string' || !w.name.trim()) bad(file, 'has no name');
    else if (names.has(w.name)) bad(file, `name "${w.name}" is used by another workflow`);
    names.add(w.name);
    if (w.active !== undefined && w.active !== false) bad(file, 'sets active: setup.mjs publishes every workflow itself');
    if (w.pinData !== undefined && !(isObject(w.pinData) && Object.keys(w.pinData).length === 0)) {
      bad(file, 'carries pinned data, which can hold real people\'s data');
    }
    if (summaries[file] == null) {
      bad(file, `has no plain-language summary next to it (${file.replace(/\.json$/, '.md')})`);
    } else {
      for (const h of SUMMARY_HEADINGS) {
        if (!new RegExp(`^## ${h}\\s*$`, 'm').test(summaries[file])) bad(file, `its summary has no "## ${h}" section`);
      }
      if (Array.isArray(w.nodes) && w.nodes.some(notifiesCustomers)) {
        // Customers are not staff: their reminders go out only as the customer allowed (in-app
        // inbox and push, each switchable off) and WhatsApp waits for consent. The summary must
        // say so, so nobody reads it as the staff rule's three always-on channels.
        const kanal = section(summaries[file], 'Kanal') ?? '';
        if (!/opt-in/i.test(kanal) || !/whatsapp/i.test(kanal)) {
          bad(file, 'raises a customer reminder, so its summary\'s "## Kanal" must say the channels are opt-in and what WhatsApp does (HD-18)');
        }
      }
      if (Array.isArray(w.nodes) && w.nodes.some(notifiesStaff)) {
        // A bullet names a channel when its text (Markdown emphasis dropped, spaces folded)
        // starts with the channel's name followed by the end, a space, ":", "(" or ",":
        // "- Email (akun):" does, "- Emailnya:" and "- Email-nya:" do not. The lint holds the
        // form; whether a bullet tells the truth (WhatsApp is not live until Meta is ready, and
        // its bullet should say so) is for the PR review.
        const bullets = (section(summaries[file], 'Kanal') ?? '')
          .split('\n')
          .filter((l) => /^\s*(?:[-*+]|\d+[.)])\s/.test(l))
          .map((l) => l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').replace(/[*`_]|\p{Cf}/gu, '').replace(/\s*\+\s*/g, ' + ').replace(/\s+/g, ' ').trim().toLowerCase());
        const names = (b, c) => b.startsWith(c) && /^(?:$|[\s:(,]|\.(?:\s|$))/.test(b.slice(c.length));
        const missing = STAFF_CHANNELS.filter((c) => !bullets.some((b) => names(b, c.toLowerCase())));
        if (missing.length) {
          bad(file, `raises a staff notification, so its summary's "## Kanal" needs one bullet per channel (${STAFF_CHANNELS.map((c) => `"- ${c}"`).join(', ')}; owner rule 24 Nov 2026), missing: ${missing.join(', ')}`);
        }
      }
    }

    // Settings: a successful run not kept, a failed one kept (72 hours, the image's prune), a
    // bounded run, the WIB clock, and failures alarmed.
    const s = isObject(w.settings) ? w.settings : {};
    if (!isObject(w.settings)) bad(file, 'has no settings');
    if (s.executionOrder !== 'v1') bad(file, 'settings.executionOrder must be "v1"');
    if (s.saveDataSuccessExecution !== 'none') bad(file, 'settings.saveDataSuccessExecution must be "none"');
    if (s.saveDataErrorExecution !== 'all') {
      bad(file, 'settings.saveDataErrorExecution must be "all": a failed run is kept about 72 hours to be read in the editor');
    }
    if (s.saveManualExecutions !== false) bad(file, 'settings.saveManualExecutions must be false');
    if (s.saveExecutionProgress !== false) bad(file, 'settings.saveExecutionProgress must be false');
    if (!Number.isInteger(s.executionTimeout) || s.executionTimeout < 1 || s.executionTimeout > 300) {
      bad(file, 'settings.executionTimeout must be 1 to 300 seconds');
    }
    if (s.timezone !== 'Asia/Jakarta') bad(file, 'settings.timezone must be "Asia/Jakarta"');
    if (w.id === alarmId) {
      if (s.errorWorkflow !== undefined) bad(file, 'the alarm workflow must not name an error workflow (it would call itself)');
    } else if (alarmId && s.errorWorkflow !== alarmId) {
      bad(file, `settings.errorWorkflow must be the alarm workflow (${alarmId})`);
    }

    // Nodes.
    const nodes = Array.isArray(w.nodes) ? w.nodes : [];
    if (nodes.length === 0) bad(file, 'has no nodes');
    const nodeNames = new Set();
    for (const n of nodes) {
      const label = `node "${n?.name}"`;
      if (!isObject(n) || typeof n.name !== 'string' || !n.name.trim()) {
        bad(file, 'a node has no name');
        continue;
      }
      if (nodeNames.has(n.name)) bad(file, `${label} is named twice`);
      nodeNames.add(n.name);
      if (!UUID.test(n.id ?? '')) bad(file, `${label} has no UUID id`);
      if (!allowed.has(n.type)) bad(file, `${label} is a ${n.type}, which n8n/Dockerfile does not load (NODES_INCLUDE)`);
      if (typeof n.typeVersion !== 'number') bad(file, `${label} has no typeVersion`);
      if (n.disabled === true) bad(file, `${label} is disabled: delete it instead`);
      // A node that swallows its own failure lets the run end well: the webhook answers 2xx,
      // the AI web marks the event FORWARDED, and nothing was done. Errors must stop the run.
      if (n.onError !== undefined && n.onError !== 'stopWorkflow') bad(file, `${label} continues on error (onError): errors must stop the run`);
      if (n.continueOnFail === true) bad(file, `${label} continues on fail: errors must stop the run`);
      if (n.alwaysOutputData === true) bad(file, `${label} always outputs data: an empty result must stop the run`);
      const p = isObject(n.parameters) ? n.parameters : {};
      if (!isObject(n.parameters)) bad(file, `${label} has no parameters`);

      for (const [type, ref] of Object.entries(isObject(n.credentials) ? n.credentials : {})) {
        const c = creds.get(ref?.id);
        if (!c || c.type !== type || c.name !== ref?.name) {
          bad(file, `${label} names a credential not in n8n/credentials.json: ${type} ${ref?.id} "${ref?.name}"`);
        }
      }

      if (n.type === 'n8n-nodes-base.webhook') {
        if (p.httpMethod !== 'POST') bad(file, `${label} must take POST`);
        if (p.authentication !== 'headerAuth' || !n.credentials?.httpHeaderAuth) {
          bad(file, `${label} must check the AI web's token (headerAuth)`);
        }
        if (p.responseMode !== 'lastNode') {
          bad(file, `${label} must answer when the last node ran (responseMode lastNode), so a failure reaches the AI web`);
        }
        if (typeof p.path !== 'string' || !/^hd-[a-z0-9]+(-[a-z0-9]+)*$/.test(p.path)) {
          bad(file, `${label} path must be hd-<event with dashes>, the address the AI web posts to`);
        } else if (paths.has(p.path)) {
          bad(file, `${label} path ${p.path} is taken by another workflow`);
        } else {
          paths.add(p.path);
        }
        if (!UUID.test(n.webhookId ?? '')) bad(file, `${label} has no UUID webhookId`);
      }

      if (n.type === 'n8n-nodes-base.httpRequest') {
        let url = null;
        if (typeof p.url !== 'string' || isExpression(p.url)) {
          bad(file, `${label} url must be written out, not computed`);
        } else if (!ALLOWED_ORIGINS.some((o) => p.url.startsWith(`${o}/`))) {
          bad(file, `${label} may only call ${ALLOWED_ORIGINS.join(' or ')}`);
        } else {
          url = new URL(p.url);
          // Written out plainly: an encoded character hides what the server routes to.
          if (p.url.includes('%')) bad(file, `${label} url must be written out plainly, without percent-encoding`);
        }
        const o = isObject(p.options) ? p.options : {};
        if (!Number.isInteger(o.timeout) || o.timeout < 1 || o.timeout > (LONG_TIMEOUT[file] === n.name ? 240_000 : 30_000)) bad(file, `${label} needs options.timeout of at most 30000 ms`);
        if (o.redirect?.redirect?.followRedirects !== false) bad(file, `${label} must not follow redirects`);
        if (o.allowUnauthorizedCerts === true) bad(file, `${label} must check certificates`);
        if (o.response?.response?.neverError === true && NEVER_ERROR[file] !== n.name) {
          bad(file, `${label} must fail on an error answer (no neverError), or the run ends well having done nothing`);
        }
        // `keypair` is n8n's default, which an export from the editor leaves out.
        if (p.sendHeaders === true && p.specifyHeaders !== undefined && p.specifyHeaders !== 'keypair') {
          bad(file, `${label} headers must be listed one by one (specifyHeaders keypair), so this lint can read them`);
        }
        if (p.sendQuery === true || p.jsonQuery !== undefined || p.jsonHeaders !== undefined) {
          bad(file, `${label} sends a query string or JSON headers, which no rule here reads yet: add one first`);
        }
        if (p.authentication !== undefined && p.authentication !== 'none' && p.authentication !== 'genericCredentialType') {
          bad(file, `${label} may only use a credential from n8n/credentials.json (genericCredentialType)`);
        }
        if (p.authentication === 'genericCredentialType') {
          const ref = n.credentials?.[p.genericAuthType];
          const c = creds.get(ref?.id);
          if (!ref || !c) bad(file, `${label} uses ${p.genericAuthType} but names no such credential`);
          else if (url && c.allowedDomains !== url.hostname) {
            bad(file, `${label} sends ${c.id} to ${url.hostname}, while it is held to ${c.allowedDomains}`);
          }
        }
        for (const h of Array.isArray(p.headerParameters?.parameters) ? p.headerParameters.parameters : []) {
          if (/^authorization$/i.test(String(h?.name)) && !isExpression(h?.value)) {
            bad(file, `${label} writes an Authorization header out: a secret belongs in a credential`);
          }
        }
      }

      // A schedule (AI-9's morning summary) fires at a written-out hour, on the workflow's WIB
      // clock, at most once a day: a faster one would call hydromart over and over for a
      // notification it files once a day, and a computed one cannot be read here. Only the
      // keys n8n's Schedule Trigger reads for that field may be set (CI also checks them
      // against the node the image loads, scripts/n8n-e2e/node-params.mjs): a misspelt key is
      // dropped by n8n, which then fires on its default.
      if (n.type === 'n8n-nodes-base.scheduleTrigger') {
        const intervals = Array.isArray(p.rule?.interval) ? p.rule.interval : [];
        if (intervals.length !== 1) bad(file, `${label} must hold exactly one schedule rule`);
        for (const r of intervals) {
          const keys = SCHEDULE_KEYS[r?.field];
          if (!keys) {
            bad(file, `${label} may fire at most once a day (field days, weeks or months; or minutes, every 10 or more), not ${r?.field ?? 'unset'}`);
            continue;
          }
          const stray = Object.keys(r).filter((k) => !keys.includes(k));
          if (stray.length) bad(file, `${label} sets ${stray.join(', ')}, which a ${r.field} rule does not read`);
          const every = r[`${r.field}Interval`];
          if (every !== undefined && (!Number.isInteger(every) || every < 1)) bad(file, `${label} ${r.field}Interval must be a whole number from 1`);
          if (r.field === 'minutes') {
            if (!Number.isInteger(every) || every < 10 || every > 59) bad(file, `${label} minutesInterval must be 10 to 59: faster would call hydromart over and over`);
            continue;
          }
          if (!Number.isInteger(r.triggerAtHour) || r.triggerAtHour < 0 || r.triggerAtHour > 23) {
            bad(file, `${label} must write out its hour (triggerAtHour 0 to 23)`);
          }
          if (r.triggerAtMinute !== undefined && (!Number.isInteger(r.triggerAtMinute) || r.triggerAtMinute < 0 || r.triggerAtMinute > 59)) {
            bad(file, `${label} triggerAtMinute must be 0 to 59`);
          }
        }
      }

      // A retried node is retried a bounded number of times, briefly: within n8n's own limits
      // (5 tries, 5 s apart), so a run ends well inside its executionTimeout and alarms.
      if (n.retryOnFail === true) {
        if (!Number.isInteger(n.maxTries) || n.maxTries < 2 || n.maxTries > 5) bad(file, `${label} retries: maxTries must be 2 to 5`);
        if (!Number.isInteger(n.waitBetweenTries) || n.waitBetweenTries < 0 || n.waitBetweenTries > 5000) {
          bad(file, `${label} retries: waitBetweenTries must be 0 to 5000 ms`);
        }
      }

      if (n.type === 'n8n-nodes-base.errorTrigger' && w.id !== alarmId) bad(file, `${label}: only the alarm workflow may hold an Error Trigger`);
    }

    // HD-18's reminders are three schedules of one workflow (one per kind); no more than that.
    if (nodes.filter((n) => n?.type === 'n8n-nodes-base.scheduleTrigger').length > 3) {
      bad(file, 'holds more than three Schedule Triggers');
    }

    // Connections name real nodes.
    for (const [from, outputs] of Object.entries(isObject(w.connections) ? w.connections : {})) {
      if (!nodeNames.has(from)) bad(file, `connections start at "${from}", which is not a node`);
      for (const branch of Array.isArray(outputs?.main) ? outputs.main : []) {
        for (const edge of Array.isArray(branch) ? branch : []) {
          if (!nodeNames.has(edge?.node)) bad(file, `connections lead to "${edge?.node}", which is not a node`);
        }
      }
    }
    if (!isObject(w.connections)) bad(file, 'has no connections');

    // No secret written into a workflow: a 32-character hex run or a token after "Bearer ".
    const text = JSON.stringify(w);
    if (/[0-9a-f]{32,}/i.test(text.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ''))) {
      bad(file, 'holds a long hex string that looks like a secret');
    }
    if (/Bearer (?!\{\{)/.test(text)) bad(file, 'holds "Bearer " followed by a written-out token');
  }

  // Every node the image loads is one a workflow uses: widening the allowlist "for later" would
  // put a node in reach of the editor that no rule here has looked at.
  const used = new Set(parsed.flatMap(({ w }) => (Array.isArray(w.nodes) ? w.nodes.map((n) => n?.type) : [])));
  for (const type of allowed) if (!used.has(type)) bad('n8n/Dockerfile', `NODES_INCLUDE loads ${type}, which no workflow uses`);
  return out;
}
