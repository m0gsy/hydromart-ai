# Saran AI untuk calon mitra

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap pagi pukul 07.00 WIB n8n meminta web AI menyusun saran untuk calon
mitra. n8n tidak membawa angka atau teks. Web AI membaca CRM per badan hukum dan menulis saran
yang menunggu keputusan orang di papan Calon mitra (kartu "Saran AI, bukan keputusan" dengan Terima
dan Abaikan).

## Penerima

Tidak ada pesan keluar dari workflow ini. Saran hanya tampil di papan Calon mitra untuk orang yang
boleh mengubah calon mitra; angkanya tampil di penghitung "Saran AI menunggu".

## Kanal

Tidak ada: workflow ini tidak mengirim lonceng, push, email, atau WhatsApp.

## Template

Dua aturan di kode, tanpa LLM dan tanpa teks bebas dari n8n:

- Lead yang belum ada PIC-nya dan sudah lewat batas kontak pertama: "Tugaskan ke <PIC> (beban paling kecil)"; PIC-nya akun yang punya lead terbuka paling sedikit di badan hukum yang sama, seri menurut id.
- Masa 14 hari sesudah prospektus selesai dan survei lokasi terverifikasi: "Kirim draf perjanjian".

Saran yang syaratnya sudah tidak berlaku ditutup sendiri dengan catatan "Kondisi sudah tidak berlaku".
Saran yang sudah diputuskan orang tidak dibuat lagi.

## Jadwal

Setiap hari pukul 07.00 WIB. Kalau gagal, n8n mencoba lagi dua kali dengan jeda 5 detik; kalau masih
gagal, alarm workflow gagal berbunyi. Mengulang di hari yang sama aman: saran yang sudah menunggu
tidak dibuat dua kali. Web AI menolak hari selain hari ini (WIB).

Batasnya: kalau n8n sedang mati atau dimulai ulang tepat pada jamnya (misalnya saat deploy), n8n
tidak menyusulkan jadwal yang terlewat dan tidak ada alarm, karena tidak ada run yang gagal.
Untuk menjalankannya, jalankan workflow ini sekali dari editor n8n pada hari yang sama.

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra atau pelanggan; saran hanya dibaca staf.
