# WhatsApp nomor 2: batalkan pesanan WA

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Pelanggan mengetik BATAL, memilih pesanannya, lalu mengetuk Ya, batalkan. Web AI memanggil workflow ini dan menunggu
jawabannya (sampai 60 detik).

## Penerima

Tidak ada yang dikirimi pesan oleh workflow ini. hydromart-digital membatalkan pesanan WhatsApp yang belum dibayar dan kurirnya belum ditugaskan, dengan fungsi batal yang sama dengan tombol batal di aplikasi (stok dilepas, depot diberi tahu). Pesanan yang sudah dibayar atau sudah ada bukti bayarnya tidak dibatalkan: pelanggan diarahkan ke CS.

## Kanal

Bukan notifikasi dari n8n. Tidak ada lonceng, push, email, atau WhatsApp yang keluar dari workflow ini; balasan ke pelanggan
dikirim web AI sendiri lewat nomor 2, ke nomor yang baru saja menulis. Notifikasi ke depot dikirim hydromart-digital dengan jalur pesanan aplikasi yang sudah ada.

## Template

Tidak ada teks di n8n. Isi panggilan diteruskan apa adanya dari web AI; data pribadi (nomor HP, nama, lokasi, alamat) selalu
bersarang di dalam `customer`, sehingga jejak audit hydromart-digital hanya mencatat "[object]". Jawaban diteruskan apa adanya;
web AI membaca kolomnya satu per satu dan menyusun kalimatnya sendiri (src/lib/wa/order-wa.ts).

## Jadwal

Tidak terjadwal: berjalan setiap pelanggan sampai di langkah itu. Satu kali coba ulang setelah 5 detik kalau hydromart-digital
gagal menjawab; aman diulang karena pembatalan yang diulang menjawab 'sudah dibatalkan'. Kalau tetap gagal, web AI
memberi tahu pelanggan bahwa pembatalan belum pasti, tidak pernah menebak.

## Catatan data

Permintaan yang gagal tersimpan di riwayat n8n sekitar 72 jam (aturan lint: saveDataErrorExecution harus "all", keputusan pemilik 24 Nov 2026) dan memuat isi permintaan: nomor HP pengirim. Setelah itu terhapus sendiri. Permintaan yang berhasil tidak disimpan.

## Cek consent

Workflow ini tidak memulai pesan apa pun: web AI hanya membalas nomor yang baru saja menulis. STOP ditangani web AI sendiri.
