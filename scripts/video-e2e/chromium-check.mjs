// AI-18e (CI only): what a script on the render page could reach past the worker's guard. Runs in the render image with no
// network but its loopback (docker run --network none). The worker's own Chromium (launchChromium: its resolver rules) and
// tab (guardPage) open a page whose script tries a listener on another port by fetch, WebSocket and an image, by IP address
// and by name; the listener must hear nothing while the page loads (200) and its script runs to the end. A control run comes
// first, the page on the listener's own host and no guard, to prove the listener hears such a page at all. The page's own
// host on another port is not covered by the resolver rules (the web's container serves one port; H1 keeps the worker on
// the private network). Names every difference, then exits 1.
// Usage: node chromium-check.mjs [server.mjs] (CHROMIUM_PATH as the render image sets it)
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const { guardPage, launchChromium } = await import(pathToFileURL(process.argv[2] ?? '/render/server.mjs').href);

const listen = (server) => new Promise((r) => server.listen(0, '0.0.0.0', () => r(server.address().port)));
const heard = [];
const target = createServer((req, res) => {
  heard.push(`http ${req.headers.host}${req.url}`);
  res.writeHead(200, { 'access-control-allow-origin': '*' }).end('x');
});
target.on('upgrade', (req, socket) => {
  heard.push(`ws ${req.headers.host}${req.url}`);
  socket.destroy();
});
target.on('connection', () => heard.push('tcp'));
const T = await listen(target);

let html = '';
const site = createServer((req, res) => (req.url === '/' ? res.writeHead(200, { 'content-type': 'text/html' }).end(html) : res.writeHead(404).end()));
const P = await listen(site);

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
  const control = await visit({ pageHost: 'localhost', hosts: ['localhost'], guarded: false });
  console.log(JSON.stringify(control));
  need(control.status === 200, `the control page loads, not ${control.status}`);
  need(control.heard.includes('http localhost:' + T + '/fetch') && control.heard.includes('ws localhost:' + T + '/ws'), `the listener hears the control page's fetch and WebSocket, not ${control.heard.join(', ') || 'nothing'}`);
  // As in production: the page on a name, the listener by IP address; then the page on an address, the listener by name.
  for (const run of [
    { pageHost: 'localhost', hosts: ['127.0.0.1', '127.0.0.2'], guarded: true },
    { pageHost: '127.0.0.1', hosts: ['localhost', '127.0.0.2'], guarded: true },
  ]) {
    const seen = await visit(run);
    console.log(JSON.stringify(seen));
    need(seen.status === 200, `the page on ${run.pageHost} loads, not ${seen.status}`);
    need(seen.results.length === run.hosts.length * 2 && seen.results.every((r) => !r.endsWith(' reached')), `nothing reached from ${run.pageHost}, not ${seen.results.join(', ')}`);
    need(seen.heard.length === 0, `the listener hears nothing from the page on ${run.pageHost}, not ${seen.heard.join(', ')}`);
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
