// AI-19b: the HQ block of an assist agent (Asisten CS, Asisten Sales): is the gate open, and the NAMES of what is missing. Never a value.
import { assistMissing } from '@/lib/assist/switches';

export function AssistStatus() {
  const missing = assistMissing();
  return (
    <section className="mt-6 border-t border-ink pt-4" aria-label="Gerbang asisten">
      <h2 className="type-h2">Gerbang asisten</h2>
      {missing.length === 0 ? (
        <p className="mt-2">Semua saklar terisi. Asisten menyusun draf; manusia yang memeriksa dan mengirim.</p>
      ) : (
        <p className="mt-2">Yang belum diisi: {missing.join(', ')}.</p>
      )}
    </section>
  );
}
