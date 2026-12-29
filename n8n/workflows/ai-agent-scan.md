# Pemeriksaan pagi agen AI

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap pagi pukul 06.40 WIB n8n meminta web AI menjalankan pemeriksaan pagi tujuh agen yang bekerja
menurut aturan tetap, tanpa model AI.

- Stok Depot, Kepatuhan, dan SDM dan Operasional membaca angka semua depot dari API baca hydromart-digital (stok, uji air,
  hold mutu, masa berlaku izin, kunjungan supervisor, tindak lanjut temuan, persentase kehadiran bulan yang sudah tutup) dan
  hanya menulis tanda di web AI.
- Penerima Lead, Tindak Lanjut, Penjadwal Konsultasi dan Layanan Pelanggan bekerja sepanjang hari di web AI. Pagi ini hanya
  menghitung pekerjaan kemarin dari catatan web AI sendiri, supaya log kerjanya terlihat di /tim-ai.

Web AI membaca dengan akun mesinnya sendiri (hanya baca, setiap pembacaan tercatat di hydromart-digital). n8n tidak membawa
kredensial hydromart dan tidak ada angka yang lewat n8n.

## Penerima

Bila ada tanda baru, workflow "Agen AI: kabari atasan dan pengelola" memberi tahu Direksi, SUPER_ADMIN dan peran atasan agen
itu, paling banyak sekali sehari per agen. Tanda ditinjau di /tim-ai/stok-depot, /tim-ai/kepatuhan dan /tim-ai/sdm-ops, dan
hanya manusia yang menutupnya.

## Kanal

Tidak ada dari workflow ini. Pemberitahuan tanda keluar lewat workflow "Agen AI: kabari atasan dan pengelola" (lonceng, push,
email; WhatsApp menyusul).

## Template

Aturan di kode (src/lib/agents/ops/rules.ts): stok habis atau di bawah batas minimum; uji air terakhir gagal atau lewat jatuh
tempo; hold mutu 7 hari atau lebih; izin lewat masa berlaku atau habis dalam 30 hari; tindak lanjut temuan lewat tenggat;
kunjungan supervisor terakhir lebih dari 30 hari lalu; kehadiran sebulan di bawah 90%. Catatan yang belum pernah diisi (uji air,
izin, kunjungan) menjadi satu tanda sebulan untuk semua depot. Tanda hanya memuat id depot, aturan, hari atau bulan, tingkat dan
jumlah depot: tidak ada nama atau teks bebas, dan berlabel "bukan keputusan".

## Jadwal

Setiap hari pukul 06.40 WIB, satu kali jalan tanpa percobaan ulang (batas 90 detik). Tiap agen berdiri sendiri: kalau satu gagal,
yang lain tetap selesai, log kerja agen itu mencatat gagal, dan alarm workflow gagal berbunyi. Agen yang sedang dihentikan
dilewati. Mengulang di hari yang sama aman: agen yang sudah selesai dilewati dan tanda yang sama tidak dibuat dua kali. Web AI
menolak hari selain hari ini (WIB).

Batasnya: kalau n8n sedang mati atau dimulai ulang tepat pada jamnya (misalnya saat deploy), n8n tidak menyusulkan jadwal yang
terlewat dan tidak ada alarm. Untuk menjalankannya, jalankan workflow ini sekali dari editor n8n pada hari yang sama.

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra atau pelanggan, dan data yang dibaca adalah angka tanpa data orang.
