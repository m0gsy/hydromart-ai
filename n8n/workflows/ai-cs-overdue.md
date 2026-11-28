# Percakapan WhatsApp menunggu CS: pengingat dan eskalasi

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Web AI menandai percakapan yang masih menunggu CS setelah 15 menit kerja (pengingat) dan 60 menit kerja
(eskalasi), lalu mencatat event `ai.cs_overdue` dan meneruskannya ke workflow ini. Kalau n8n sedang mati
atau gagal, web AI mencoba lagi sampai berhasil.

## Penerima

Pengingat: staf yang memegang hak `aiCsReply`. Eskalasi: pemegang hak `aiCsManage` (Head Office,
Direktur, dan peran khusus pengelola CS).

## Kanal

Setiap notifikasi ke staf dari n8n keluar lewat tiga kanal (aturan pemilik, 24 Nov 2026).
Ketiganya dikirim hydromart-digital sendiri; n8n hanya memanggil satu alamat notifikasinya.

- Lonceng + push: baris di lonceng aplikasi hydromart dan push ke HP penerima.
- Email: dari email hydromart ke alamat email akun penerima.
- WhatsApp: menunggu nomor dan template Meta. Begitu siap, ikut terkirim tanpa mengubah
  workflow ini.

Setiap penerima bisa mematikan push dan email lewat saklar "Chat pelanggan untuk CS" di
/hq/profile; baris di lonceng tetap ada.

## Template

Teks ditulis dan disimpan di hydromart-digital, bukan di n8n. Pengingat: "Percakapan WhatsApp sudah
menunggu CS lebih dari 15 menit jam kerja." Eskalasi: "Percakapan WhatsApp menunggu CS lebih dari 1 jam
kerja." Nomor, nama, dan isi pesan pelanggan tidak ikut.

## Jadwal

Tidak terjadwal oleh workflow ini; event datang dari pemeriksaan tiap 10 menit (ai-cs-sla). Batas waktu:
15 menit kerja untuk pengingat dan 60 menit kerja untuk eskalasi, hari kerja Senin sampai Sabtu pukul
08.00 sampai 17.00 WIB. Setiap tingkat hanya dikirim sekali per penyerahan percakapan.

## Cek consent

Tidak perlu: penerimanya staf hydromart, bukan pelanggan, dan event hanya membawa id percakapan,
id badan hukum, dan tingkat, tanpa data pribadi pelanggan.
