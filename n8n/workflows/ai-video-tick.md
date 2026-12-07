# Video: lanjutkan antrean pembuatan video

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap 10 menit n8n meminta web AI melanjutkan antrean "Buat video". Video
mulai dibuat saat tombol "Buat video" ditekan; putaran ini hanya mengambil video yang masih antre
karena web AI baru dinyalakan ulang atau mesin pembuat video sedang sibuk, dan menandai Gagal video
yang macet lebih dari 15 menit. n8n tidak membawa isi apa pun. Selama VIDEO_RENDER_ENABLED kosong,
web AI menjawab 200 `{off: true}` tanpa membaca apa pun, jadi tidak ada alarm palsu.

## Penerima

Tidak ada pesan ke orang. Hasilnya terlihat di halaman storyboard video (`/video/<naskah>`):
status Antre, Sedang dibuat, Selesai, atau Gagal beserta alasannya.

## Kanal

Tidak ada: workflow ini tidak mengirim lonceng, push, email, atau WhatsApp.

## Template

Tidak ada pesan. Web AI langsung menjawab 202 lalu mengerjakan antrean sesudahnya, satu video
sekali jalan, paling lama 13 menit per video.

## Jadwal

Setiap 10 menit (aturan repo membatasi jadwal menit pada 10 sampai 59). Kalau gagal, n8n mencoba
lagi dua kali dengan jeda 5 detik; kalau masih gagal, alarm workflow gagal berbunyi. Mengulang
aman: hanya satu video yang dibuat pada satu waktu, dan putaran yang datang saat mesin sibuk
langsung selesai tanpa membuat apa pun. Saat pengelola menghentikan pembuatan video, putaran ini
membatalkan video yang masih antre.

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra, pelanggan, atau staf, dan tidak ada data pribadi
yang dibaca. Klip depot di video sudah dicentang perekamnya (tanpa wajah pelanggan, staf setuju).
