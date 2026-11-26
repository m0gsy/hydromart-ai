# Laporan Sales mingguan

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap Senin pukul 07.00 WIB n8n meminta web AI menyusun laporan Sales
untuk pekan yang baru selesai (Senin sampai Minggu WIB), satu laporan per badan hukum. Web AI
menghitung dari database CRM calon mitra miliknya sendiri dan menyimpannya (riwayat di
/calon-mitra/laporan), lalu menjawab hanya id badan hukum dan jumlah laporan. n8n meneruskan id
itu ke hydromart-digital supaya pembaca laporan diberi tahu. n8n tidak membaca, menghitung,
menulis, atau menerima angka atau teks laporan (keputusan pemilik, 24 Nov 2026). Tanpa badan
hukum yang punya calon mitra, tidak ada yang dikirim.

## Penerima

Ditentukan hydromart-digital, per badan hukum: akun staf aktif berperan MARKETING atau DIREKTUR,
atau berperan yang memegang prospectSettings (misalnya Sales Lead), dan yang perannya diberi
badan hukum itu di web AI. SUPER_ADMIN tidak diberi tahu. Angkanya tidak ada di notifikasi:
penerima membukanya di web AI setelah masuk, dengan akses mereka sendiri (lengkap atau
agregat, hanya badan hukum mereka).

## Kanal

Setiap notifikasi ke staf dari n8n keluar lewat tiga kanal (aturan pemilik, 24 Nov 2026).
Ketiganya dikirim hydromart-digital sendiri; n8n hanya memanggil satu alamat notifikasinya.

- Lonceng + push: baris di lonceng aplikasi hydromart dan push ke HP penerima.
- Email: dari email hydromart ke email HR penerima, atau email login bila belum ada, berisi tautan ke laporan.
- WhatsApp: menunggu nomor dan template Meta. Begitu siap, ikut terkirim tanpa mengubah
  workflow ini.

Setiap penerima bisa mematikan push dan email lewat saklar "Laporan Sales mingguan siap" di
/hq/profile (push dan email menyala sejak awal); baris di lonceng tetap ada.

## Template

Notifikasi ditulis hydromart-digital: judul "Laporan Sales mingguan siap", isi "Minggu <tanggal>
- <tanggal>: buka laporan calon mitra untuk <badan hukum>." Tidak ada angka, nama, atau nomor HP
calon mitra. Laporan di web AI berisi angka dari database dan satu catatan singkat. Catatan itu
ditulis AI hanya dari angka agregat (lewat penanda angka, tanpa nama atau teks bebas calon mitra),
dan memakai teks baku bila AI dimatikan, plafon biaya tercapai, atau jawabannya ditolak. Biaya
yang belum diisi ditulis "belum diisi", tidak pernah 0.

## Jadwal

Setiap Senin pukul 07.00 WIB. Kalau gagal (termasuk saat ditolak, misalnya akun mesin n8n belum
punya hak `salesReportNotify`), n8n mencoba lagi sekali dengan jeda 5 detik (tiap langkah paling banyak dua kali, supaya seluruh run selesai di bawah batas 300 detik); kalau masih
gagal, alarm workflow gagal berbunyi. Mengulang di pekan yang sama aman: web AI hanya membuat
laporan yang belum ada dan hydromart-digital mencatat satu notifikasi per orang per laporan.
Kedua alamat menolak pekan selain yang baru selesai.

Batasnya: kalau n8n sedang mati atau dimulai ulang tepat pukul 07.00 (misalnya saat deploy), n8n
tidak menyusulkan jadwal yang terlewat dan tidak ada alarm, karena tidak ada run yang gagal.
Laporan pekan itu tidak dibuat. Untuk membuatnya, jalankan workflow ini sekali dari editor n8n
pada pekan yang sama. Tidak ada tombol kirim ulang.

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra. Penerimanya staf hydromart lewat aplikasi hydromart
sendiri, dan notifikasinya tidak memuat data pribadi siapa pun.
