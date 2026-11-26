# Pindai kas agen Keuangan

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap pagi pukul 06.30 WIB n8n meminta web AI agar agen Keuangan memindai
hari-hari yang sudah tutup. Agen hanya membaca (metrik U-04, U-05, U-02 per depot dari API baca
hydromart-digital dan catatan biaya agen sendiri) dan hanya menulis tanda di web AI; tidak ada
alat untuk memindahkan uang. Web AI membaca dengan akun mesinnya sendiri (hanya baca); n8n tidak
membawa kredensial hydromart dan tidak ada angka yang lewat n8n. Selama akun mesin web AI belum
terpasang, pemindaian dilewati (jawaban 200 "skipped") tanpa alarm; pengecekan plafon agen tetap
jalan. Pemberitahuan plafon tercapai juga dipicu dari workflow ini.

## Penerima

Bila ada tanda baru, workflow "Agen AI: kabari atasan dan pengelola" memberi tahu Direksi,
SUPER_ADMIN dan peran atasan agen Keuangan. Tanda ditinjau di /tim-ai/keuangan dan hanya
manusia yang menutupnya.

## Kanal

Tidak ada dari workflow ini. Pemberitahuan tanda keluar lewat workflow "Agen AI: kabari atasan
dan pengelola" (lonceng, push, email; WhatsApp menyusul).

## Template

Aturan di kode: selisih kas pada paling sedikit 3 dari 14 hari tertutup, atau satu selisih di atas
Rp50.000; pembayaran menunggu 8 hari atau lebih di atas batas; biaya agen melaju di atas jatah
bulan berjalan. Batasnya diubah pemegang aiTeamManage di /tim-ai/keuangan. Tanda hanya memuat id depot, aturan, periode dan tingkat: tidak ada angka, nama atau teks bebas, dan berlabel "bukan keputusan". Pembayaran dan tagihan mitra
lewat jatuh tempo belum dicek karena angkanya belum ada.

## Jadwal

Setiap hari pukul 06.30 WIB. Pemindaian satu kali jalan, tanpa percobaan ulang (batas 90 detik), supaya pemindaian yang
masih berjalan tidak dijalankan dua kali; kalau gagal (termasuk saat semua metrik uang tidak terbaca)
alarm workflow gagal berbunyi. Agen Keuangan yang sedang dihentikan tidak memindai: jawabannya 200 "skipped".
Mengulang di hari yang sama aman: tanda yang sama tidak dibuat dua kali. Web AI menolak hari
selain hari ini (WIB).

Batasnya: kalau n8n sedang mati atau dimulai ulang tepat pada jamnya (misalnya saat deploy), n8n
tidak menyusulkan jadwal yang terlewat dan tidak ada alarm, karena tidak ada run yang gagal.
Untuk menjalankannya, jalankan workflow ini sekali dari editor n8n pada hari yang sama.

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra atau pelanggan, dan data yang dibaca adalah angka uang
tanpa data orang.
