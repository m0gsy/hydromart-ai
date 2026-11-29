# Google Bisnis: posting konten yang disetujui

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap 30 menit n8n meminta web AI menayangkan di Google Bisnis postingan
konten yang sudah disetujui dan jatuh tempo. n8n tidak membawa isi apa pun; web AI membaca antrean
sendiri. Putaran yang sama kelak juga mengambil ulasan dan mengirim balasan yang disetujui
(PR berikutnya).

## Penerima

Tidak ada pesan ke orang. Postingan muncul di profil Google Bisnis lokasi yang dicentang oleh
penyetuju naskah. Web AI hanya menayangkan naskah yang lolos pemeriksaan klaim dan disetujui orang
kedua (pemegang hak aiTeamManage), dan memeriksa ulang klaimnya tepat sebelum menayangkan.

## Kanal

Tidak ada: workflow ini tidak mengirim lonceng, push, email, atau WhatsApp.

## Template

Tidak ada pesan; isi postingan adalah naskah yang disetujui apa adanya, ditambah satu tautan ajakan
tetap ke halaman formulir. Web AI menjawab n8n dengan hitungan saja (posting, ulasan baru, balasan terkirim, gagal, dibatalkan); teks ulasan tidak pernah ikut dijawab atau dicatat.

## Jadwal

Setiap 30 menit. Web AI menjawab 200 `{off: true}` selama GBP_ENABLED kosong dan 503 (dengan NAMA kunci yang
belum diisi) bila kunci belum lengkap; workflow ini sebaiknya baru dipakai setelah pemilik mengisi
kunci, karena sebelum itu setiap putaran gagal dan membunyikan alarm. Selama jeda (gbp_state, awalnya
aktif) atau agen Reputasi dihentikan, putaran dilewati. Kalau gagal, n8n mencoba lagi dua kali
dengan jeda 5 detik; kalau masih gagal, alarm workflow gagal berbunyi. Mengulang aman: satu
postingan per naskah dan lokasi, tidak pernah dua kali. Kegagalan Google yang bisa diulang dicoba
tiga putaran, lalu ditandai Gagal di halaman naskah dengan tombol "Coba lagi".

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra atau pelanggan dan tidak ada data pribadi yang dibaca.
