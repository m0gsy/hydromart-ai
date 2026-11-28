# Ringkasan pesaing mingguan

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap Senin pukul 07.30 WIB n8n meminta web AI agar agen Riset Pasar menyusun
ringkasan pesaing untuk pekan itu. n8n tidak membawa isi apa pun: web AI membaca data pasar bulanan,
register pesaing, dan pengamatan harga yang diketik staf, lalu menyimpan ringkasannya di halaman Pesaing.
Pada panggilan yang sama web AI menghapus pengamatan yang lebih tua dari 24 bulan.

## Penerima

Tidak ada pesan ke orang. Ringkasan muncul di halaman /pesaing untuk pemegang hak aiTeamRead.
Tidak ada data yang diambil dari situs, pasar daring, media sosial, atau layanan peta pihak lain.

## Kanal

Tidak ada: workflow ini tidak mengirim lonceng, push, email, atau WhatsApp.

## Template

Ringkasan dibuat dari angka yang dihitung kode dan kalimat templat tetap. Bila kunci LLM terpasang,
model boleh menambah paling banyak tiga kalimat, dengan angka lewat penanda saja dan tanpa nama pesaing;
jawaban yang gagal diganti templat. Kelompok harga dengan kurang dari 3 pengamatan tidak ditampilkan.

## Jadwal

Setiap Senin pukul 07.30 WIB. Kalau gagal, n8n mencoba lagi dua kali dengan jeda 5 detik; kalau
masih gagal, alarm workflow gagal berbunyi. Mengulang di hari yang sama aman: satu ringkasan per Senin.
Web AI menolak Senin selain Senin ini (WIB).

Batasnya: kalau n8n sedang mati atau dimulai ulang tepat pada jamnya (misalnya saat deploy), n8n
tidak menyusulkan jadwal yang terlewat dan tidak ada alarm, karena tidak ada run yang gagal.
Untuk menjalankannya, jalankan workflow ini sekali dari editor n8n pada hari yang sama.

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra atau pelanggan dan tidak ada data pribadi yang dibaca.
