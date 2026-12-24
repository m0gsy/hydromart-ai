# Calon mitra belum dihubungi: pengingat dan eskalasi

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Web AI menandai calon mitra dari formulir yang masih berstatus Baru setelah 2 jam kerja (pengingat)
dan 4 jam kerja (eskalasi), lalu mencatat event `ai.lead_overdue` dan meneruskannya ke workflow ini.
Kalau n8n sedang mati atau gagal, web AI mencoba lagi sampai berhasil.

## Penerima

Pengingat: PIC calon mitra itu bila sudah diambil, kalau belum seluruh Sales (hak `prospectCrm`)
di badan hukumnya. Eskalasi: Sales Lead (hak `prospectSettings`) dan DIREKTUR.
Selama tidak ada satu akun pun yang memegang peran itu, Super Admin yang menerima.

## Kanal

Setiap notifikasi ke staf dari n8n keluar lewat tiga kanal (aturan pemilik, 24 Nov 2026).
Ketiganya dikirim hydromart-digital sendiri; n8n hanya memanggil satu alamat notifikasinya.

- Lonceng + push: baris di lonceng aplikasi hydromart dan push ke HP penerima.
- Email: dari email hydromart ke alamat email akun penerima.
- WhatsApp: menunggu nomor dan template Meta. Begitu siap, ikut terkirim tanpa mengubah
  workflow ini.

Setiap penerima bisa mematikan push dan email lewat saklar "Calon mitra dari formulir" di
/hq/profile; baris di lonceng tetap ada.

## Template

Teks ditulis dan disimpan di hydromart-digital, bukan di n8n. Pengingat: "Calon mitra dari {kota}
belum dihubungi lewat 2 jam kerja." Eskalasi: "Calon mitra dari {kota} belum dihubungi lewat 4 jam
kerja. Perlu tindakan Sales Lead." Nama dan nomor HP calon mitra tidak ikut.

Calon mitra dari chat WhatsApp bisa tidak menyebut provinsi. Kotanya lalu dikirim juga sebagai
provinsi, sama seperti pemberitahuan calon mitra baru, karena hydromart-digital menolak provinsi kosong.

## Jadwal

Tidak terjadwal oleh workflow ini; event datang dari pemeriksaan tiap 30 menit
(ai-lead-sla). Batas waktu: 2 jam kerja untuk pengingat dan 4 jam kerja untuk eskalasi, hari kerja
Senin sampai Sabtu pukul 08.00 sampai 17.00 WIB. Setiap tingkat hanya dikirim sekali per calon mitra.

## Cek consent

Tidak perlu: penerimanya staf hydromart, bukan calon mitra, dan event hanya membawa id serta nama
kota dan provinsi, tanpa data pribadi calon mitra.
