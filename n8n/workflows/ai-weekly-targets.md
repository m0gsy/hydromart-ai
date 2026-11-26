# Usulan target mingguan

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap Senin pukul 06.45 WIB n8n meminta web AI agar Kepala Tim mengusulkan
target minggu itu untuk setiap agen yang sudah dibangun. n8n tidak membawa angka: web AI
menghitung dari log kerja agen dan menyimpan usulan di halaman detail tiap agen.

## Penerima

Tidak ada pesan ke orang. Pemegang hak aiTeamManage (Direksi dan SUPER_ADMIN) menyetujui tiap
usulan dengan satu klik di /tim-ai/<agen>; usulan itu "bukan keputusan" sampai disetujui.

## Kanal

Tidak ada: workflow ini tidak mengirim lonceng, push, email, atau WhatsApp.

## Template

Usulan berupa angka pekerjaan (paling sedikit 5, atau pekerjaan minggu lalu ditambah sepersepuluh),
dihitung kode; tidak ada teks bebas dan tidak ada LLM.

## Jadwal

Setiap Senin pukul 06.45 WIB. Kalau gagal, n8n mencoba lagi dua kali dengan jeda 5 detik; kalau
masih gagal, alarm workflow gagal berbunyi. Mengulang di hari yang sama aman: minggu yang sudah
punya usulan tidak diubah. Web AI menolak Senin selain Senin ini (WIB).

Batasnya: kalau n8n sedang mati atau dimulai ulang tepat pada jamnya (misalnya saat deploy), n8n
tidak menyusulkan jadwal yang terlewat dan tidak ada alarm, karena tidak ada run yang gagal.
Untuk menjalankannya, jalankan workflow ini sekali dari editor n8n pada hari yang sama.

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra atau pelanggan.
