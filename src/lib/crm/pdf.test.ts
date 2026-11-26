import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashPdf, MAX_PDF_BYTES } from './pdf';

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
