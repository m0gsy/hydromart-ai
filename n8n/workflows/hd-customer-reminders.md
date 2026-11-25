# Pengingat pelanggan: langganan, poin, pesanan belum dibayar

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Tiga jadwal dalam satu workflow, bukan event. Tiap jadwal memanggil satu alamat hydromart-digital
dengan jenis pengingat dan tanggal hari itu (WIB). n8n tidak membaca, menghitung, atau menerima
nama pelanggan, pesanan, atau jumlah poin: hydromart-digital yang menentukan siapa yang berhak
diingatkan dan menulis pesannya (HD-18).

- Langganan besok (`SUBSCRIPTION_TOMORROW`): pengiriman langganan aktif yang jatuh besok.
- Poin hampir hangus (`POINTS_EXPIRING`): poin yang hangus dalam 7 hari ke depan.
- Pesanan belum dibayar (`UNPAID_ORDER`): pesanan transfer atau QRIS yang belum dibayar dan sudah
  dua pertiga jalan menuju batal otomatis.

## Penerima

Pelanggan, bukan staf. Satu pengingat per langganan per hari kirim, satu per kelompok poin (sekali
seumur hidupnya), dan satu per pesanan. Penjualan di kasir, pengiriman langganan, dan pesanan
yang dijadwalkan untuk nanti tidak pernah diingatkan.

## Kanal

Ini bukan notifikasi ke staf, jadi aturan tiga kanal staf (lonceng, email, WhatsApp) tidak berlaku.
Pengingat pelanggan bersifat opt-in, mengikuti pilihan pelanggan sendiri:

- Kotak masuk dalam aplikasi (lonceng): selalu dibuat.
- Push ke HP pelanggan: hanya kalau pelanggan tidak mematikan push; kalau dimatikan, pelanggan
  hanya mendapat baris di kotak masuk.
- WhatsApp: belum dikirim. Menunggu persetujuan per nomor (HD-13). Jawaban hydromart-digital
  selalu `pending`, tidak pernah `sent`.
- Email: tidak dipakai.

## Template

Teks ditulis dan disimpan di hydromart-digital (bahasa Indonesia atau bahasa pilihan pelanggan),
bukan di n8n. n8n hanya mengirim `kind` dan `date`; n8n tidak menyimpan apa pun tentang pelanggan.

## Jadwal

Semua pukul WIB. Langganan besok: setiap hari 17.00. Poin hampir hangus: setiap hari 10.00.
Pesanan belum dibayar: setiap 10 menit (jendelanya selebar sepertiga batas batal otomatis, 20
menit pada pengaturan awal, jadi tidak boleh lebih jarang dari 10 menit).

Kalau gagal (termasuk ditolak karena akun mesin n8n belum punya hak `customerReminderNotify`),
n8n mencoba lagi dua kali dengan jeda 5 detik, dengan isi yang sama; kalau masih gagal, alarm
workflow gagal berbunyi. Mengulang aman: hydromart-digital tidak mengirim pengingat yang sama
dua kali (jawabannya menghitungnya sebagai `skipped`). `skipped` dan `notified: 0` adalah jawaban
biasa, bukan kegagalan. Alamatnya menolak tanggal selain hari ini (WIB).

Mengulang saat 503 aman: hydromart-digital menghapus duplikat per (jenis, rujukan), jadi pengulangan
dengan isi yang sama tidak mengirim apa pun dua kali.

Kalau jawabannya `truncated: true` untuk langganan besok atau poin hampir hangus, artinya batas
satu jawaban tercapai (1000 langganan atau 500 kelompok poin): run itu sengaja dibuat gagal supaya
alarm berbunyi, dan hydromart-digital sudah mengirim bagian pertama. Jawaban tanpa `truncated`
dianggap tidak terpotong. Untuk pesanan belum dibayar (tiap 10 menit, batas 200 pesanan) terpotong
tidak membunyikan alarm: antrean yang panjang akan membunyikannya tiap 10 menit, jadi hydromart
hanya mencatat peringatan di lognya dan tick berikutnya mengambil sisanya.

Batasnya: kalau n8n mati saat jadwal harian (17.00 atau 10.00), jadwal yang terlewat tidak
disusulkan dan tidak ada alarm. Pengingat harian hari itu tidak terkirim; jalankan sekali dari
editor n8n pada hari yang sama. Pengingat pesanan belum dibayar menyusul sendiri pada tick
berikutnya.

## Cek consent

Pengingat ini dikirim hanya lewat kanal yang pelanggan izinkan sendiri (kotak masuk dan push yang
bisa dimatikan pelanggan). WhatsApp tidak dikirim sampai persetujuan per nomor (HD-13) ada.
n8n tidak menyentuh data pelanggan.
