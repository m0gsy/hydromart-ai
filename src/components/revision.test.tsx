import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { RevisionNote } from './revision';

const html = (p: React.ComponentProps<typeof RevisionNote>) => renderToStaticMarkup(<RevisionNote {...p} />);

describe('RevisionNote (AK-7a)', () => {
  it('draws nothing for a v1 that was never revised', () => {
    expect(html({ version: 1 })).toBe('');
  });

  it('says what was asked on a REVISI row, the rule that failed, and links to v2 once it exists', () => {
    const out = html({ version: 1, note: 'Tambahkan sumber angka.', ruleText: 'Angka dari klaim', next: { href: '/konten/b', version: 2 } });
    expect(out).toContain('Revisi diminta pada v1:');
    expect(out).toContain('Tambahkan sumber angka.');
    expect(out).toContain('Aturan yang belum lolos: Angka dari klaim');
    expect(out).toContain('href="/konten/b"');
    expect(out).toContain('Lihat v2');
  });

  it('says "Revisi dari v1: <note>" on v2 with a link back', () => {
    const out = html({ version: 2, previous: { href: '/konten/a', version: 1, note: 'Ubah judul.' } });
    expect(out).toContain('Revisi dari v1: Ubah judul.');
    expect(out).toContain('href="/konten/a"');
    expect(out).toContain('Lihat v1');
  });
});
