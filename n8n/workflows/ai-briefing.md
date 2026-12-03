# Briefing pagi Kepala Tim

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap hari pukul 06.30 WIB n8n meminta web AI menyusun briefing pagi dan menyimpannya untuk
hari ini. Web AI menghitung semuanya sendiri (keputusan yang menunggu di inbox, agen yang perlu dicek, angka CRM
kemarin, biaya tim agen kemarin). n8n tidak membawa angka. Sebelum menyusun, agen Kepala Tim mengerjakan tugasnya:
mengembalikan plafon yang dinaikkan bulan lalu, mengusulkan kenaikan plafon agen yang lajunya akan melewati plafon,
dan mengusulkan aturan playbook baru untuk agen yang dijeda.

## Penerima

Tidak ada pesan ke orang. Halaman /briefing membaca briefing yang tersimpan; usulan Kepala Tim masuk ke inbox
persetujuan dan diputuskan orang yang memegang hak aiTeamManage.

## Kanal

Tidak ada: workflow ini tidak mengirim lonceng, push, email, atau WhatsApp.

## Template

Satu baris per hari (tabel team_briefings), dihitung kode; kalimatnya templat tetap, tidak ada teks bebas dan tidak
ada LLM. Usulan masuk sebagai baris inbox dengan kalimat tetap.

## Jadwal

Setiap hari pukul 06.30 WIB. Kalau gagal, n8n mencoba lagi dua kali dengan jeda 5 detik; kalau masih gagal, alarm
workflow gagal berbunyi. Mengulang aman: briefing hari itu disusun ulang dan diganti, usulan yang masih terbuka tidak
dibuat dua kali. Web AI menolak hari selain hari ini (WIB).

Kalau n8n sedang mati atau dimulai ulang tepat pada jamnya (misalnya saat deploy), n8n tidak menyusulkan jadwal yang
terlewat dan tidak ada alarm. Halaman /briefing lalu menampilkan keadaan basi: orang dengan hak aiTeamManage bisa
menekan "Muat ulang" untuk menyusunnya saat itu juga; yang lain hanya melihat catatan basi.

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra atau pelanggan.
