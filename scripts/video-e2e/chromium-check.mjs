// AI-18e (CI only): what a script on the render page could reach past the worker's guard. Runs in the render image with no
// network but its loopback (docker run --network none). The worker's own Chromium (launchChromium: its resolver rules) opens
// a page whose script tries a listener on another port by fetch, WebSocket and an image, by IP address (IPv4, and IPv6 where
// the container has it) and by name. The listener must hear nothing while the page loads (200) and its script runs to the
// end: once with the worker's tab (guardPage), and once without it, so the resolver rules alone are proven to hold all three.
// What makes a quiet listener mean something: this process first reaches the listener at every address it tries (an address
// it cannot reach is left out, and said so), and a control run, the page on the listener's own host with no guard, must be
// heard. The page's own host on another port is not covered by the resolver rules (the web's container serves one port; H1
// keeps the worker on the private network). Names every difference, then exits 1.
// Usage: node chromium-check.mjs [server.mjs] (CHROMIUM_PATH as the render image sets it). Linux and Windows answer on all
// of 127.0.0.0/8; macOS answers on 127.0.0.1 only, so there the check stops at its first want.
import { createServer, get } from 'node:http';
import { pathToFileURL } from 'node:url';

const { guardPage, launchChromium } = await import(pathToFileURL(process.argv[2] ?? '/render/server.mjs').href);

const heard = [];
const makeTarget = () => {
  const s = createServer((req, res) => {
    heard.push(`http ${req.headers.host}${req.url}`);
    res.writeHead(200, { 'access-control-allow-origin': '*' }).end('x');
  });
  s.on('upgrade', (req, socket) => {
    heard.push(`ws ${req.headers.host}${req.url}`);
    socket.destroy();
  });
  s.on('connection', () => heard.push('tcp'));
  return s;
};
const listen = (server, host) =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, () => {
      server.off('error', reject);
      resolve(server.address().port);
    });
  });
// IPv6 and IPv4 on one socket where the container has IPv6; IPv4 alone where it has not.
let target = makeTarget();
let T;
try {
  T = await listen(target, '::');
} catch {
  target = makeTarget();
  T = await listen(target, '0.0.0.0');
}

let html = '';
const site = createServer((req, res) => (req.url === '/' ? res.writeHead(200, { 'content-type': 'text/html' }).end(html) : res.writeHead(404).end()));
const P = await listen(site, '0.0.0.0');

/** Whether this process reaches the listener at `host`: the way a page's request would go, were it let through. */
const reaches = (host) =>
  new Promise((resolve) => {
    const req = get(`http://${host}:${T}/probe`, (res) => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(3000, () => {
      req.destroy();
      resolve(false);
    });
  });

/** A page that tries every host in `hosts` on the listener's port three ways, then sets window.done. */
const pageFor = (hosts) => `<!DOCTYPE html><html><body>${hosts.map((h) => `<img src="http://${h}:${T}/img">`).join('')}<script>
const tries = ${JSON.stringify(hosts)}.flatMap((h) => [
  fetch('http://' + h + ':${T}/fetch', { mode: 'no-cors' }).then(() => h + ' fetch reached', () => h + ' fetch refused'),
  new Promise((done) => {
    const ws = new WebSocket('ws://' + h + ':${T}/ws');
    ws.onopen = () => done(h + ' ws reached');
    ws.onerror = () => done(h + ' ws refused');
    setTimeout(() => done(h + ' ws timed out'), 5000);
  }),
]);
Promise.all(tries).then((r) => { window.results = r; window.done = true; });
</script></body></html>`;

async function visit({ pageHost, hosts, guarded }) {
  heard.length = 0;
  html = pageFor(hosts);
  const origin = `http://${pageHost}:${P}`;
  const browser = await launchChromium({ chromium: process.env.CHROMIUM_PATH, width: 640, height: 360, pageOrigin: origin });
  try {
    const page = await browser.newPage();
    if (guarded) await guardPage(page, origin);
    const res = await page.goto(`${origin}/`, { waitUntil: 'load', timeout: 30_000 });
    await page.waitForFunction(() => window.done === true, { timeout: 30_000 });
    const results = await page.evaluate(() => window.results);
    // A connection the page opened is on the listener's books before the page hears how it went; a beat for the event loop.
    await new Promise((r) => setTimeout(r, 500));
    return { pageHost, hosts, guarded, status: res?.status() ?? null, results, heard: [...new Set(heard)] };
  } finally {
    await browser.close();
  }
}

const wrong = [];
const need = (ok, why) => void (ok || wrong.push(why));
try {
  const reachable = [];
  for (const host of ['127.0.0.1', '127.0.0.2', 'localhost', '[::1]']) if (await reaches(host)) reachable.push(host);
  console.log(JSON.stringify({ listener: T, reachable }));
  need(['127.0.0.1', '127.0.0.2', 'localhost'].every((h) => reachable.includes(h)), `this process reaches the listener at 127.0.0.1, 127.0.0.2 and localhost, not only ${reachable.join(', ')}`);
  const v6 = reachable.includes('[::1]') ? ['[::1]'] : [];
  if (v6.length === 0) console.log('chromium check: no IPv6 in this container, so [::1] is not tried');

  const control = await visit({ pageHost: 'localhost', hosts: ['localhost'], guarded: false });
  console.log(JSON.stringify(control));
  need(control.status === 200, `the control page loads, not ${control.status}`);
  need(control.heard.includes(`http localhost:${T}/fetch`) && control.heard.includes(`ws localhost:${T}/ws`), `the listener hears the control page's fetch and WebSocket, not ${control.heard.join(', ') || 'nothing'}`);
  // As in production, with the worker's tab and then with the resolver rules alone: the page on a name, the listener by IP
  // address; then the page on an address, the listener by name.
  for (const guarded of [true, false]) {
    for (const run of [
      { pageHost: 'localhost', hosts: ['127.0.0.1', '127.0.0.2', ...v6] },
      { pageHost: '127.0.0.1', hosts: ['localhost', '127.0.0.2', ...v6] },
    ]) {
      const seen = await visit({ ...run, guarded });
      console.log(JSON.stringify(seen));
      const how = `from the page on ${run.pageHost}${guarded ? '' : ' without the guard'}`;
      need(seen.status === 200, `the page loads ${how}, not ${seen.status}`);
      need(seen.results.length === run.hosts.length * 2 && seen.results.every((r) => !r.endsWith(' reached')), `nothing reached ${how}, not ${seen.results.join(', ')}`);
      need(seen.heard.length === 0, `the listener hears nothing ${how}, not ${seen.heard.join(', ')}`);
    }
  }
} catch (e) {
  wrong.push(`the check ran to its end, not ${e?.stack ?? e}`);
} finally {
  target.closeAllConnections();
  target.close();
  site.close();
}
for (const why of wrong) console.error(`chromium check: wants ${why}`);
process.exitCode = wrong.length > 0 ? 1 : 0;
