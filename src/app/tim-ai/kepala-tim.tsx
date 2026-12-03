// AK-9b: "Pertanyaan untuk agen Kepala Tim" in the briefing's "Info lainnya". Closed until LLM_ROUTES routes `assistant:kepala-tim`
// and the assistant has its own cap row (it fails closed, like the role assistants). When open it only shows the form: asking is a
// POST (kepala-tim-action.ts), never a page load, so nothing is spent by opening or prefetching a link.
import { KT_CHIPS } from '@/lib/assist/kepala-tim';

import { ktGateNow } from './kt-gate';
import { KtAsk } from './kt-ask';
import { TQ } from './questions';
import type { InfoRow } from './views';

export async function KepalaTimInfo(p: { manage: boolean; now: number }): Promise<InfoRow> {
  const key = 'kepala-tim';
  const gate = await ktGateNow(p.now);
  if (gate !== 'READY') {
    const why = gate === 'OFF' ? ' Aktif setelah LLM_ROUTES memuat assistant:kepala-tim.' : ' Isi plafon bulanan assistant:kepala-tim lebih dulu; tanpa plafon asisten ini tidak berjalan.';
    return { key, question: TQ.askKt, chip: gate === 'OFF' ? 'Belum aktif' : 'Belum aktif: plafon belum diisi', text: `Tanya jawab dengan Kepala Tim belum aktif. Angka di briefing ini tetap bisa dipakai.${p.manage ? why : ''}` };
  }
  return { key, question: TQ.askKt, chip: 'Aktif', text: 'Pilih satu pertanyaan. Kepala Tim hanya menjawab dari angka briefing ini.', children: <KtAsk chips={KT_CHIPS} /> };
}
