# Permintaan akses web AI: kabari pemberi akses

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Seorang staf menekan "Minta akses" di web AI, di data yang tertutup untuk perannya. Web AI
mencatat permintaan itu di databasenya sendiri, lalu dalam transaksi yang sama membuat event
`ai.access_requested` dan meneruskannya ke workflow ini. Kalau n8n sedang mati atau gagal, web AI
mencoba lagi sampai berhasil. Event hanya membawa id: id permintaan, akun yang meminta, serta
badan hukum atau kelompok data yang diminta. Alasan yang diketik peminta tidak ikut; alasan itu
hanya tersimpan di web AI.

## Penerima

Akun aktif yang perannya memegang hak `legalEntityAiAccess` di hydromart-digital, yaitu orang yang
menyimpan matriks akses AI di /hq/legal-entities. Sekarang: SUPER_ADMIN. hydromart-digital yang
mencari siapa peminta dan siapa penerimanya; n8n tidak memegang nama atau daftar penerima.

## Kanal

Setiap notifikasi ke staf dari n8n keluar lewat tiga kanal (aturan pemilik, 24 Nov 2026).
Ketiganya dikirim hydromart-digital sendiri; n8n hanya memanggil satu alamat notifikasinya.

- Lonceng + push: baris di lonceng aplikasi hydromart dan push ke HP penerima.
- Email: dari email hydromart ke alamat email akun penerima.
- WhatsApp: menunggu nomor dan template Meta. Sampai siap belum ada yang terkirim lewat
  WhatsApp, dan jawaban hydromart-digital menyebutnya "pending". Begitu siap, ikut terkirim
  tanpa mengubah workflow ini.

Setiap penerima bisa mematikan push dan email lewat saklar "Permintaan akses AI web" di
/hq/profile (saklar WhatsApp datang bersama WhatsApp); baris di lonceng tetap ada.

## Template

Teks notifikasi ditulis dan disimpan di hydromart-digital, bukan di n8n, mis. "Budi Santoso (HEAD
OFFICE) meminta akses AI web untuk Indowater. Buka Badan hukum, bagian akses AI, untuk
memberikannya." Bila tidak ada badan hukum yang disebut, yang disebut kelompok datanya ("data
keuangan"). Nama dan peran peminta dicari hydromart-digital dari id akunnya; n8n tidak
membawanya. Ketuk notifikasi untuk membuka /hq/legal-entities.

## Jadwal

Tidak terjadwal: berjalan sekali setiap ada permintaan baru, biasanya kurang dari 1 menit setelah
tombol ditekan. Permintaan yang sama tidak pernah dikirim dua kali ke penerima yang sama.
Pembatasan ada di dua tempat: web AI menerima paling banyak 3 permintaan per orang per jam, dan
satu permintaan yang sama sekali sehari; hydromart-digital menahan lagi bila lebih dari 3 per orang
atau 30 secara keseluruhan dalam satu jam (jawabannya tetap 200 dengan `capped`, jadi tidak
diulang).

## Cek consent

Tidak perlu: penerimanya staf hydromart lewat aplikasi hydromart sendiri, bukan calon mitra, dan
event hanya membawa id, tanpa data pribadi.
