// A mobile (390 x 844, isMobile) or desktop look at routes of a running app: the document's scroll width (must fit the
// viewport), the outermost elements wider than the viewport that sit in no overflow-x-auto box and no fixed element,
// console errors, and a screenshot. It holds no secret. Usage:
//   node scripts/sweep390.mjs <baseUrl> <outDir> [route ...]
// Env (all optional):
//   PUPPETEER_CORE  a path to the puppeteer-core folder (default: resolved from node_modules)
//   CHROME          a path to the Chrome exe
//   SWEEP_WIDTH     the viewport width, default 390; 700 and more is a desktop pass (no touch, no mobile emulation)
//   SWEEP_COOKIE    "name=value; name2=value2": cookies to send (a session you already have)
//   SWEEP_ROLE      sign in through the staging fake hydromart as the person with this role (its /ai/masuk list), e.g. DIREKTUR
//   SWEEP_TOTP      the authenticator code a TOTP role is asked for (default 123456, the fake's fixed code)
// Without a cookie or a role, routes that need a session are recorded where they land (the sign-in).
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const [base, out, ...given] = process.argv.slice(2);
if (!base || !out) throw new Error('usage: node scripts/sweep390.mjs <baseUrl> <outDir> [route ...]');
const require = createRequire(import.meta.url);
const puppeteer = require(process.env.PUPPETEER_CORE ?? 'puppeteer-core');
const W = Number(process.env.SWEEP_WIDTH ?? 390);
const mobile = W < 700;
const routes = given.length > 0 ? given : ['/kit', '/masuk/gagal?alasan=setelan', '/minta-akses', '/daftar-mitra', '/daftar-mitra/terima-kasih', '/situs', '/cari?q=budi', '/ringkasan/catatan'];
mkdirSync(out, { recursive: true });

const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const viewport = { width: W, height: mobile ? 844 : 900, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile };
const rows = [];

async function signIn(role) {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  await page.goto(new URL('/masuk', base).href, { waitUntil: 'networkidle0', timeout: 30_000 });
  const picked = await page.evaluate((r) => {
    const li = [...document.querySelectorAll('li')].find((x) => x.querySelector('small')?.textContent.trim() === r);
    li?.querySelector('button')?.click();
    return Boolean(li);
  }, role);
  if (!picked) throw new Error(`no person with role ${role} on the sign-in page`);
  await page.waitForNavigation({ waitUntil: 'networkidle0', timeout: 30_000 }).catch(() => {});
  if (new URL(page.url()).pathname === '/masuk/kode') {
    await page.type('input[name=kode]', process.env.SWEEP_TOTP ?? '123456');
    await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle0', timeout: 30_000 }), page.keyboard.press('Enter')]);
  }
  const landed = new URL(page.url()).pathname;
  await page.close();
  if (landed.startsWith('/masuk')) throw new Error(`sign-in as ${role} ended at ${landed}`);
}

try {
  if (process.env.SWEEP_COOKIE) {
    const page = await browser.newPage();
    const cookies = process.env.SWEEP_COOKIE.split(';').map((c) => c.trim().split(/=(.*)/s)).map(([name, value]) => ({ name, value, url: base }));
    await page.setCookie(...cookies);
    await page.close();
  } else if (process.env.SWEEP_ROLE) await signIn(process.env.SWEEP_ROLE);

  for (const route of routes) {
    const page = await browser.newPage();
    await page.setViewport(viewport);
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
    const found = await page.evaluate((width) => {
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
        if (r.width > 0 && r.right > width + 0.5 && !inside(el) && getComputedStyle(el).position !== 'fixed' && !wide.some((w) => w.el.contains(el))) {
          wide.push({ el, tag: `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`, right: Math.round(r.right) });
        }
      }
      return { scrollWidth: document.documentElement.scrollWidth, wide: wide.slice(0, 5).map(({ tag, right }) => `${tag} -> ${right}`) };
    }, W);
    const shot = join(out, `${route.replace(/[^a-z0-9]+/gi, '_') || 'root'}.png`);
    await page.screenshot({ path: shot, fullPage: true });
    rows.push({ route, status: res.status?.(), landed: new URL(page.url()).pathname, ...found, errors: errors.length, firstError: errors[0] });
    await page.close();
  }
} finally {
  await browser.close();
}
for (const r of rows) console.log(JSON.stringify(r));
console.log(rows.every((r) => r.scrollWidth <= W && r.wide.length === 0 && !r.errors) ? 'SWEEP OK' : 'SWEEP FOUND PROBLEMS');
