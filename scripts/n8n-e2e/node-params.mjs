// AI-9, CI only: the end to end runs the schedule every minute (rewrite.mjs), so the rule the
// server runs is never fired in CI. This holds it to the Schedule Trigger the image really loads:
// every key of each rule must be one that node version reads, and its field one it offers (n8n
// drops an unknown key and fires on its default instead).
//
//   node scripts/n8n-e2e/node-params.mjs <nodes.json from `n8n export:nodes`> <workflows dir>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const [nodesFile, dir] = process.argv.slice(2);
if (!nodesFile || !dir) throw new Error('usage: node-params.mjs <nodes.json> <workflows dir>');
const TYPE = 'n8n-nodes-base.scheduleTrigger';
const described = JSON.parse(readFileSync(nodesFile, 'utf8')).filter((d) => d?.name === TYPE);
if (described.length === 0) throw new Error(`${TYPE} is not in ${nodesFile}`);

let checked = 0;
const problems = [];
for (const file of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
  const w = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  for (const n of w.nodes.filter((x) => x.type === TYPE)) {
    const d = described.find((x) => [x.version].flat().includes(n.typeVersion));
    if (!d) {
      problems.push(`${file} "${n.name}": the image has no ${TYPE} version ${n.typeVersion}`);
      continue;
    }
    const values = d.properties?.find((p) => p.name === 'rule')?.options?.find((o) => o.name === 'interval')?.values;
    if (!Array.isArray(values)) {
      problems.push(`${file} "${n.name}": cannot read the rule.interval parameters of ${TYPE} ${n.typeVersion} from ${nodesFile}`);
      continue;
    }
    const names = new Set(values.map((v) => v.name));
    const fields = new Set((values.find((v) => v.name === 'field')?.options ?? []).map((o) => o.value));
    for (const rule of n.parameters.rule.interval) {
      for (const key of Object.keys(rule)) if (!names.has(key)) problems.push(`${file} "${n.name}": ${TYPE} ${n.typeVersion} reads no "${key}"`);
      if (!fields.has(rule.field)) problems.push(`${file} "${n.name}": ${TYPE} ${n.typeVersion} offers no field "${rule.field}"`);
      checked += 1;
    }
  }
}
if (checked === 0) problems.push(`no ${TYPE} rule found in ${dir}: nothing was checked`);
if (problems.length) {
  for (const p of problems) console.error(p);
  process.exit(1);
}
console.log(`schedule rules match the loaded ${TYPE}: ${checked} rule(s)`);
