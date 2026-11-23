// AI-5: the rules every n8n workflow in git must meet (Plan Eksekusi section 4, "n8n": workflows
// live in git, are linted, and change only through a PR with a plain-language summary for the
// process owner). scripts/check-n8n-workflows.mjs runs them in CI; scripts/n8n-rules.test.mjs
// proves each one bites. Pure: no file is read here.

/** Where a workflow may send a request: hydromart-digital's public API and the AI web. */
export const ALLOWED_ORIGINS = ['https://api.hydromart-digital.com', 'http://aiweb:3000'];

/** The credential types n8n/bin/setup.mjs knows how to fill. */
export const CREDENTIAL_TYPES = ['httpHeaderAuth', 'httpCustomAuth'];

/** The headings a workflow's plain-language summary (n8n/workflows/<name>.md) must have. */
export const SUMMARY_HEADINGS = ['Pemicu', 'Penerima', 'Template', 'Jadwal', 'Cek consent'];

const N8N_ID = /^[A-Za-z0-9]{16}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/;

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
 * text (null when missing), `manifest` is n8n/credentials.json parsed, `include` the node
 * allowlist.
 */
export function checkN8n({ workflows, summaries, manifest, include }) {
  const out = [];
  const bad = (file, why) => out.push({ file, why });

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
    }

    // Settings: nothing kept, a bounded run, the WIB clock, and failures alarmed.
    const s = isObject(w.settings) ? w.settings : {};
    if (!isObject(w.settings)) bad(file, 'has no settings');
    if (s.executionOrder !== 'v1') bad(file, 'settings.executionOrder must be "v1"');
    if (s.saveDataSuccessExecution !== 'none') bad(file, 'settings.saveDataSuccessExecution must be "none"');
    if (s.saveDataErrorExecution !== 'none') {
      bad(file, 'settings.saveDataErrorExecution must be "none": n8n keeps the request headers, the shared token included');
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
        }
        const o = isObject(p.options) ? p.options : {};
        if (!Number.isInteger(o.timeout) || o.timeout < 1 || o.timeout > 30_000) bad(file, `${label} needs options.timeout of at most 30000 ms`);
        if (o.redirect?.redirect?.followRedirects !== false) bad(file, `${label} must not follow redirects`);
        if (o.allowUnauthorizedCerts === true) bad(file, `${label} must check certificates`);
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

      if (n.type === 'n8n-nodes-base.errorTrigger' && w.id !== alarmId) bad(file, `${label}: only the alarm workflow may hold an Error Trigger`);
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
  return out;
}
