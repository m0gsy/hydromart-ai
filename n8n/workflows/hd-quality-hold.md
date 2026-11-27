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

Setiap penerima bisa mematikan push dan email lewat saklar "Perawatan alat jatuh tempo" di
/hq/profile (satu saklar untuk perawatan alat, izin, uji lab, dan quality hold; menyala sejak
awal); baris di lonceng tetap ada.

## Template

Teks ditulis dan disimpan di hydromart-digital, bukan di n8n. n8n hanya mengirim id depot, status
(`ACTIVE` atau `ENDED`), dan waktu perubahannya. Alasan hold dan catatan staf tidak pernah keluar
dari hydromart-digital.

## Jadwal

Tidak terjadwal: berjalan sekali setiap hold dimulai atau berakhir. Selesai (workflow berhasil) kalau hydromart-digital menjawab 2xx atau 400. 400 berarti akhir hold
yang sudah lebih dari 24 jam (misalnya setelah n8n mati lama): mengulang tidak akan menolong.
Jawaban 200 `stale` berarti status itu tidak cocok dengan keadaan sekarang di hydromart-digital;
tidak ada pemberitahuan ganda. Jawaban lain (401, 403, 429, 5xx, atau jaringan putus, termasuk saat
akun mesin n8n belum punya hak `qualityHoldNotify`) dianggap gagal: n8n mencoba lagi dua kali
dengan jeda 5 detik untuk gangguan jaringan, lalu workflow berhenti dengan error dan alarm
workflow gagal berbunyi. Web AI lalu mengulang hand-over sampai berhasil, jadi 5xx diulang oleh web AI.

## Cek consent

Tidak perlu: penerimanya staf hydromart lewat aplikasi hydromart sendiri, dan event hanya membawa
id depot, status, dan waktu.
