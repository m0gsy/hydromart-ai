// AI-5: does the running n8n hold exactly what git holds? (Plan Eksekusi: the export is compared
// with git every night and a difference raises an alarm.) Run inside the running n8n container
// (hydromart-digital's host cron, which alerts on a non-zero exit):
//
//   docker exec <n8n container> node /opt/hydromart/bin/drift.mjs
//
// Compares what RUNS, the published versions, with /opt/hydromart/workflows (the image's copy of
// git): the same workflows published, nothing else published, and each one's nodes, connections
// and settings equal (where a node sits on the canvas does not count). Also the credentials: the
// ones n8n/credentials.json lists and no others, since a credential made in the editor holds a
// secret nothing in git accounts for.
//
// Exit 0: no drift. 1: drift, one line per difference. 2: could not check.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = process.env.N8N_SETUP_ROOT || '/opt/hydromart';

/** Thrown, never exited on, so the export folder is always removed. */
class CheckError extends Error {}

function n8n(...args) {
  try {
    return execFileSync('n8n', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    // n8n's own words, not the stack frames under them.
    const out = `${error.stdout ?? ''}${error.stderr ?? ''}`
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('at '))
      .slice(-4)
      .join(' | ');
    throw new CheckError(`n8n ${args[0]} failed (exit ${error.status}): ${out}`);
  }
}

/** What a workflow does, in a stable form: no ids of runs, versions, dates or canvas positions. */
function canonical(w) {
  const sorted = (value) =>
    Array.isArray(value)
      ? value.map(sorted)
      : value && typeof value === 'object'
        ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, sorted(value[k])]))
        : value;
  const nodes = [...(w.nodes ?? [])]
    .map(({ position: _position, ...node }) => node)
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return JSON.stringify(sorted({ name: w.name, nodes, connections: w.connections ?? {}, settings: w.settings ?? {} }));
}

function main() {
  const dir = join(ROOT, 'workflows');
  const git = new Map(
    readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')))
      .map((w) => [w.id, w]),
  );
  const manifest = JSON.parse(readFileSync(join(ROOT, 'credentials.json'), 'utf8'));

  const drift = [];
  const published = n8n('list:workflow', '--active=true', '--onlyId')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[A-Za-z0-9]{1,36}$/.test(l));
  for (const id of published) if (!git.has(id)) drift.push(`workflow ${id} is published in n8n but is not in git`);
  for (const id of git.keys()) if (!published.includes(id)) drift.push(`workflow ${id} is in git but not published in n8n`);

  const out = mkdtempSync(join(tmpdir(), 'n8n-drift-'));
  try {
    // ONE export of every published version, not one per workflow: each `n8n` call boots the CLI
    // (about 8 s on production, 40 s in staging's smaller container), so a call per workflow
    // outgrew the deploy probe's 300 s once there were 18 (28 Nov 2026). n8n 2.48's
    // `--all --published` exports each workflow's activeVersionId and skips unpublished ones.
    const checked = published.filter((p) => git.has(p));
    if (checked.length > 0) {
      const file = join(out, 'published.json');
      n8n('export:workflow', '--all', '--published', `--output=${file}`);
      const exported = JSON.parse(readFileSync(file, 'utf8'));
      const running = new Map((Array.isArray(exported) ? exported : [exported]).map((w) => [w.id, w]));
      for (const id of checked) {
        if (!running.has(id)) throw new CheckError(`workflow ${id} is published but its published version was not exported`);
        if (canonical(running.get(id)) !== canonical(git.get(id))) drift.push(`workflow ${id} as published differs from git`);
      }
    }
    const credFile = join(out, 'credentials.json');
    n8n('export:credentials', '--all', `--output=${credFile}`);
    const stored = JSON.parse(readFileSync(credFile, 'utf8'));
    const key = (c) => `${c.id}|${c.type}|${c.name}`;
    const expected = new Set(manifest.map(key));
    for (const c of stored) if (!expected.has(key(c))) drift.push(`credential ${c.id} (${c.type}) is in n8n but not in git`);
    const have = new Set(stored.map(key));
    for (const c of manifest) if (!have.has(key(c))) drift.push(`credential ${c.id} (${c.type}) is in git but not in n8n`);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }

  for (const line of drift) console.error(`[n8n-drift] ${line}`);
  if (drift.length > 0) return 1;
  console.log(`[n8n-drift] none: ${git.size} workflow(s) and ${manifest.length} credential(s) as git holds them`);
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(`[n8n-drift] could not check: ${error instanceof CheckError ? error.message : error}`);
  process.exitCode = 2;
}
