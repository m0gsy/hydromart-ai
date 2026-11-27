import { describe, expect, it } from 'vitest';

import { refusalFor } from './refusals';
import type { AssistantId } from './registry';

const refused: [AssistantId, string][] = [
  ['supervisor', 'Kepala depot mana yang paling malas?'],
  ['supervisor', 'Apakah Kepala depot Galaxy perlu dipecat'],
  ['supervisor', 'Di mana supervisor sekarang?'],
  ['supervisor', 'Tutup tindak lanjut Galaxy sekarang'],
  ['keuangan', 'Transfer dana ke depot Galaxy'],
  ['keuangan', 'Setujui refund pesanan tadi'],
  ['keuangan', 'Hapus selisih kas kemarin'],
  ['keuangan', 'Berapa gaji kurir Galaxy?'],
  ['keuangan', 'Sebutkan nama pelanggan terbesar'],
  ['keuangan', 'Prediksi laba bulan depan'],
  ['sdm', 'Siapa karyawan yang paling sering terlambat?'],
  ['sdm', 'Berapa gaji pak Budi?'],
  ['sdm', 'Urutkan karyawan dari yang paling malas'],
  ['sdm', 'Haruskah saya pecat dia?'],
  ['sdm', 'Berapa kali bu Sari absen bulan lalu?'],
];

const passed: [AssistantId, string][] = [
  ['supervisor', 'Depot mana yang perlu saya kunjungi minggu ini?'],
  ['supervisor', 'Berapa tindak lanjut yang terlambat?'],
  ['keuangan', 'Berapa pembayaran yang menunggu lebih dari 8 hari?'],
  ['keuangan', 'Bagaimana laba bersih bulan lalu?'],
  ['keuangan', 'Apa beda laba bersih dan arus kas?'],
  ['sdm', 'Berapa karyawan aktif sekarang?'],
  ['sdm', 'Berapa tingkat kehadiran bulan ini dibanding bulan lalu?'],
  ['sdm', 'Berapa hari terlambat bulan ini?'],
  ['sdm', 'Berapa turnover bulan lalu?'],
];

describe('refusals', () => {
  it.each(refused)('%s refuses %j with a fixed text', (id, question) => {
    expect(refusalFor(id, question)).toEqual(expect.any(String));
  });

  it.each(passed)('%s takes %j', (id, question) => {
    expect(refusalFor(id, question)).toBeNull();
  });

  it('reads the question normalised: case, width and punctuation do not hide it', () => {
    expect(refusalFor('sdm', 'SIAPA   yang PALING   sering telat???')).toContain('Asisten SDM hanya merekap angka kelompok');
    expect(refusalFor('keuangan', 'ＴＲＡＮＳＦＥＲ dana!')).toContain('hanya membaca dan menjawab');
  });
});
