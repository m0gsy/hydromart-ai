// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ContentFields } from './ui';

// AI-18b: the form of a post says what an edit does to a video's storyboard and clips, only while clips exist (VIDEO_RENDER_ENABLED).
const show = (format?: string) => {
  document.body.innerHTML = renderToStaticMarkup(<ContentFields v={format ? { format } : undefined} claims={[]} />);
  return document.body.textContent ?? '';
};
const NOTE = 'Klip tetap terpasang di frame yang teks dan waktunya tidak berubah; di frame lain klip terlepas dan perlu dipasang lagi.';

afterEach(() => vi.unstubAllEnvs());

describe('ContentFields', () => {
  it('keeps the old words while VIDEO_RENDER_ENABLED is blank', () => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    const text = show('VIDEO');
    expect(text).toContain('Video direkam dan diunggah sendiri oleh tim; tidak ada berkas video di sini.');
    expect(text).not.toContain('menyusun ulang frame');
  });

  it('says where the clips go, and what an edit does to them, on a video with VIDEO_RENDER_ENABLED', () => {
    vi.stubEnv('VIDEO_ENABLED', 'true');
    vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
    const text = show('VIDEO');
    expect(text).toContain('Klip depot dipasang per frame di halaman storyboard.');
    expect(text).toContain(NOTE);
    expect(show('POSTINGAN')).not.toContain(NOTE);
    expect(show()).not.toContain(NOTE);
  });

  it('shows no video part at all while VIDEO_ENABLED is blank, even with VIDEO_RENDER_ENABLED set', () => {
    vi.stubEnv('VIDEO_RENDER_ENABLED', 'true');
    const text = show('VIDEO');
    expect(text).not.toContain('Detail video');
    expect(text).not.toContain(NOTE);
  });
});
