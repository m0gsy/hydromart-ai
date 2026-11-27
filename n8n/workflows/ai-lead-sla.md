# Antrean formulir: tandai calon mitra yang belum dihubungi

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap 30 menit n8n meminta web AI memeriksa calon mitra dari formulir yang
masih berstatus Baru. n8n tidak membawa angka atau teks. Web AI juga melengkapi event calon mitra
baru yang terlewat bila prosesnya terhenti di tengah jalan.

## Penerima

Tidak ada pesan keluar dari workflow ini. Web AI hanya mencatat event pengingat dan eskalasi,
yang dikirim oleh workflow `ai-lead-overdue`.

## Kanal

Tidak ada: workflow ini tidak mengirim lonceng, push, email, atau WhatsApp.

## Template

Tidak ada pesan; web AI menulis tanda dari id dan tingkat saja, tanpa teks bebas dan tanpa LLM.

## Jadwal

Setiap 30 menit (aturan repo membatasi jadwal menit pada 10 sampai 59). Batas yang diperiksa:
2 jam kerja (pengingat) dan 4 jam kerja (eskalasi), Senin sampai Sabtu pukul 08.00 sampai 17.00
WIB; calon mitra yang masuk di luar jam itu mulai dihitung pada pembukaan berikutnya. Kalau gagal,
n8n mencoba lagi dua kali dengan jeda 5 detik; kalau masih gagal, alarm workflow gagal berbunyi.
Mengulang aman: tiap tingkat hanya ditandai sekali.

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra atau pelanggan.
