# Quality hold depot: pemberitahuan staf

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Staf hydromart memulai atau mengakhiri quality hold sebuah depot. hydromart-digital mengirim event
`depot.quality_hold_changed` ke web AI. Web AI menyimpan status hold depot itu (hanya untuk dibaca,
web AI tidak bisa memulai atau mengakhiri hold), lalu meneruskan event ke workflow ini. Kalau n8n
sedang mati atau gagal, web AI mencoba lagi sampai berhasil.

## Penerima

Kepala depot, supervisor di atasnya, HQ Operasional, dan Marketing. hydromart-digital yang
menentukan siapa persisnya dan menulis pesannya. Tidak ada pesan ke pelanggan.

## Kanal

Setiap notifikasi ke staf dari n8n keluar lewat tiga kanal (aturan pemilik, 24 Nov 2026).
Ketiganya dikirim hydromart-digital sendiri; n8n hanya memanggil satu alamat notifikasinya.

- Lonceng + push: baris di lonceng aplikasi hydromart dan push ke HP penerima.
- Email: dari email hydromart ke alamat email akun penerima.
- WhatsApp: menunggu nomor dan template Meta. Begitu siap, ikut terkirim tanpa mengubah
  workflow ini.

## Template

Teks ditulis dan disimpan di hydromart-digital, bukan di n8n. n8n hanya mengirim id depot, status
(`ACTIVE` atau `ENDED`), dan waktu perubahannya. Alasan hold dan catatan staf tidak pernah keluar
dari hydromart-digital.

## Jadwal

Tidak terjadwal: berjalan sekali setiap hold dimulai atau berakhir. Kalau panggilan ke
hydromart-digital gagal (termasuk 503, atau saat ditolak karena akun mesin n8n belum punya hak
`qualityHoldNotify`), n8n mencoba lagi dua kali dengan jeda 5 detik; kalau masih gagal, web AI
mengulang hand-over sampai berhasil dan alarm workflow gagal berbunyi. Mengulang aman:
hydromart-digital menjawab `stale` untuk event yang lebih lama dari yang sudah diumumkan, jadi
tidak ada pemberitahuan ganda.

## Cek consent

Tidak perlu: penerimanya staf hydromart lewat aplikasi hydromart sendiri, dan event hanya membawa
id depot, status, dan waktu.
