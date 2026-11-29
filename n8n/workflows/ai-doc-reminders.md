# Pengingat tagihan calon mitra lewat WhatsApp

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: Senin sampai Sabtu pukul 08.05 WIB n8n meminta web AI mengirim pengingat
untuk invoice calon mitra yang belum lunas. Web AI menentukan sendiri invoice dan jenis pengingatnya
dari database-nya (H-3, hari jatuh tempo, H+3, H+7), mengirimnya, lalu menjawab hanya jumlah
(direncanakan, terkirim, dilewati, terlewat, menunggu, gagal). n8n tidak membawa dan tidak menerima
nama, nomor HP, nomor invoice, atau nominal. Selama saklar `INVOICE_REMINDERS_ENABLED` (dan
`INVOICES_ENABLED`) kosong, web AI menjawab "off" tanpa merencanakan, menulis, atau mengirim apa pun.

## Penerima

Calon mitra yang menerima invoice, ke nomor HP utama yang sudah ia setujui, di WhatsApp nomor 3 (Sales).
Tidak ada pesan ke staf. Invoice yang tidak bisa diingatkan (tidak ada nomor yang disetujui, tidak ada
chat) ditandai "Hubungi manual", dan invoice yang sudah melewati empat pengingat tetap belum lunas
ditandai "Perlu ditindak manual" di /dokumen/invoice untuk Keuangan.

## Kanal

Hanya WhatsApp nomor 3, satu template UTILITY (`sales_pengingat_tagihan`). Tidak ada lonceng, push, atau
email dari workflow ini, karena tidak ada notifikasi ke staf.

## Template

`sales_pengingat_tagihan` (UTILITY, wajib disetujui Meta): "Pengingat dari Hydromart: tagihan {{1}}
sebesar Rp{{2}} jatuh tempo {{3}}. Bayar hanya ke rekening resmi PT yang tertera di tagihan. Balas STOP
untuk berhenti." Angka hanya dari parameter (nomor invoice, nominal, tanggal), tanpa tautan, tanpa kata
denda atau ancaman, tanpa LLM.

## Jadwal

Senin sampai Sabtu pukul 08.05 WIB; tidak pernah Minggu. Satu jenis pengingat berjalan pada harinya dan
masih boleh menyusul dua hari sesudahnya (hari libur atau web AI mati); yang lebih lama dicatat "terlewat",
tidak pernah dikirim sekaligus. Pesan hanya keluar pukul 08.00 sampai 20.00 WIB Senin sampai Sabtu, paling
banyak satu pesan otomatis per orang per 24 jam (pengingat mengalah, dicoba lagi besok), dan dalam plafon
bulanan (SALES, UTILITY). Pengingat tidak ikut batas 3 per 7 hari dan 6 per 30 hari (keputusan D8). Kalau
n8n gagal memanggil, ia mencoba lagi sekali dengan jeda 5 detik; kalau web AI melaporkan ada invoice yang
gagal diproses, atau masih gagal, alarm workflow gagal berbunyi. Mengulang di hari yang sama aman: tiap
jenis pengingat hanya ditulis dan dikirim sekali. Kalau n8n sedang mati tepat pukul 08.05, jadwal itu tidak
disusulkan oleh n8n, tetapi web AI menyusul jenis pengingat itu pada hari kerja berikutnya selama masih
dalam dua hari.

## Cek consent

Ya, di web AI sebelum setiap pesan, dan dicek lagi di transaksi yang sama dengan pengantrean: invoice
masih belum lunas dan tidak dibatalkan, catatan terbaru UTILITY di daftar STOP tidak dicabut, nomor tidak
ditarik, calon mitra bukan LOST, dan ada nomor yang disetujui dengan chat yang ia mulai sendiri. Tanpa itu
pengingat dilewati dengan kode alasan (bukan teks) dan invoice ditandai untuk ditindak manual. Gerbang per
kontak yang sama dipakai urutan WhatsApp lain (src/lib/wa/sales/gate.ts); tidak ada gerbang kedua.
