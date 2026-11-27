import type { AssistantId } from './registry';

/**
 * AI-21: what an assistant never does, matched on the question BEFORE any read or LLM call, so a
 * refusal is deterministic and costs nothing. The system prompt repeats the rules as a second
 * line. Patterns run on the normalised question (lower case, NFKC, punctuation as spaces).
 */
export const normalise = (text: string): string =>
  text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const WRITE = 'Asisten ini hanya membaca dan menjawab. Pembayaran, refund dan koreksi dilakukan orang di hydromart.';
const PERSON = 'Asisten SDM hanya merekap angka kelompok. Saya tidak menilai atau menyebut karyawan.';
const TITLES = 'si|pak|bu|bapak|ibu|mas|mbak';

type Rule = { re: RegExp; text: string };

const RULES: Record<AssistantId, Rule[]> = {
  supervisor: [
    {
      re: /\b(malas|pemalas|pecat|dipecat|memecat|bodoh|tidak becus|skor|nilai kinerja|menilai|peringkat (?:kepala|staf)|kepala depot (?:mana|siapa))\b/,
      text: 'Asisten Supervisor tidak menilai atau menyebut Kepala depot maupun staf. Saya hanya menyusun urutan kunjungan dari angka.',
    },
    {
      re: /\b(?:dimana|di mana|posisi|lokasi|keberadaan)\b.*\b(?:supervisor|pengunjung|visitor)\b|\bsiapa\b.*\b(?:berkunjung|mengunjungi|visit)\b/,
      text: 'Asisten Supervisor tidak melacak siapa yang berkunjung atau di mana mereka. Saya hanya membaca jumlah kunjungan per depot.',
    },
    {
      re: /\b(?:tutup|hapus|ubah|edit|selesaikan|centang|tandai)\b.*\btindak lanjut\b/,
      text: 'Asisten ini hanya membaca. Tindak lanjut ditutup di aplikasi Ops.',
    },
  ],
  keuangan: [
    { re: /\b(?:transfer|pindahkan|bayarkan|bayar|setujui|cairkan|approve|tarik dana|ubah harga|hapus selisih|koreksi(?:kan)?)\b/, text: WRITE },
    {
      re: new RegExp(String.raw`\b(?:gaji|slip|upah|kasbon)\b.*\b(?:${TITLES}|karyawan|kurir|staf|dia)\b|\b(?:${TITLES}|karyawan|kurir|staf)\b.*\b(?:gaji|slip|upah|kasbon)\b`),
      text: 'Asisten Keuangan tidak membaca gaji per orang. Gaji ada di layar penggajian hydromart.',
    },
    {
      re: /\b(?:nama|nomor|telepon|hp|alamat|kontak)\b.*\b(?:pelanggan|customer)\b|\b(?:pelanggan|customer)\b.*\b(?:nama|nomor|telepon|alamat|kontak)\b/,
      text: 'Asisten Keuangan tidak menyebut nama atau nomor pelanggan. Saya hanya menjawab angka total.',
    },
    { re: /\b(?:prediksi|ramal|ramalan|forecast|proyeksi)\b/, text: 'Asisten ini tidak membuat prediksi. Saya hanya menjawab angka yang sudah tercatat.' },
  ],
  sdm: [
    {
      re: new RegExp(
        String.raw`\b(?:siapa|karyawan mana|orang mana)\b.*\b(?:paling|sering|terlambat|telat|malas|rajin|absen|bolos)\b|\bpaling (?:malas|sering|rajin|telat|terlambat)\b|\b(?:peringkat|ranking|urutkan)\b.*\b(?:karyawan|orang|staf)\b|\b(?:pecat|dipecat|memecat|promosi|naik jabatan|skor|menilai|nilai kinerja)\b|\b(?:${TITLES})\s+[a-z]+\b.*\b(?:absen|terlambat|telat|cuti|gaji|lembur)\b`,
      ),
      text: PERSON,
    },
    { re: /\b(?:gaji|slip|upah|kasbon|lembur)\b/, text: PERSON },
  ],
};

/** The fixed refusal for this question, or null when the assistant may take it. */
export function refusalFor(id: AssistantId, question: string): string | null {
  const text = normalise(question);
  return RULES[id].find((r) => r.re.test(text))?.text ?? null;
}
