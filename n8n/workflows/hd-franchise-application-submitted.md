# Lamaran waralaba baru: notifikasi HQ dan Sales

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Calon mitra mengirim formulir di /waralaba hydromart-digital. hydromart-digital mengirim event
`franchise.application_submitted` ke web AI, web AI mencatatnya, lalu meneruskannya ke workflow
ini. Kalau n8n sedang mati atau gagal, web AI mencoba lagi sampai berhasil.

## Penerima

Akun yang boleh meninjau lamaran waralaba, yaitu peran yang memegang hak `franchiseApplications`
di Peran & hak akses (/hq/access). Sekarang: HEAD_OFFICE dan DIREKTUR. Sales ikut menerima begitu
perannya diberi hak itu; supaya muncul di lonceng, peran itu juga perlu hak `opsNotif`.
SUPER_ADMIN melihatnya di lonceng tetapi tidak dikirimi push.

## Kanal

Setiap notifikasi ke staf dari n8n keluar lewat tiga kanal (aturan pemilik, 24 Nov 2026).
Ketiganya dikirim hydromart-digital sendiri; n8n hanya memanggil satu alamat notifikasinya.

- Lonceng + push: baris di lonceng aplikasi hydromart dan push ke HP penerima.
- Email: dari email hydromart ke alamat email akun penerima.
- WhatsApp: menunggu nomor dan template Meta. Begitu siap, ikut terkirim tanpa mengubah
  workflow ini.

Setiap penerima bisa mematikan push dan email lewat saklar "Lamaran waralaba baru" di
/hq/profile (saklar WhatsApp datang bersama WhatsApp); baris di lonceng tetap ada.

## Template

Teks notifikasi ditulis dan disimpan di hydromart-digital, bukan di n8n:
"Lamaran waralaba baru dari calon mitra di {kota}, {provinsi}. Buka menu Lamaran waralaba untuk
meninjau." Kota dan provinsi seperti yang diketik calon mitra. Nama, nomor HP, lokasi, dan angka
modal tidak ikut. Ketuk notifikasi untuk membuka detail lamaran.

## Jadwal

Tidak terjadwal: berjalan sekali setiap ada lamaran baru, biasanya kurang dari 1 menit setelah
formulir terkirim. Lamaran yang sama tidak pernah dikirim dua kali.

## Cek consent

Tidak perlu: penerimanya staf hydromart lewat aplikasi hydromart sendiri, bukan calon mitra, dan
event tidak membawa data pribadi calon mitra.
