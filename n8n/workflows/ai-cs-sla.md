# Antrean CS WhatsApp: tandai percakapan yang belum dijawab

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap 10 menit n8n meminta web AI memeriksa percakapan WhatsApp nomor 2 yang masih
menunggu CS. n8n tidak membawa angka atau teks. Selama WhatsApp nomor 2 belum dinyalakan, web AI
menjawab 200 tanpa membaca apa pun, jadi tidak ada alarm palsu.

## Penerima

Tidak ada pesan keluar dari workflow ini. Web AI hanya mencatat event pengingat dan eskalasi,
yang dikirim oleh workflow `ai-cs-overdue`.

## Kanal

Tidak ada: workflow ini tidak mengirim lonceng, push, email, atau WhatsApp.

## Template

Tidak ada pesan; web AI menulis tanda dari id dan tingkat saja, tanpa teks bebas dan tanpa LLM.

## Jadwal

Setiap 10 menit (aturan repo membatasi jadwal menit pada 10 sampai 59). Batas yang diperiksa:
15 menit kerja (pengingat) dan 60 menit kerja (eskalasi), Senin sampai Sabtu pukul 08.00 sampai 17.00
WIB; percakapan yang diserahkan di luar jam itu mulai dihitung pada pembukaan berikutnya. Kalau gagal,
n8n mencoba lagi dua kali dengan jeda 5 detik; kalau masih gagal, alarm workflow gagal berbunyi.
Mengulang aman: tiap tingkat hanya ditandai sekali.

## Cek consent

Tidak perlu: tidak ada pesan ke pelanggan atau staf dari workflow ini.
