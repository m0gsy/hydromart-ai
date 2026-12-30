# Variasi iklan mingguan

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap Senin pukul 07.45 WIB n8n meminta web AI agar agen Iklan menulis variasi
iklan baru. n8n tidak membawa isi apa pun. Web AI mengerjakan setiap kampanye yang direncanakan atau
berjalan dan sudah punya variasi: paling banyak 3 variasi baru, meniru variasi terbaru (tujuan, tombol
ajakan, klaim dan hari akhirnya). Kampanye tanpa variasi dimulai orang lewat "Buat variasi".

## Penerima

Workflow ini tidak mengirim pesan ke orang. Variasi muncul di halaman kampanye. Yang lulus semua
pemeriksaan otomatis diajukan oleh agen dan menunggu di /inbox sampai pemegang hak aiTeamManage
(Direksi dan SUPER_ADMIN) menyetujui atau menolaknya; web AI mengabari tim lewat workflow
ai-agent-notice (paling banyak sekali sehari). Yang gagal tetap draf. Agen tidak pernah menyetujui,
memasang iklan di Meta, atau membayar apa pun.

## Kanal

Tidak ada: workflow ini tidak mengirim lonceng, push, email, atau WhatsApp.

## Template

Teks dibuat dari templat tetap yang menyisipkan kalimat klaim yang sudah disetujui apa adanya.
Bila kunci LLM terpasang, model hanya merangkai kata di sekitar penanda klaim dan teks yang gagal
pemeriksaan diganti templat.

## Jadwal

Setiap Senin pukul 07.45 WIB. Kalau gagal, n8n mencoba lagi dua kali dengan jeda 5 detik; kalau
masih gagal, alarm workflow gagal berbunyi. Mengulang di minggu yang sama aman: kampanye yang sudah
dikerjakan tidak ditulis lagi. Web AI menolak Senin selain Senin ini (WIB). Selama fitur iklan mati
atau agen Iklan dihentikan, tidak ada yang ditulis.

Batasnya: kalau n8n sedang mati atau dimulai ulang tepat pada jamnya (misalnya saat deploy), n8n
tidak menyusulkan jadwal yang terlewat dan tidak ada alarm, karena tidak ada run yang gagal.
Untuk menjalankannya, jalankan workflow ini sekali dari editor n8n pada hari yang sama.

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra atau pelanggan dan tidak ada data pribadi yang dibaca.
