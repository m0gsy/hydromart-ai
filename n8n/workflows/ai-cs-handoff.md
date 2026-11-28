# Percakapan WhatsApp diserahkan ke CS: notifikasi staf CS

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Pelanggan memilih menu 3 (Bicara dengan tim CS) di WhatsApp nomor 2. Web AI memindahkan percakapan ke
antrean CS dan mencatat event `ai.cs_handoff` dalam transaksi yang sama, lalu meneruskannya ke workflow
ini. Kalau n8n sedang mati atau gagal, web AI mencoba lagi sampai berhasil. Selama WhatsApp nomor 2
belum dinyalakan, tidak ada yang memanggil workflow ini.

## Penerima

Akun staf yang memegang hak `aiCsReply` (CS dan Head Office). Mereka membuka /cs di web AI dan menekan Ambil.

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

Teks ditulis dan disimpan di hydromart-digital, bukan di n8n: "Ada percakapan WhatsApp baru menunggu
CS." dengan tautan ke /cs/{id percakapan}. Yang dikirim n8n hanya jenis (NEW), id event, dan id
percakapan; nomor, nama, dan isi pesan pelanggan tidak ikut.

## Jadwal

Tidak terjadwal: berjalan sekali setiap ada percakapan yang diserahkan, biasanya kurang dari 1 menit
setelahnya. Percakapan yang sama tidak pernah diberitakan dua kali (id event sama dengan id percakapan).

## Cek consent

Tidak perlu: penerimanya staf hydromart, bukan pelanggan, dan event hanya membawa id percakapan dan
id badan hukum, tanpa data pribadi pelanggan.
