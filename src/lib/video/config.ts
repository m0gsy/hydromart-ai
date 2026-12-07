// AI-18: the switch of the video feature. Blank VIDEO_ENABLED (or anything but true/1) is the hard off:
// the VIDEO format and YOUTUBE channel are refused, /video is 404.
export const videoEnabled = (env: Record<string, string | undefined> = process.env): boolean => ['true', '1'].includes((env.VIDEO_ENABLED ?? '').trim().toLowerCase());

// AI-18b: the switch of making real videos in the app (clips, narration, "Buat video"). Read like VIDEO_ENABLED, and only on
// while VIDEO_ENABLED is on too: blank VIDEO_RENDER_ENABLED brings back the old flow of links only.
export const renderEnabled = (env: Record<string, string | undefined> = process.env): boolean =>
  videoEnabled(env) && ['true', '1'].includes((env.VIDEO_RENDER_ENABLED ?? '').trim().toLowerCase());

/** The sites a video may be published on; the address pasted at "Tandai sudah diunggah" must be https on one of them. */
const HOSTS = ['youtube.com', 'youtu.be', 'tiktok.com', 'instagram.com', 'facebook.com'];
export function videoUrlOk(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && HOSTS.some((h) => u.hostname === h || u.hostname.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

export const ASPECTS = ['VERTICAL', 'WIDE', 'SQUARE'] as const;
export const ASPECT_TEXT: Record<string, string> = { VERTICAL: '9:16 (tegak)', WIDE: '16:9 (lebar)', SQUARE: '1:1 (kotak)' };

/** The two ready links of a video: the lead form with its code, and the WhatsApp number 3 with the code in the first message. */
export function videoLinks(code: string, env: Record<string, string | undefined> = process.env): { form: string | null; whatsapp: string | null } {
  const base = (env.AI_WEB_URL ?? '').trim().replace(/\/+$/, '');
  const wa = (env.WA3_PUBLIC_E164 ?? '').trim().replace(/^\+/, '');
  return {
    form: base ? `${base}/daftar-mitra?src=${code}` : null,
    whatsapp: /^[0-9]{8,15}$/.test(wa) ? `https://wa.me/${wa}?text=${encodeURIComponent(`Halo, saya tertarik jadi calon mitra Hydromart. Kode: ${code}`).replace(/%20/g, '+')}` : null,
  };
}

/** The tracking code is random (6 characters, unique): on the rare unique-violation, run the write once more, which draws a new code. */
export async function retryOnCodeClash<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if ((e as { code?: string }).code !== 'P2002') throw e;
    return run();
  }
}
