// The read API for a scheduled job: the token n8n's machine account passes along, used only to read.
import { authConfig } from '@/lib/auth/config';
import { createReader, type Reader } from '@/lib/read/client';

export function readerFromToken(token: string | null): Reader | null {
  const cfg = authConfig();
  return token && cfg ? createReader({ apiUrl: cfg.apiUrl, token, account: 'n8n-machine' }) : null;
}
