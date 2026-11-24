# Ringkasan pagi: persetujuan yang menunggu Direksi

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap pagi n8n memanggil satu alamat hydromart-digital dengan tanggal hari
itu (WIB). n8n tidak membaca, menghitung, atau menerima angka antrean siapa pun: hydromart-digital
yang menghitung dan mengirim ringkasannya (keputusan pemilik, 24 Nov 2026).

## Penerima

Akun dengan peran DIREKTUR (satu daftar di hydromart-digital, `MORNING_SUMMARY_ROLES` di
crm-service). Untuk setiap penerima, hydromart-digital menghitung persetujuan yang menunggu
keputusan orang itu sendiri (antrean HD-11), jadi angkanya bisa lebih kecil dari yang tampil di
layar. Penerima yang tidak punya antrean menunggu tidak dikirimi apa-apa.

## Kanal

Setiap notifikasi ke staf dari n8n keluar lewat tiga kanal (aturan pemilik, 24 Nov 2026).
Ketiganya dikirim hydromart-digital sendiri; n8n hanya memanggil satu alamat notifikasinya.

- Lonceng + push: baris di lonceng aplikasi hydromart dan push ke HP penerima.
- Email: dari email hydromart ke alamat email akun penerima.
- WhatsApp: menunggu nomor dan template Meta. Begitu siap, ikut terkirim tanpa mengubah
  workflow ini.

Setiap penerima bisa mematikan push dan email lewat saklar "Ringkasan persetujuan pagi" di
/hq/profile (push dan email menyala sejak awal); baris di lonceng tetap ada.

## Template

Teks ditulis dan disimpan di hydromart-digital, bukan di n8n. Judul "Persetujuan menunggu Anda",
isi seperti "Persetujuan yang menunggu Anda: Usulan harga 2, Cuti 1. Tertua sejak 20 Nov."
Hanya nama antrean dan jumlahnya: tidak ada nama, nomor HP, atau rincian pengajuan. Antrean yang
tidak terbaca ditulis "belum terbaca", tidak pernah 0. Ketuk notifikasi untuk membuka antrean yang
paling banyak menunggu.

## Jadwal

Setiap hari pukul 07.00 WIB. Kalau gagal (termasuk saat ditolak, misalnya akun mesin n8n belum
punya hak `morningSummaryNotify`), n8n mencoba lagi dua kali dengan jeda 5 detik; kalau masih
gagal, alarm workflow gagal berbunyi. Mengulang di hari yang sama aman: hydromart-digital mencatat
satu ringkasan per orang per hari, jadi tidak ada yang terkirim dua kali. Alamatnya menolak
tanggal selain hari ini (WIB), jadi pengulangan harus di hari yang sama.

Batasnya: kalau n8n sedang mati atau dimulai ulang tepat pukul 07.00 (misalnya saat deploy), n8n
tidak menyusulkan jadwal yang terlewat dan tidak ada alarm, karena tidak ada run yang gagal.
Ringkasan hari itu tidak terkirim. Untuk mengirimnya, jalankan workflow ini sekali dari editor
n8n pada hari yang sama.

## Cek consent

Tidak perlu: penerimanya staf hydromart lewat aplikasi hydromart sendiri, dan pesannya hanya
berisi jumlah, tanpa data pribadi siapa pun.
