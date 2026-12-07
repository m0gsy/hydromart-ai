# Video: bersihkan berkas video lama

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap malam pukul 02.30 WIB n8n meminta web AI membersihkan berkas video
yang masa simpannya sudah habis. n8n hanya mengirim tanggal hari ini (WIB); web AI menolak
tanggal lain. Pembersihan tetap jalan walau fitur video sedang dimatikan, karena janji menghapus
berkas tetap berlaku; kalau tidak ada berkas, tidak ada yang dihapus.

## Penerima

Tidak ada pesan ke orang. Barisnya tetap ada di database dengan tanda sudah dibersihkan, jadi
riwayat naskah, siapa yang mengunggah klip, dan siapa yang menyetujui tetap tercatat. Hanya
berkasnya yang dihapus dari disk. Kalau ruang video sudah terpakai 80% atau lebih, on-call
mendapat satu alarm per hari.

## Kanal

Tidak ada lonceng, push, email, atau WhatsApp. Alarm kuota dan alarm gagal masuk ke kanal alarm
on-call yang sama dengan alarm lain.

## Template

Tidak ada pesan. Aturan simpan (rencana bagian 2.3):

- Sudah tayang: klip dan narasi sampai 30 hari setelah tanggal tayang, MP4 sampai 90 hari.
- Disetujui tapi tidak pernah tayang: semuanya 90 hari setelah disetujui.
- Ditolak: 14 hari setelah aktivitas terakhir (tanggal ditolak, atau klip, narasi, atau video
  terbaru), karena naskah ditolak masih bisa diedit dan dibuat videonya lagi.
- Revisi diminta: 14 hari setelah keputusan.
- Draf: 60 hari setelah aktivitas terakhir.
- Menunggu persetujuan: tidak dihapus.
- Video lama yang sudah diganti video lebih baru untuk bentuk yang sama: 2 hari setelah dibuat.
  Video gagal: langsung, termasuk berkas yang terlambat ditulis.
- Unggahan klip yang tidak selesai: dihapus sehari setelah dimulai. Sisa kerja mesin pembuat
  video yang tertinggal: sehari.
- Folder naskah yang sudah dihapus: ikut dihapus.

## Jadwal

Setiap hari pukul 02.30 WIB. Kalau gagal (database tidak terbaca, atau ada berkas atau folder yang
tidak bisa dibaca atau dihapus; sisanya tetap dibersihkan dulu), n8n mencoba lagi dua kali dengan
jeda 5 detik; kalau masih gagal, alarm workflow gagal berbunyi. Mengulang aman: berkas yang sudah
terhapus dilewati, baris yang sudah dibersihkan tidak disentuh lagi, dan percobaan ulang yang datang
saat pembersihan pertama masih berjalan menunggu yang pertama, bukan mulai kedua kalinya. Naskah
yang sedang diubah tepat saat itu dilewati dan dibersihkan malam berikutnya.

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra, pelanggan, atau staf. Pembersihan justru menjalankan
janji ke staf yang tampil di klip depot: klip tidak disimpan lebih lama dari aturan di atas.
