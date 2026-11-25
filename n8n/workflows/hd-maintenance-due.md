# Perawatan alat jatuh tempo

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap pagi n8n memanggil satu alamat hydromart-digital dengan tanggal hari
itu (WIB). n8n tidak membaca, menghitung, atau menerima daftar alat: hydromart-digital yang
menentukan alat mana yang jatuh tempo (batas hari atau batas volume air lewat meter depot,
mana yang lebih dulu), siapa yang diberi tahu, dan menulis pesannya (HD-15 bagian A).

## Penerima

Kepala depot, para supervisor di atasnya, dan HQ Operasional (semua akun kantor pusat). Kepala
dan supervisor menerima satu notifikasi per depot berisi alat yang jatuh tempo; HQ menerima satu
notifikasi per hari jalan dengan jumlah per depot. Satu alat tidak diingatkan tiap hari: orang
yang sama diberi tahu pada hari pertama alat itu jatuh tempo, lalu tiap 3 hari selama belum
diservis.

## Kanal

Setiap notifikasi ke staf dari n8n keluar lewat tiga kanal (aturan pemilik, 24 Nov 2026).
Ketiganya dikirim hydromart-digital sendiri; n8n hanya memanggil satu alamat notifikasinya.

- Lonceng + push: baris di lonceng aplikasi hydromart dan push ke HP penerima.
- Email: teks biasa dari email hydromart ke alamat email akun penerima.
- WhatsApp: menunggu nomor dan template Meta. Sekarang jawaban hydromart-digital selalu
  `pending`, tidak pernah `sent`. Begitu siap, ikut terkirim tanpa mengubah workflow ini.

Setiap penerima bisa mematikan push dan email lewat saklar "Perawatan alat jatuh tempo" di
/hq/profile (menyala sejak awal); baris di lonceng tetap ada.

## Template

Teks ditulis dan disimpan di hydromart-digital, bukan di n8n. Contoh: "Perawatan jatuh tempo di
Cikini: Membran RO (volume air sudah 520,3 m3 dari batas 500 m3). Buka menu Perawatan untuk
menjadwalkan servis." Hanya nama depot, nama alat, dan angka: tidak ada data pribadi.

## Jadwal

Setiap hari pukul 07.30 WIB. Kalau gagal (termasuk saat ditolak, misalnya akun mesin n8n belum
punya hak `maintenanceDueNotify`), n8n mencoba lagi dua kali dengan jeda 5 detik, dengan isi yang
sama; kalau masih gagal, alarm workflow gagal berbunyi. Mengulang di hari yang sama aman:
hydromart-digital hanya melengkapi penerima yang belum terjangkau, tidak ada yang menerima dua
kali. Alamatnya menolak tanggal selain hari ini (WIB), jadi pengulangan harus di hari yang sama.
Setelah alarm, jalankan workflow ini sekali dari editor n8n pada hari yang sama.

Batasnya sama dengan ringkasan pagi: kalau n8n mati tepat pukul 07.30, jadwal yang terlewat tidak
disusulkan dan tidak ada alarm. Sapuan hari itu baru jalan besok; alat yang jatuh tempo tetap
terdaftar dan diumumkan pada sapuan berikutnya.

## Cek consent

Tidak perlu: penerimanya staf hydromart lewat aplikasi hydromart sendiri, dan pesannya hanya
berisi nama depot, nama alat, dan angka.
