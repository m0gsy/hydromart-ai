'use server';

// AI-20b: the writes of the Google Business set-up. Each goes through act() (session, then the person's access
// asked again) and hands the rule to src/lib/gbp/admin.ts. Nothing runs while GBP_ENABLED is blank.
import { redirect } from 'next/navigation';

import { prisma } from '@/lib/db';
import { loadLocations, retryPublication, setLocationActive, setPaused } from '@/lib/gbp/admin';
import { createGbpClient } from '@/lib/gbp/client';
import { gbpConfig } from '@/lib/gbp/config';
import { createTokenSource } from '@/lib/gbp/token';

import { act, ID, text } from '../klaim/act';

const off = (path: string): never => redirect(`${path}?e=NOT_READY`);

export async function loadLocationsAction() {
  const cfg = gbpConfig();
  if (!cfg.ready) return off('/konten');
  await act('/konten', '/konten', false, (_who, a) => loadLocations(prisma, a, createGbpClient({ tokens: createTokenSource(cfg), accountId: cfg.accountId })));
}
export async function setLocationActiveAction(form: FormData) {
  if (!gbpConfig().enabled) return off('/konten');
  await act('/konten', '/konten', false, (_who, a) => setLocationActive(prisma, a, text(form, 'id'), text(form, 'aktif') === 'ya'));
}
export async function setPausedAction(form: FormData) {
  if (!gbpConfig().enabled) return off('/konten');
  await act('/konten', '/konten', false, (who, a) => setPaused(prisma, who, a, text(form, 'jeda') === 'ya'));
}
export async function retryPublicationAction(form: FormData) {
  const id = text(form, 'id');
  const path = ID.test(id) ? `/konten/${id}` : '/konten';
  if (!gbpConfig().enabled) return off(path);
  await act(path, '/konten', false, (_who, a) => retryPublication(prisma, a, id, text(form, 'pub'), text(form, 'sudah') === 'ya'));
}
