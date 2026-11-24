# Alarm: workflow gagal

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Workflow lain di n8n gagal di tengah jalan. Setiap workflow menunjuk workflow ini sebagai
penanganan kegagalannya.

## Penerima

On-call.

## Kanal

Kanal alarm yang sama dengan alarm hydromart-digital lainnya. n8n tidak memegang kanal alarm
sendiri: ia melapor ke web AI, dan web AI yang mengirim alarm. Ini bukan notifikasi ke staf,
jadi tidak lewat lonceng, email, atau WhatsApp.

## Template

"n8n workflow "<nama workflow>" failed at node "<node>" (execution <nomor>): <pesan galat>".
Paling banyak satu alarm per workflow tiap 10 menit; kegagalan yang tertahan dihitung di alarm
berikutnya.

## Jadwal

Tidak terjadwal: berjalan setiap kali ada workflow yang gagal.

## Cek consent

Tidak perlu: penerimanya on-call internal, dan pesan galat tidak memuat data pribadi.
