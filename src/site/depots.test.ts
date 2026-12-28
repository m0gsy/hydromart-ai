import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const data = vi.hoisted(() => ({ loadPage: vi.fn(), loadSitemap: vi.fn() }));
vi.mock('./data', () => data);

import { GET as depotRoute } from '@/app/situs/depot/[slug]/route';
import { GET as sitemap } from '@/app/situs/sitemap.xml/route';

import { wilayah } from './content';
import { alamat, DEPOTS, depotPath, nearest } from './depots';
import { photoAt } from './photos';

const LIST = { slug: 'depot', title: 'Depot kami', metaTitle: 'Depot kami | Hydromart', metaDescription: 'Daftar depot.' };
const get = async (slug: string) => {
  const res = await depotRoute(new Request(`http://localhost:3000/situs/depot/${slug}`), { params: Promise.resolve({ slug }) });
  return { status: res.status, html: await res.text() };
};

beforeEach(() => {
  vi.stubEnv('SITE_MODE', 'live');
  vi.stubEnv('SITE_INDEXABLE', '1');
  vi.stubEnv('SITE_URL', 'https://hydromart.id');
  data.loadPage.mockResolvedValue(LIST);
  data.loadSitemap.mockResolvedValue([{ slug: 'depot', lastmod: '2026-12-07' }]);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('the depots with a page', () => {
  it('are 22 open depots, each once, under the name the depot list uses, and none is the demo', () => {
    expect(DEPOTS).toHaveLength(22);
    for (const key of ['slug', 'nama', 'jalan'] as const) expect(new Set(DEPOTS.map((d) => d[key])).size, key).toBe(22);
    const names = wilayah.flatMap((w) => w.depot);
    for (const d of DEPOTS) {
      expect(names, d.nama).toContain(d.nama);
      // The public paths of the site (infra/caddy/sites/depothydromart-id.caddy in the Hydromart repo) let only this shape through.
      expect(d.slug).toMatch(/^[a-z0-9-]+$/);
      expect(alamat(d), d.nama).not.toMatch(/[Dd]emo|undefined|, ,|,$/);
      expect(d.jalan.length).toBeGreaterThan(10);
      if (d.foto) expect(photoAt(d.foto), d.nama).toBeDefined();
    }
  });

  it('sit in Greater Jakarta, and the nearest ones are near', () => {
    for (const d of DEPOTS) {
      expect(d.lat > -6.6 && d.lat < -6 && d.lng > 106.6 && d.lng < 107.3, d.nama).toBe(true);
      const near = nearest(d, 3);
      expect(near.map((n) => n.depot.slug)).not.toContain(d.slug);
      expect(near[0]!.km).toBeGreaterThan(0.1);
      expect(near[0]!.km).toBeLessThanOrEqual(near[2]!.km);
    }
    // By hand from the two places: 1.10 km south and 1.54 km west make 1.89 km.
    const kayuringin = DEPOTS.find((d) => d.slug === 'kayuringin')!;
    expect(nearest(kayuringin, 21).find((n) => n.depot.slug === 'galaksi')!.km).toBeCloseTo(1.9, 1);
  });
});

describe('/depot/<slug>', () => {
  it('shows each depot with a title, address, canonical and business data of its own', async () => {
    const titles = new Set<string>();
    for (const d of DEPOTS) {
      const { status, html } = await get(d.slug);
      expect(status).toBe(200);
      expect(html.match(/<h1>/g)).toHaveLength(1);
      expect(html).toContain(`<h1>Depot HYDROMART ${d.nama}</h1>`);
      expect(html).toContain(`<dd>${alamat(d)}</dd>`);
      expect(html).toContain(`<link rel="canonical" href="https://hydromart.id${depotPath(d)}">`);
      expect(html).toContain('content="index,follow"');
      expect(html).toContain('<a href="/depot" aria-current="true">Depot kami</a>');
      expect(html).toContain('href="https://hydromart-digital.com/">Pesan antar</a>');
      expect(html).not.toMatch(/undefined|NaN/);
      expect(html).not.toContain(String.fromCharCode(0x2014));
      titles.add(/<title>(.*?)<\/title>/.exec(html)![1]!);
      const graph = (JSON.parse(/ld\+json">(.*?)<\/script>/.exec(html)![1]!) as { '@graph': Record<string, unknown>[] })['@graph'];
      expect(graph[1]).toMatchObject({ '@type': 'LocalBusiness', name: `Depot HYDROMART ${d.nama}`, geo: { latitude: d.lat, longitude: d.lng } });
      // No number of a person: the only phone link is the company's.
      expect(JSON.stringify(graph[1])).not.toContain('telephone');
    }
    expect(titles.size).toBe(DEPOTS.length);
  });

  it('counts its visits as the depot page, which the hit counter knows', async () => {
    expect((await get('jatiasih')).html).toContain('data-slug="depot"');
  });

  it('answers 404 for a name it does not know and while the depot page is down, and reads nothing when the site is off', async () => {
    expect((await get('tidak-ada')).status).toBe(404);
    expect(data.loadPage).not.toHaveBeenCalled();
    data.loadPage.mockResolvedValue(null);
    expect((await get('jatiasih')).status).toBe(404);
    data.loadPage.mockRejectedValue(new Error('down'));
    expect((await get('jatiasih')).status).toBe(503);
    vi.stubEnv('SITE_MODE', '');
    data.loadPage.mockClear();
    expect((await get('jatiasih')).html).toBe('Not Found');
    expect(data.loadPage).not.toHaveBeenCalled();
  });
});

describe('the sitemap', () => {
  const paths = async () => [...(await (await sitemap(new Request('http://localhost:3000/situs/sitemap.xml'))).text()).matchAll(/<loc>https:\/\/hydromart\.id(.*?)<\/loc>/g)].map((m) => m[1]);
  it('lists the depots after the depot page, and none of them while that page is down', async () => {
    expect(await paths()).toEqual(['/depot', ...DEPOTS.map(depotPath)]);
    data.loadSitemap.mockResolvedValue([{ slug: 'faq', lastmod: '2026-12-07' }]);
    expect(await paths()).toEqual(['/faq']);
  });
});
