import type { Metadata } from 'next';

import { DenseTable } from '@/components/cards';
import { Note } from '@/components/data-state';
import { LockIcon } from '@/components/icons';
import { prisma } from '@/lib/db';
import { keyState } from '@/lib/llm/keys';
import { KEY_SLOTS, type KeySlot } from '@/lib/llm/vendors';
import { longDate, wibClock, wibDate } from '@/lib/read/format';

import { Act, one, Submit } from '../../calon-mitra/ui';
import { llmPrimaryAction } from '../actions';
import { gate, openTeam, Result, TimFrame } from '../ui';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Kunci LLM' };

const NAME: Record<KeySlot, string> = { SUBSCRIPTION: 'Kredit langganan Claude', PAYG: 'Bayar per pakai' };
const when = (at: Date) => `${longDate(wibDate(at))}, ${wibClock(at)}`;

/** AI-LLM2: the two Anthropic keys (names only) and which one serves first. SUPER_ADMIN only. */
export default async function KunciLlmPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const q = (await searchParams) ?? {};
  const { access } = await openTeam('/tim-ai/kunci-llm');
  const stop = gate(access);
  if (stop || access.kind !== 'ok' || access.role !== 'SUPER_ADMIN') {
    return (
      <TimFrame>
        <div className="mt-4">
          {stop ?? (
            <Note title="Halaman ini hanya untuk SUPER_ADMIN." icon={<LockIcon />} look="border-dashed border-ink">
              Peran Anda tidak boleh melihat atau mengubah kunci LLM.
            </Note>
          )}
        </div>
      </TimFrame>
    );
  }
  const state = await keyState(prisma, process.env);
  return (
    <TimFrame>
      <h1 className="type-display mt-4">Kunci LLM</h1>
      <p className="mt-2 text-text-2">
        Anthropic dilayani dua kunci. Kunci utama dipakai lebih dulu; kalau kreditnya habis, panggilan diulang satu kali dengan kunci yang lain
        dan kunci yang habis diistirahatkan satu jam. Kunci tidak pernah ditampilkan di sini, hanya namanya.
      </p>
      <Result e={one(q.e)} ok={one(q.ok)} />
      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Terpasang</h2>
      <ul className="mt-2">
        {KEY_SLOTS.map((s) => (
          <li key={s}>
            {NAME[s]}: {state.installed[s] ? 'terpasang' : 'belum'}
          </li>
        ))}
      </ul>
      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Kunci utama</h2>
      <Act action={llmPrimaryAction}>
        {KEY_SLOTS.map((s) => (
          <label key={s} className="flex items-center gap-2">
            <input type="radio" name="utama" value={s} defaultChecked={state.primary === s} />
            {NAME[s]}
          </label>
        ))}
        <Submit>Simpan kunci utama</Submit>
      </Act>
      <h2 className="type-h2 mt-8 border-t border-ink pt-4">Keadaan sekarang</h2>
      <p className="mt-2">
        {state.resting
          ? `${NAME[state.resting.slot]} sedang istirahat karena kredit habis, sampai ${when(state.resting.until)}.`
          : 'Kedua kunci dipakai sesuai pilihan utama.'}
      </p>
      <h2 className="type-h2 mt-8 border-t border-ink pt-4">20 perpindahan terakhir</h2>
      {state.switches.length === 0 ? (
        <p className="mt-2 text-text-2">Belum pernah pindah kunci.</p>
      ) : (
        <DenseTable
          columns={[
            { key: 'at', label: 'Waktu' },
            { key: 'from', label: 'Dari' },
            { key: 'to', label: 'Ke' },
            { key: 'reason', label: 'Sebab' },
            { key: 'purpose', label: 'Keperluan' },
          ]}
          rows={state.switches.map((w) => ({
            id: w.id,
            cells: { at: when(w.at), from: NAME[w.from], to: NAME[w.to], reason: w.reason, purpose: w.purpose },
          }))}
        />
      )}
    </TimFrame>
  );
}
