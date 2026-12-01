// A 390 x 844 (mobile emulation) look at routes of a running app: the document's scroll width (must be 390), the
// outermost elements wider than the viewport that sit in no overflow-x-auto box and no fixed element, console
// errors, and a screenshot. It holds no secret and signs nothing in: routes that need a session are recorded where
// they land (the sign-in). Usage:
//   node scripts/sweep390.mjs <baseUrl> <outDir> [route ...]
// Needs puppeteer-core (PUPPETEER_CORE, a path to its folder) and Chrome (CHROME, a path to the exe).
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const [base, out, ...given] = process.argv.slice(2);
if (!base || !out) throw new Error('usage: node scripts/sweep390.mjs <baseUrl> <outDir> [route ...]');
const require = createRequire(import.meta.url);
const puppeteer = require(process.env.PUPPETEER_CORE ?? 'puppeteer-core');
const routes = given.length > 0 ? given : ['/kit', '/masuk/gagal?alasan=setelan', '/minta-akses', '/daftar-mitra', '/daftar-mitra/terima-kasih', '/situs', '/cari?q=budi'];
mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const rows = [];
try {
  for (const route of routes) {
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
    const errors = [];
    let left = null; // a redirect to another origin (the sign-in): not followed, only recorded
    await page.setRequestInterception(true);
    page.on('request', (r) => {
      if (r.isNavigationRequest() && new URL(r.url()).origin !== new URL(base).origin) {
        left = new URL(r.url()).pathname;
        r.abort();
      } else r.continue();
    });
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text().slice(0, 160)));
    page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 160)));
    const res = await page.goto(new URL(route, base).href, { waitUntil: 'networkidle0', timeout: 30_000 }).catch((e) => ({ status: () => `ERR ${e.message}`, url: () => '' }));
    if (left) {
      rows.push({ route, redirectedOut: left });
      await page.close();
      continue;
    }
    const found = await page.evaluate(() => {
      const wide = [];
      const inside = (el) => {
        for (let p = el.parentElement; p; p = p.parentElement) {
          const s = getComputedStyle(p);
          if (s.overflowX === 'auto' || s.overflowX === 'scroll' || s.position === 'fixed') return true;
        }
        return false;
      };
      for (const el of document.body.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > 390.5 && !inside(el) && getComputedStyle(el).position !== 'fixed' && !wide.some((w) => w.el.contains(el))) {
          wide.push({ el, tag: `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`, right: Math.round(r.right) });
        }
      }
      return { scrollWidth: document.documentElement.scrollWidth, wide: wide.slice(0, 5).map(({ tag, right }) => `${tag} -> ${right}`) };
    });
    const shot = join(out, `${route.replace(/[^a-z0-9]+/gi, '_') || 'root'}.png`);
    await page.screenshot({ path: shot, fullPage: true });
    rows.push({ route, status: res.status?.(), landed: new URL(page.url()).pathname, ...found, errors: errors.length, firstError: errors[0] });
    await page.close();
  }
} finally {
  await browser.close();
}
for (const r of rows) console.log(JSON.stringify(r));
console.log(rows.every((r) => r.scrollWidth === 390 && r.wide.length === 0) ? 'SWEEP OK' : 'SWEEP FOUND OVERFLOW');
