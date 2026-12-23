# WhatsApp nomor 2: cek status pesanan

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Pelanggan menulis 2 (Cek status pesanan) ke WhatsApp nomor 2, atau BATAL (bot mencari pesanan WA yang bisa dibatalkan). Web AI memanggil workflow ini dan menunggu
jawabannya (tunggu sampai 15 detik), lalu menyusun balasan dari kode, bukan dari n8n.

## Penerima

Tidak ada: workflow ini tidak mengirim apa pun. Web AI hanya menerima daftar pesanan nomor itu dan
membalas ke nomor pengirim sendiri.

## Kanal

Bukan notifikasi. Tidak ada lonceng, push, email, atau WhatsApp yang keluar dari workflow ini.

## Template

Tidak ada teks di n8n. Isi panggilan hanya nomor HP pengirim, di badan POST (tidak di alamat URL dan tidak
di log akses). Jawaban hydromart-digital (HD-18) tidak memuat alamat, nama, atau kurir; web AI hanya membaca
kolom pesanan, status, depot, dan jadwal, dan menyusun kalimatnya sendiri (src/lib/wa/orders.ts).

## Jadwal

Tidak terjadwal: berjalan setiap pelanggan meminta status. Satu kali coba ulang setelah 5 detik kalau
hydromart-digital gagal menjawab. Web AI membatasi 3 permintaan per pelanggan per jam. Kalau tetap gagal,
web AI memberi tahu pelanggan bahwa status belum bisa dicek (tidak pernah berkata "tidak ada pesanan").

## Catatan data

Permintaan yang gagal tersimpan di riwayat n8n sekitar 72 jam (aturan lint: saveDataErrorExecution harus "all", keputusan pemilik 24 Nov 2026) dan memuat nomor HP pengirim di badan permintaan. Setelah itu terhapus sendiri.

## Cek consent

Pesan dibalas hanya ke nomor pengirim yang menulis lebih dulu. Tidak ada pesan yang dimulai oleh workflow
ini, jadi tidak ada consent yang perlu diperiksa; permintaan STOP ditangani web AI sendiri.
