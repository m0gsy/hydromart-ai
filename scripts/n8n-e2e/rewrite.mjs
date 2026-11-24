// AI-5, test only: a copy of n8n/ whose workflows and credentials point at test addresses
// instead of the server's, for scripts/n8n-e2e/driver.mjs. The image itself is never changed:
// CI mounts this copy over /opt/hydromart for the setup run. A scheduled workflow fires every
// minute in the copy, so the driver sees it run without waiting for its hour.
//
//   node scripts/n8n-e2e/rewrite.mjs <out-dir> <hydromart api origin> <ai web origin>
import { cpSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [out, api, aiweb] = process.argv.slice(2);
if (!out || !api || !aiweb) throw new Error('usage: rewrite.mjs <out-dir> <api origin> <aiweb origin>');
const PROD_API = 'https://api.hydromart-digital.com';
const PROD_AIWEB = 'http://aiweb:3000';

cpSync('n8n', out, { recursive: true });
for (const file of readdirSync(join(out, 'workflows')).filter((f) => f.endsWith('.json'))) {
  const path = join(out, 'workflows', file);
  const w = JSON.parse(readFileSync(path, 'utf8').replaceAll(PROD_API, api).replaceAll(PROD_AIWEB, aiweb));
  for (const n of w.nodes) {
    if (n.type === 'n8n-nodes-base.scheduleTrigger') n.parameters.rule.interval = [{ field: 'minutes', minutesInterval: 1 }];
  }
  writeFileSync(path, `${JSON.stringify(w, null, 2)}\n`);
}
const hosts = { [new URL(PROD_API).hostname]: new URL(api).hostname, [new URL(PROD_AIWEB).hostname]: new URL(aiweb).hostname };
const manifest = JSON.parse(readFileSync(join(out, 'credentials.json'), 'utf8')).map((c) => ({
  ...c,
  allowedDomains: hosts[c.allowedDomains] ?? c.allowedDomains,
}));
writeFileSync(join(out, 'credentials.json'), JSON.stringify(manifest, null, 2));
console.log(`n8n copy for tests in ${out}: ${PROD_API} -> ${api}, ${PROD_AIWEB} -> ${aiweb}`);
