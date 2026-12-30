# Agen AI: kabari atasan dan pengelola

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Event dari web AI: seorang agen dihentikan (satu agen atau "Hentikan semua agen"), plafon biayanya
tercapai, sebuah agen menandai sesuatu, atau naskah konten lulus semua pemeriksaan dan siap ditayangkan
orang, atau variasi iklan yang ditulis agen Iklan menunggu persetujuan (masing-masing paling banyak
sekali sehari). Web AI mencatat event berisi id agen, nama agen,
jenis kejadian dan peran atasan saja, lalu meneruskannya ke n8n. n8n tidak membaca atau membawa
angka, alasan, atau teks bebas.

## Penerima

Ditentukan hydromart-digital: pemegang hak aiTeamManage (Direksi dan SUPER_ADMIN), ditambah akun
aktif berperan atasan agen itu bila peran itu memegang aiTeamRead. Tidak ada staf depot.

## Kanal

Setiap notifikasi ke staf dari n8n keluar lewat tiga kanal (aturan pemilik, 24 Nov 2026).
Ketiganya dikirim hydromart-digital sendiri; n8n hanya memanggil satu alamat notifikasinya.

- Lonceng + push: baris di lonceng aplikasi hydromart dan push ke HP penerima.
- Email: dari email hydromart ke email HR penerima, atau email login bila belum ada.
- WhatsApp: menunggu nomor dan template Meta. Begitu siap, ikut terkirim tanpa mengubah
  workflow ini.

Setiap penerima bisa mematikan push dan email lewat saklar "Pemberitahuan agen AI" di /hq/profile;
baris di lonceng tetap ada.

## Template

Ditulis hydromart-digital, bukan n8n: misalnya "Semua agen AI dihentikan" atau nama agen dan jenis
kejadiannya, dengan tautan ke /tim-ai/<agen> di web AI (naskah siap tayang: ke /konten; variasi iklan menunggu persetujuan: ke /inbox). Tidak ada angka, alasan, atau nama orang.

## Jadwal

Tidak terjadwal: berjalan setiap kali web AI mencatat event. Kalau gagal, web AI terus mencoba lagi
(30 detik, 1, 2, 5, 10 menit, lalu tiap 15 menit) dan on-call diberi tahu pada percobaan ketiga.
Mengulang aman: hydromart-digital mencatat satu notifikasi per penerima per event.

## Cek consent

Tidak perlu: penerimanya staf hydromart lewat aplikasi hydromart sendiri, dan pesannya tidak
memuat data pribadi siapa pun.
