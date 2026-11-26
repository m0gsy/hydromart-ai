import { createHash } from 'node:crypto';

export const MAX_PDF_BYTES = 20 * 1024 * 1024;

/**
 * The SHA-256 of an uploaded prospectus PDF, computed on the server. The file itself is read into
 * memory only for this and is never stored. null when it is not a PDF (by its first bytes, not
 * its name) or is empty or too large.
 */
export async function hashPdf(file: Blob): Promise<string | null> {
  if (file.size === 0 || file.size > MAX_PDF_BYTES) return null;
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') return null;
  return createHash('sha256').update(bytes).digest('hex');
}
