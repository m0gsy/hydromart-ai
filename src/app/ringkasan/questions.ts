// AK-4a: every question and caption of the Ringkasan and Depot screens, once. The views, the card builders, the live
// blocks and the kit's samples all read them here, so the live page and the design cannot drift apart in words.
export const Q = {
  page: 'Ringkasan jaringan depot',
  decide: 'Apa yang perlu Anda putuskan?',
  decideCaption: 'Paling banyak 3, urut dari yang paling mendesak.',
  decideDepot: 'Apa yang perlu Anda putuskan untuk depot ini?',
  followUp: 'Apa yang perlu ditindaklanjuti?',
  today: (clock: string) => `Bagaimana penjualan hari ini sampai ${clock}?`,
  targets: 'Apakah depot mencapai target kemarin?',
  targetsDepot: 'Apakah depot ini mencapai target kemarin?',
  targetsCaption: (day: string) => `${day}. Target harian = target bulanan dibagi jumlah hari bulan itu.`,
  omzet: 'Apakah omzet kemarin mencapai target?',
  pesanan: 'Berapa pesanan kemarin?',
  galon: 'Berapa galon terisi kemarin?',
  pelanggan: 'Berapa pelanggan baru bulan lalu?',
  kas: 'Apakah kas tunai kemarin sudah disetor penuh?',
  kasDepot: 'Apakah kas kemarin disetor penuh?',
  rank: 'Depot mana yang di atas dan di bawah target?',
  rankDepot: 'Di mana posisi depot ini di jaringan?',
  ask: 'Apa jawaban AI untuk pertanyaan Anda?',
  askDepot: 'Apa jawaban AI tentang depot ini?',
} as const;
