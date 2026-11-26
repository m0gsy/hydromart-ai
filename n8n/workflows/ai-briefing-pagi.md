# Briefing pagi Kepala Tim

Ringkasan untuk pemilik proses. Setiap perubahan workflow ini lewat PR yang memperbarui file ini.

## Pemicu

Jadwal, bukan event: setiap pagi pukul 07.00 WIB n8n meminta web AI menyusun briefing pagi hari itu
(halaman /briefing) dan memeriksa apakah ada agen yang plafon biayanya tercapai. n8n hanya
memicu: angka dan kalimat briefing dihitung dan disimpan web AI, tidak lewat n8n. n8n meneruskan
token akun mesinnya ke web AI hanya supaya web AI bisa membaca omzet kemarin dari API baca
hydromart-digital; token itu tidak disimpan.

## Penerima

Tidak ada pesan ke orang dari workflow ini. Briefing dibaca di /briefing oleh pemegang hak
aiTeamRead. Agen yang plafonnya tercapai dikabarkan lewat workflow "Agen AI: kabari atasan dan
pengelola".

## Kanal

Tidak ada: workflow ini tidak mengirim lonceng, push, email, atau WhatsApp sendiri.

## Template

Satu kalimat baku dari angka yang dihitung kode (omzet kemarin, tanda Keuangan yang menunggu,
draf playbook dan usulan target yang menunggu, biaya agen terhadap plafon), selalu diakhiri
"bukan keputusan". Tanpa kunci API LLM briefing tetap terbit. Omzet yang tidak terbaca ditulis
"belum bisa dibaca", tidak pernah 0.

## Jadwal

Setiap hari pukul 07.00 WIB. Kalau gagal, n8n mencoba lagi dua kali dengan jeda 5 detik; kalau
masih gagal, alarm workflow gagal berbunyi. Mengulang di hari yang sama aman: briefing hari itu
dibuat sekali dan pemberitahuan plafon tercapai satu kali per agen per bulan. Web AI menolak hari
selain hari ini (WIB).

Batasnya: kalau n8n sedang mati atau dimulai ulang tepat pada jamnya (misalnya saat deploy), n8n
tidak menyusulkan jadwal yang terlewat dan tidak ada alarm, karena tidak ada run yang gagal.
Untuk menjalankannya, jalankan workflow ini sekali dari editor n8n pada hari yang sama.

## Cek consent

Tidak perlu: tidak ada pesan ke calon mitra atau pelanggan, dan briefing hanya memuat jumlah.
