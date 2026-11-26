import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { hashPdf, MAX_PDF_BYTES } from './pdf';

describe('the server action body limit', () => {
  it('stays above the largest prospectus, so a 20 MB file reaches hashPdf', () => {
    const config = readFileSync(new URL('../../../next.config.ts', import.meta.url), 'utf8');
    const mb = Number(/bodySizeLimit: '([0-9]+)mb'/.exec(config)?.[1]);
    expect(mb * 1024 * 1024).toBeGreaterThan(MAX_PDF_BYTES);
  });
});

describe('hashPdf', () => {
  it('hashes the bytes of a PDF with sha256', async () => {
    const body = '%PDF-1.7 prospektus';
    expect(await hashPdf(new Blob([body]))).toBe(createHash('sha256').update(body).digest('hex'));
  });
  it('refuses what is not a PDF, is empty or is too large', async () => {
    expect(await hashPdf(new Blob(['MZ not a pdf']))).toBeNull();
    expect(await hashPdf(new Blob([]))).toBeNull();
    expect(await hashPdf(new Blob([new Uint8Array(MAX_PDF_BYTES + 1)]))).toBeNull();
  });
});
