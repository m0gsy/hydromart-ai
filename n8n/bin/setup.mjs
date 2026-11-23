// AI-5: puts what git holds into n8n's database, as a one-shot run of this image while n8n
// itself is stopped (hydromart-digital's scripts/aiweb-deploy.sh). n8n 2.48 applies a workflow
// published from the CLI when it starts, so the order is: stop n8n, run this, start n8n.
//
//   1. The credentials in /opt/hydromart/credentials.json, filled from this run's environment
//      (never from a file in the image) and written to n8n encrypted with N8N_ENCRYPTION_KEY
//      (`n8n import:credentials` encrypts plain data). Each may only be sent to its own host.
//   2. Every workflow unpublished, so nothing made in the editor keeps running.
//   3. The workflows in /opt/hydromart/workflows imported (import leaves them unpublished) and
//      each one published.
//   4. Checked: exactly those workflows are published and every credential is stored.
//
// Env: N8N_SETUP_AIWEB_TOKEN (the AI web's N8N_TOKEN), N8N_SETUP_MACHINE_ACCOUNT_ID and
// N8N_SETUP_MACHINE_SECRET (hydromart-digital's machine account for n8n), plus n8n's own
// database settings and N8N_ENCRYPTION_KEY. The secrets are read once and the variables are
// removed before any n8n command runs, so no child process inherits them.
//
// Exit 0 when n8n holds exactly what git holds; 1 otherwise, with the reason.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = process.env.N8N_SETUP_ROOT || '/opt/hydromart';
// The AI web takes a token of 32 to 200 printable characters (src/lib/events/config.ts); auth's
// machine token route takes a secret of 32 to 256 (contracts/ai-v1/auth.openapi.json).
const AIWEB_TOKEN = /^[!-~]{32,200}$/;
const MACHINE_SECRET = /^[!-~]{32,256}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Thrown, never exited on, so every `finally` runs and the credential file is always removed. */
class SetupError extends Error {}
function fail(message) {
  throw new SetupError(message);
}

function take(name, shape) {
  const value = process.env[name];
  delete process.env[name];
  if (!value || !shape.test(value)) fail(`${name} is missing or malformed`);
  return value;
}

/** What each credential type stores, from the secrets. */
function dataFor(type, secrets) {
  switch (type) {
    case 'httpHeaderAuth':
      return { name: 'Authorization', value: `Bearer ${secrets.aiwebToken}` };
    case 'httpCustomAuth':
      return {
        json: JSON.stringify({ body: { accountId: secrets.machineAccountId, secret: secrets.machineSecret } }),
      };
    default:
      return fail(`no rule for a credential of type ${type}`);
  }
}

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
    return fail(`n8n ${args[0]} failed (exit ${error.status}): ${out}`);
  }
}

function main() {
  // Taken first, before anything can fail and before any child process starts.
  const secrets = {
    aiwebToken: take('N8N_SETUP_AIWEB_TOKEN', AIWEB_TOKEN),
    machineAccountId: take('N8N_SETUP_MACHINE_ACCOUNT_ID', UUID),
    machineSecret: take('N8N_SETUP_MACHINE_SECRET', MACHINE_SECRET),
  };

  const manifest = JSON.parse(readFileSync(join(ROOT, 'credentials.json'), 'utf8'));
  const workflowDir = join(ROOT, 'workflows');
  const workflows = readdirSync(workflowDir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(workflowDir, f), 'utf8')));
  if (workflows.length === 0) fail(`no workflow in ${workflowDir}`);

  // 1. Credentials, through a file only this process can read, gone before the next step even
  // when the import fails.
  const dir = mkdtempSync(join(tmpdir(), 'n8n-setup-'));
  try {
    const file = join(dir, 'credentials.json');
    const credentials = manifest.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.type,
      data: { ...dataFor(c.type, secrets), allowedHttpRequestDomains: 'domains', allowedDomains: c.allowedDomains },
    }));
    writeFileSync(file, JSON.stringify(credentials), { mode: 0o600 });
    n8n('import:credentials', `--input=${file}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`[n8n-setup] credentials: ${manifest.map((c) => c.id).join(', ')}`);

  // 2 and 3. Nothing published but what git holds.
  n8n('unpublish:workflow', '--all');
  n8n('import:workflow', '--separate', `--input=${workflowDir}`);
  for (const w of workflows) n8n('publish:workflow', `--id=${w.id}`);

  // 4. Checked from n8n's own answers, not from the commands' exit codes alone.
  const published = n8n('list:workflow', '--active=true', '--onlyId')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[A-Za-z0-9]{1,36}$/.test(l))
    .sort();
  const expected = workflows.map((w) => w.id).sort();
  if (published.join(',') !== expected.join(',')) {
    fail(`published workflows are [${published.join(', ')}], git holds [${expected.join(', ')}]`);
  }
  const out = mkdtempSync(join(tmpdir(), 'n8n-check-'));
  try {
    n8n('export:credentials', '--all', `--output=${join(out, 'c.json')}`);
    const stored = JSON.parse(readFileSync(join(out, 'c.json'), 'utf8'));
    for (const c of manifest) {
      if (!stored.some((s) => s.id === c.id && s.type === c.type)) fail(`credential ${c.id} (${c.type}) is not stored`);
    }
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  console.log(`[n8n-setup] published: ${expected.join(', ')}`);
}

try {
  main();
} catch (error) {
  console.error(`[n8n-setup] !! ${error instanceof SetupError ? error.message : error}`);
  process.exitCode = 1;
}
