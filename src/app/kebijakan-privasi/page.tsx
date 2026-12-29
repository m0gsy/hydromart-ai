import type { Metadata } from 'next';

import { PRIVACY_POLICY_DATE, PRIVACY_POLICY_VERSION } from '@/lib/leads/privacy-policy';
import { monthLabel } from '@/lib/read/format';

export const metadata: Metadata = { title: 'Kebijakan Privasi Calon Mitra', robots: { index: false, follow: false } };

const H2 = 'type-h2 mt-8';
const P = 'mt-3 text-text-2';
const UL = 'mt-3 list-disc space-y-1 pl-5 text-text-2';

/** A table wider than a phone (the 4-column one) scrolls inside its own box, which has a visible edge; a 2-column table fits. */
function Table({ caption, head, rows }: { caption: string; head: string[]; rows: string[][] }) {
  return (
    <div className="mt-4 overflow-x-auto rounded border border-rule">
      <table className={`type-table w-full border-collapse text-left align-top ${head.length > 2 ? 'min-w-[34rem]' : ''}`}>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-rule">
            {head.map((h) => (
              <th key={h} scope="col" className="p-2">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]} className="border-b border-rule last:border-b-0">
              {r.map((c, i) => (i === 0 ? <th key={c} scope="row" className="p-2 font-normal">{c}</th> : <td key={c} className="p-2 text-text-2">{c}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The calon mitra privacy policy, owner version 1.0 (4 Dec 2026). 1.1 (30 Dec 2026) names two more providers:
 * Backblaze, which holds the second backup since 17 Dec, and Cloudflare, for hydromart's flood switch (F-014).
 * No session: a page that never calls requireSession is public here (like /daftar-mitra). The words are the
 * owner's; only the version line is built.
 */
export default function KebijakanPrivasiPage() {
  const since = `${Number(PRIVACY_POLICY_DATE.slice(8))} ${monthLabel(PRIVACY_POLICY_DATE)}`;
  return (
    <main className="mx-auto max-w-2xl px-5 py-7">
      <p className="type-kicker text-label">Kemitraan Hydromart</p>
      <h1 className="type-display mt-2">Kebijakan Privasi Calon Mitra Hydromart</h1>

      <h2 className={H2}>1. Siapa kami dan untuk siapa kebijakan ini</h2>
      <p className={P}>PT Indowater Air Minum (&quot;Indowater&quot;, &quot;kami&quot;), pemilik merek dan pemberi waralaba Hydromart, mengelola data pribadi calon mitra waralaba Hydromart. Indowater adalah pengendali data untuk semua data yang dijelaskan di sini.</p>
      <p className={P}>Kebijakan ini berlaku bagi Anda yang menghubungi kami tentang kemitraan waralaba: lewat formulir di situs, formulir iklan Meta, atau WhatsApp resmi Hydromart untuk calon mitra. Pelanggan aplikasi Hydromart diatur oleh kebijakan privasi pelanggan yang terpisah.</p>
      <ul className={UL}>
        <li>Alamat: Jl. KH Noer Ali No. 1B, Jakasampurna, Bekasi Barat, Bekasi 17145</li>
        <li>Kontak data pribadi: admin@hydromart.id atau cs@hydromart.id</li>
        <li>{`Berlaku sejak: ${since}, versi ${PRIVACY_POLICY_VERSION}`}</li>
      </ul>

      <h2 className={H2}>2. Data yang kami kumpulkan dan untuk apa</h2>
      <p className={P}>Kami hanya mengumpulkan data yang Anda berikan sendiri, ditambah catatan dari mana Anda mengenal kami. Kami tidak memakai cookie pelacak.</p>
      <Table
        caption="Data yang kami kumpulkan"
        head={['Data', 'Dari mana', 'Untuk apa', 'Dasar pemrosesan']}
        rows={[
          ['Nama, nomor HP, kota, provinsi', 'Formulir situs, formulir iklan Meta, WhatsApp', 'Menghubungi Anda tentang kemitraan', 'Persetujuan Anda'],
          ['Perkiraan dana, status lokasi, rencana mulai, jawaban kualifikasi', 'Formulir, WhatsApp', 'Menilai kecocokan dan menyiapkan penjelasan', 'Persetujuan Anda; permintaan Anda sebelum perjanjian'],
          ['Isi percakapan WhatsApp', 'WhatsApp resmi untuk calon mitra', 'Menjawab pertanyaan Anda', 'Persetujuan Anda (tombol Lanjut)'],
          ['Jadwal pertemuan', 'Halaman pemesanan jadwal', 'Mengatur konsultasi dan kunjungan', 'Permintaan Anda sebelum perjanjian'],
          ['Tanda terima dokumen: nama yang Anda ketik dan waktunya', 'Halaman penawaran', 'Bukti penyerahan penawaran dan prospektus', 'Kewajiban hukum waralaba; permintaan Anda sebelum perjanjian'],
          ['Nama dan kota penagihan, catatan pembayaran', 'Invoice', 'Penagihan dan pembukuan', 'Perjanjian; kewajiban hukum'],
          ['Sumber: saluran, kode kampanye, kode referensi', 'Tautan dan formulir', 'Mengukur pemasaran kami', 'Persetujuan Anda'],
          ['Jumlah kunjungan per halaman per hari, tanpa identitas', 'Situs', 'Statistik situs', 'Tidak memuat data pribadi'],
        ]}
      />
      <p className={P}><strong>Pesan pemasaran.</strong> Kami hanya mengirim kabar kemitraan lewat WhatsApp bila Anda menekan &quot;Boleh&quot;. Balas STOP kapan saja untuk berhenti.</p>
      <p className={P}><strong>Bantuan AI (bila diaktifkan).</strong> Vendor AI kami adalah Anthropic, PBC. Teks pesan diproses di server Anthropic di Amerika Serikat, atas dasar persetujuan yang sama dengan percakapan WhatsApp Anda. Anthropic tidak memakai data ini untuk melatih modelnya. AI hanya membuat draf untuk staf kami, yang membaca dan mengirimnya sendiri. Nama dan nomor yang dikenal sistem disamarkan sebelum dikirim. Nama lain yang Anda ketik di pesan tidak dapat disamarkan otomatis.</p>

      <h2 className={H2}>3. Siapa yang menerima data dan berapa lama disimpan</h2>
      <p className={P}>Kami tidak menjual data Anda. Data hanya dibuka bagi tim kemitraan, keuangan, dan manajemen Indowater yang memerlukannya, serta penyedia layanan berikut sebagai pemroses.</p>
      <ul className={UL}>
        <li><strong>Meta Platforms</strong> (WhatsApp Business dan formulir iklan Meta): menyalurkan pesan dan formulir. Data diproses di server Meta, termasuk di luar Indonesia.</li>
        <li><strong>Penyedia server dan pangkalan data</strong>: PT Biznet Gio Nusantara (BiznetGio). Server dan pangkalan data berada di pusat data Jakarta, Indonesia. Salinan cadangan disimpan terenkripsi di layanan penyimpanan BiznetGio, juga di Jakarta.</li>
        <li><strong>Backblaze, Inc.</strong>: menyimpan salinan cadangan kedua di Amerika Serikat. Salinan dienkripsi sebelum keluar dari server kami, dan Backblaze tidak memegang kuncinya.</li>
        <li><strong>Cloudflare, Inc.</strong>: menunjukkan alamat situs kami di internet. Hanya saat layanan kami diserang atau saat kami berlatih menghadapinya, semua kunjungan lewat server Cloudflare lebih dulu supaya kunjungan palsu tersaring. Selama itu data yang Anda kirim diproses di sana, termasuk di luar Indonesia. Cloudflare juga memakai catatan teknis kunjungan, seperti alamat IP, untuk mengenali serangan di jaringannya sendiri.</li>
        <li><strong>Vendor AI</strong>, hanya bila bantuan AI diaktifkan: Anthropic, PBC, untuk membuat draf jawaban bagi staf kami. Data diproses di server Anthropic di Amerika Serikat.</li>
        <li><strong>Instansi berwenang</strong>, hanya bila diwajibkan hukum.</li>
      </ul>
      <Table
        caption="Masa simpan data"
        head={['Jenis data', 'Masa simpan']}
        rows={[
          ['Data calon mitra yang batal', 'Dihapus 12 bulan setelah batal'],
          ['Isi percakapan WhatsApp', 'Dikosongkan 90 hari setelah percakapan ditutup'],
          ['Kontak WhatsApp tanpa percakapan aktif', 'Dihapus 12 bulan setelah pesan terakhir Anda'],
          ['Catatan permintaan berhenti (STOP)', '3 tahun, agar kami tidak menghubungi Anda lagi'],
          ['Data mentah formulir iklan Meta', 'Dihapus 90 hari setelah diterima'],
          ['Penawaran dan tanda terimanya', '24 bulan'],
          ['Catatan pengingat tagihan', '24 bulan'],
          ['Invoice dan catatan pembayaran', '10 tahun, kewajiban pembukuan'],
          ['Draf AI', '24 jam bila tidak dipakai; 7 hari setelah dipakai'],
          ['Data calon mitra yang masih berproses', 'Dihapus 12 bulan setelah kabar terakhir dari Anda'],
        ]}
      />
      <p className={P}>Data calon mitra yang menjadi mitra beralih ke perjanjian waralaba dan diatur di sana.</p>

      <h2 className={H2}>4. Hak Anda, keamanan, dan kontak</h2>
      <p className={P}>Anda dapat meminta informasi, salinan, perbaikan, atau penghapusan data Anda, dan menarik persetujuan kapan saja. Hak ini dijamin UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi.</p>
      <ul className={UL}>
        <li><strong>Menarik persetujuan:</strong> balas STOP di WhatsApp, atau hubungi kontak di bawah. Penarikan tidak membatalkan pemrosesan yang sudah terjadi sebelumnya.</li>
        <li><strong>Salinan dan perbaikan:</strong> kirim permintaan ke kontak data pribadi kami. Kami menjawab paling lambat 3 x 24 jam sejak permintaan diterima, sesuai UU PDP.</li>
        <li><strong>Penghapusan:</strong> kami menghapus data Anda, kecuali yang wajib kami simpan menurut hukum, misalnya invoice dan catatan pembayaran.</li>
        <li><strong>Keberatan:</strong> Anda dapat menolak pemrosesan untuk pemasaran dan pengukuran sumber kapan saja.</li>
      </ul>
      <p className={P}><strong>Keamanan.</strong> Koneksi dienkripsi, akses dibatasi menurut peran, dan setiap perubahan penting dicatat. Bila terjadi kebocoran data, kami memberi tahu Anda dan otoritas paling lambat 3 x 24 jam sesuai UU PDP.</p>
      <p className={P}><strong>Kontak.</strong> Kirim permintaan atau pertanyaan tentang data pribadi ke admin@hydromart.id atau cs@hydromart.id, atau lewat surat ke PT Indowater Air Minum, Jl. KH Noer Ali No. 1B, Jakasampurna, Bekasi Barat, Bekasi 17145. Anda juga dapat mengadu ke otoritas pelindungan data pribadi.</p>
      <p className={P}><strong>Perubahan kebijakan.</strong> Kebijakan ini dapat diperbarui. Versi dan tanggal berlaku tercantum di bagian 1, dan setiap persetujuan Anda dicatat bersama versi teks yang Anda setujui.</p>
    </main>
  );
}
