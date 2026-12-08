/**
 * Number 2 is shared with HD's number 1: Meta has one callback, so every delivery that is ours is
 * passed on to HD unchanged. The RAW bytes and Meta's own signature header go through, so HD
 * verifies it with the same app secret. The URL comes from WA2_HD_FORWARD_URL only. Logs carry a
 * status code or an error name, never the body, a number or a text.
 */
export async function forwardToHd(url: string, raw: Buffer, signature: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
      body: new Uint8Array(raw),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    await res.body?.cancel().catch(() => undefined); // free the connection; HD's answer body is not needed
    if (!res.ok) console.error('wa forward: HD answered', res.status);
    return res.ok;
  } catch (error) {
    console.error('wa forward: failed', (error as Error)?.name);
    return false;
  }
}
