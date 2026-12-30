# Rencana konten mingguan

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap Senin pukul 07.15 WIB n8n meminta web AI agar agen Konten mengisi
kalender konten untuk dua minggu ke depan dengan draf naskah. n8n tidak membawa isi apa pun: web AI
memilih topik dan klaim yang sudah disetujui, lalu menyimpan drafnya di halaman Konten.

## Penerima

Workflow ini tidak mengirim pesan ke orang. Draf muncul di halaman /konten. Draf agen yang lulus semua pemeriksaan
otomatis langsung disetujui oleh web AI, tanpa orang, lalu web AI
mengabari tim lewat workflow ai-agent-notice (paling banyak sekali sehari). Draf yang gagal menunggu: seorang staf membaca,
mengubah, lalu mengajukannya, dan pemegang hak aiTeamManage (Direksi dan SUPER_ADMIN) menyetujuinya
lewat /inbox. Agen tidak pernah menayangkan apa pun, dan tidak ada akun media sosial yang dipakai.

## Kanal

Tidak ada: workflow ini tidak mengirim lonceng, push, email, atau WhatsApp.

## Template

Naskah dibuat dari templat tetap yang menyisipkan kalimat klaim yang sudah disetujui apa adanya.
Bila kunci LLM terpasang, model hanya merangkai kata di sekitar penanda klaim dan tidak pernah
menulis angka atau fakta; angka dicek dua kali dan naskah yang gagal diganti templat.

## Jadwal

Setiap Senin pukul 07.15 WIB. Kalau gagal, n8n mencoba lagi dua kali dengan jeda 5 detik; kalau
masih gagal, alarm workflow gagal berbunyi. Mengulang di hari yang sama aman: hari yang sudah punya
draf agen tidak diisi lagi. Web AI menolak Senin selain Senin ini (WIB). Tanpa klaim yang disetujui,
slot dilewati dan dihitung di log kerja agen.

Batasnya: kalau n8n sedang mati atau dimulai ulang tepat pada jamnya (misalnya saat deploy), n8n
tidak menyusulkan jadwal yang terlewat dan tidak ada alarm, karena tidak ada run yang gagal.
Untuk menjalankannya, jalankan workflow ini sekali dari editor n8n pada hari yang sama.

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra atau pelanggan dan tidak ada data pribadi yang dibaca.
