# Status harian agen

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap hari pukul 00.05 WIB n8n meminta web AI menyimpan status setiap agen untuk
hari yang baru saja berakhir (kemarin, WIB). Web AI menghitung semuanya sendiri: status agen saat itu,
biaya hari itu, dan berapa hasil yang disetujui atau tidak. n8n tidak membawa angka.

## Penerima

Tidak ada pesan ke orang. Angkanya dipakai halaman /tim-ai untuk kalimat "Kemarin 8 dari 11".

## Kanal

Tidak ada: workflow ini tidak mengirim lonceng, push, email, atau WhatsApp.

## Template

Satu baris per agen per hari (tabel agent_status_daily), dihitung kode; tidak ada teks bebas dan tidak ada LLM.

## Jadwal

Setiap hari pukul 00.05 WIB. Kalau gagal, n8n mencoba lagi dua kali dengan jeda 5 detik; kalau masih
gagal, alarm workflow gagal berbunyi. Mengulang aman: hari yang sudah punya baris tidak diubah (yang
pertama menang). Web AI menolak hari selain kemarin (WIB).

Batasnya: kalau n8n sedang mati atau dimulai ulang tepat pada jamnya (misalnya saat deploy), n8n
tidak menyusulkan jadwal yang terlewat dan tidak ada alarm, karena tidak ada run yang gagal. Hari itu
akan tampil "Belum ada data kemarin". Untuk menjalankannya, jalankan workflow ini sekali dari editor
n8n sebelum tengah malam berikutnya (web AI hanya menerima kemarin).

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra atau pelanggan.
