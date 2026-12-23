/**
 * Every Indonesian text number 2 sends, as a constant, so the owner can read the exact words
 * (copy.test.ts snapshots them). No emoji, no price, no promise.
 */
export const ROOT_MENU =
  'Halo, ini layanan WhatsApp Hydromart. Balas dengan angka:\n1. Pesan galon\n2. Cek status pesanan\n3. Jam buka dan lokasi depot\n4. Bicara dengan tim CS\n5. Berhenti menerima promo dan pesan CS\nKetik MENU kapan saja untuk kembali ke sini.';

export const COPY = {
  rootMenu: ROOT_MENU,
  notUnderstood: `Maaf, aku belum paham. Balas angka 1 sampai 5, ya.\n${ROOT_MENU}`,
  secondStrike: 'Atau ketik 4 untuk bicara dengan CS.',
  orderHeader: 'Pesanan di nomor ini:',
  orderTail: 'Ketik MENU untuk kembali.',
  orderEmpty: 'Kami tidak menemukan pesanan di nomor ini. Kalau kamu memesan dengan nomor lain, balas 4 untuk bicara dengan CS.',
  orderError: 'Status pesanan belum bisa dicek sekarang. Coba lagi beberapa menit lagi atau balas 4 untuk CS.',
  depotAsk: 'Tulis nama kota atau kecamatanmu.',
  depotError: 'Daftar depot belum bisa dibuka sekarang. Coba lagi beberapa menit lagi atau balas 4 untuk CS.',
  depotHoursUnknown: 'Jam buka: lihat di aplikasi Hydromart',
  handoffInHours: 'Kami hubungkan ke tim CS. Mohon tunggu, kami balas secepatnya. Kamu bisa langsung tulis pertanyaanmu di sini.',
  handoffOutsideHours: 'Pesanmu sudah kami terima. Tim kami membalas di jam kerja.',
  handoffAlready: 'Kamu sudah dalam antrean CS.',
  stopped: 'Kamu tidak akan menerima pesan promo atau pemberitahuan dari Hydromart lagi. Kalau butuh bantuan, kamu tetap bisa menulis di sini.',
  // Menu 5 stops number 2's own messages only: HD reads the forwarded word, and "5" is not STOP to it, so order
  // notifications the customer connected in the app keep coming until they type STOP (which both systems read).
  stoppedMenu: 'Kamu tidak akan menerima pesan promo atau pesan susulan dari tim CS lagi. Kalau kamu menyambungkan WhatsApp di aplikasi Hydromart, pemberitahuan pesanan tetap dikirim; balas STOP untuk menghentikannya juga. Kalau butuh bantuan, kamu tetap bisa menulis di sini.',
  resumed: 'Oke, kamu akan menerima pemberitahuan Hydromart lagi.',
  unsupported: 'Kami baru bisa membaca pesan teks. Ketik MENU atau pilih 4 untuk CS.',
  tooMany: 'Terlalu banyak pesan. Balas 4 untuk bicara dengan CS.',
  csClosed: 'Percakapan ini kami tutup. Tulis lagi kapan saja kalau butuh bantuan.',
} as const;

/** Where a depot search found nothing: the cities that exist. */
export const depotNone = (cities: readonly string[]): string => `Belum ada depot dengan nama itu. Kota yang kami layani: ${cities.join(', ')}.`;

/** Six fixed replies for CS to fill the box with. Never edited at runtime, never composed from a name or number. */
export const CANNED = [
  'Terima kasih sudah menghubungi Hydromart. Boleh kami tahu nomor pesananmu?',
  'Kami cek dulu ya, mohon tunggu sebentar.',
  'Mohon maaf atas ketidaknyamanannya. Kami bantu tindak lanjuti.',
  'Pesananmu sedang kami proses.',
  'Untuk perubahan jadwal atau alamat, silakan lewat aplikasi Hydromart atau kasir depot.',
  'Ada lagi yang bisa kami bantu?',
] as const;

export const capWarning = (category: string, pct: number, used: number, cap: number, number = 2): string =>
  `WhatsApp nomor ${number}: ${category} sudah ${pct}% dari batas bulan ini (${used}/${cap}).`;
export const capReached = (category: string, number = 2): string =>
  `WhatsApp nomor ${number}: batas ${category} bulan ini tercapai. Pengiriman berhenti; pesan masuk tetap tersimpan.`;
