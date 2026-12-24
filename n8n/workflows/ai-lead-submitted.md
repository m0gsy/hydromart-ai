# Calon mitra baru dari formulir: notifikasi Sales

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Calon mitra mengisi formulir publik di /daftar-mitra web AI. Web AI menyimpannya di antrean formulir
dan mencatat event `ai.lead_submitted`, lalu meneruskannya ke workflow ini. Kalau n8n sedang mati
atau gagal, web AI mencoba lagi sampai berhasil.

## Penerima

Akun yang memegang hak `prospectCrm` di badan hukum calon mitra itu (Marketing, Sales). Selama
belum ada yang memegangnya, Super Admin yang menerima. Tautannya membuka halaman calon mitra itu;
semua yang belum diambil ada di /calon-mitra?antrean=1.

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

Teks ditulis dan disimpan di hydromart-digital, bukan di n8n: "Calon mitra baru dari formulir di
{kota}, {provinsi}. Buka antrean dan ambil dalam 2 jam kerja." Hanya kota dan provinsi yang ikut;
nama dan nomor HP calon mitra tidak.

## Jadwal

Tidak terjadwal: berjalan sekali setiap ada calon mitra baru, biasanya kurang dari 1 menit setelah
formulir terkirim. Calon mitra yang sama tidak pernah diberitakan dua kali.

## Cek consent

Tidak perlu: penerimanya staf hydromart, bukan calon mitra, dan event hanya membawa id serta nama
kota dan provinsi, tanpa data pribadi calon mitra.
