# Eskalasi persetujuan yang lewat jatuh tempo

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap 30 menit n8n meminta web AI menandai persetujuan yang
sudah lewat jatuh tempo. n8n tidak membawa angka atau teks. Jatuh tempo: versi playbook 3 hari
setelah diajukan, tanda Keuangan 2 hari setelah muncul. Target mingguan berlaku otomatis, jadi tidak
menunggu persetujuan dan tidak dieskalasi.

## Penerima

Tidak ada pesan keluar. Persetujuan yang terlambat ditandai "dieskalasi ke" peran berikutnya dan
muncul begitu di /inbox web AI: playbook ke SUPER_ADMIN, tanda Keuangan ke
DIREKTUR. Route notifikasi hydromart-digital yang ada (ai-agent-notice) hanya membawa kejadian
agen (tanda, plafon, dihentikan), jadi belum bisa membawa kabar ini.

## Kanal

Tidak ada: workflow ini tidak mengirim lonceng, push, email, atau WhatsApp.

## Template

Tidak ada pesan; tanda eskalasi ditulis web AI dari peran saja, tanpa teks bebas dan tanpa LLM.

## Jadwal

Setiap 30 menit (aturan repo membatasi jadwal menit pada 10 sampai 59, jadi "tiap jam tepat" tidak bisa ditulis; terlambat paling lama 30 menit). Kalau gagal, n8n mencoba lagi dua kali dengan jeda 5 detik; kalau masih gagal,
alarm workflow gagal berbunyi. Mengulang aman: tiap persetujuan hanya ditandai sekali.

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra atau pelanggan.
