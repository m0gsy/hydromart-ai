# WhatsApp nomor 2: buat pesanan

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Pelanggan mengetuk tombol Bayar di tempat atau Bayar QRIS di bawah ringkasan. Web AI lebih dulu mengunci ringkasan itu
(satu ketukan saja yang lolos), lalu memanggil workflow ini dan menunggu jawabannya (sampai 60 detik).

## Penerima

Tidak ada yang dikirimi pesan oleh workflow ini. hydromart-digital membuat pesanan (paling banyak satu per ringkasan, berapa kali pun diulang), mencatat pembayaran tunai atau QRIS, dan memberi tahu depot lewat notifikasi pesanan baru yang sudah ada. Web AI membalas pelanggan dengan nomor pesanan dan link lacak.

## Kanal

Bukan notifikasi dari n8n. Tidak ada lonceng, push, email, atau WhatsApp yang keluar dari workflow ini; balasan ke pelanggan
dikirim web AI sendiri lewat nomor 2, ke nomor yang baru saja menulis. Notifikasi ke depot dikirim hydromart-digital dengan jalur pesanan aplikasi yang sudah ada.

## Template

Tidak ada teks di n8n. Isi panggilan diteruskan apa adanya dari web AI; data pribadi (nomor HP, nama, lokasi, alamat) selalu
bersarang di dalam `customer`, sehingga jejak audit hydromart-digital hanya mencatat "[object]". Jawaban diteruskan apa adanya;
web AI membaca kolomnya satu per satu dan menyusun kalimatnya sendiri (src/lib/wa/order-wa.ts).

## Jadwal

Tidak terjadwal: berjalan setiap pelanggan sampai di langkah itu. Satu kali coba ulang setelah 5 detik kalau hydromart-digital
gagal menjawab; aman diulang karena satu ringkasan paling banyak menjadi satu pesanan. Kalau tetap gagal, web AI
memberi tahu pelanggan bahwa pesanan belum pasti tercatat dan boleh diketuk lagi, tidak pernah menebak.

## Catatan data

Permintaan yang gagal tersimpan di riwayat n8n sekitar 72 jam (aturan lint: saveDataErrorExecution harus "all", keputusan pemilik 24 Nov 2026) dan memuat isi permintaan: nomor HP pengirim, nama profil WhatsApp, dan (Pesan baru) titik lokasi serta alamat yang diketik. Setelah itu terhapus sendiri. Permintaan yang berhasil tidak disimpan.

## Cek consent

Workflow ini tidak memulai pesan apa pun: web AI hanya membalas nomor yang baru saja menulis. Persetujuan kabar pesanan (UTILITY nomor 1) dicatat hydromart-digital saat pesanan dibuat, hanya kalau nomor itu tidak pernah membalas STOP; kalimat persetujuan yang ditampilkan di ringkasan berasal dari hydromart-digital.
