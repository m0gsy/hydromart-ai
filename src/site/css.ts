// The one stylesheet of the public site, inlined in every page (no request, no flash): the redesign of December 2026.
// Sizes and colours are the design's, drawn at 1440 px; type is in rem so a reader's own text size counts. It loads two
// files, the site's fonts (font-src 'self'). Their address depends on where the site is mounted (/font on the site host,
// /situs/font in the preview), so there are two sheets, each with its own hash in the CSP.
import { createHash } from 'node:crypto';

import { DISPLAY_FONT, TEXT_FONT } from './assets';
import { wilayah } from './content';
import { basePath, type SiteMode } from './mode';
import { THEME as t } from './theme';

const SIDE = 'clamp(20px,4vw,40px)';
const card = (min: number, vw: number, max: number): string => `clamp(${min}px,${vw}vw,${max}px)`;
/** A grid that fills the row with columns of at least this width, and one column where that does not fit. */
const cols = (min: number, how = 'fit'): string => `display:grid;grid-template-columns:repeat(auto-${how},minmax(min(${min}px,100%),1fr))`;

const sheet = (base: string): string =>
  `
@font-face{font-family:"Bricolage Grotesque";src:url(${base}/font/${DISPLAY_FONT.file}) format("woff2");font-weight:800;font-display:swap}
@font-face{font-family:"Source Sans 3";src:url(${base}/font/${TEXT_FONT.file}) format("woff2");font-weight:400 700;font-display:swap}
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
body{margin:0;background:${t.navy};color:${t.ink};font:400 1.25rem/1.6 "Source Sans 3","Segoe UI",system-ui,sans-serif}
main{display:block;background:${t.page}}
h1,h2,h3,p,ul,ol,dl,dd,figure,fieldset{margin:0}
ul,ol{padding:0;list-style:none}
b,strong{font-weight:700}
svg{flex:none}
:where(a){color:${t.blue}}
:where(a:hover){color:${t.navy}}
:focus-visible{outline:3px solid ${t.focus};outline-offset:3px;box-shadow:0 0 0 3px ${t.navy}}
[hidden]{display:none!important}
.w{max-width:1240px;margin:0 auto;padding-left:${SIDE};padding-right:${SIDE}}
h1,h2,.angka,.sorot,.nomor,.undang,.pita,.titik span,.lencana b,.skema button,.sesudah li>:first-child,.belum p:first-child,.siapa-kami p:first-child,.paket h3,.perlu h3{font-family:"Bricolage Grotesque","Segoe UI",system-ui,sans-serif;font-weight:800}
h1,h2,h3{overflow-wrap:anywhere}
h1{font-size:clamp(2.375rem,4.2vw,3.75rem);line-height:1.05;letter-spacing:-.025em;text-wrap:balance}
h2{font-size:clamp(1.875rem,3.1vw,2.75rem);line-height:1.1;letter-spacing:-.02em;color:${t.navy};text-wrap:balance}
h3{font-size:1.375rem;line-height:1.25;color:${t.navy}}
.angka{letter-spacing:-.02em;line-height:1}
.lead{font-size:1.375rem;color:${t.onBlue};max-width:30em}
.sorot{font-size:clamp(1.625rem,2.6vw,2.25rem);line-height:1.2;color:${t.green};max-width:18em;text-wrap:balance}
.taut{align-self:flex-start;display:inline-flex;align-items:center;min-height:48px;font-weight:700}
.lompat{position:absolute;left:-9999px;top:0;z-index:9;background:${t.paper};padding:12px 20px}
.lompat:focus{left:0}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:56px;padding:0 26px;border:0;border-radius:999px;font:inherit;font-weight:700;text-decoration:none;cursor:pointer;transition:transform .25s cubic-bezier(.16,1,.3,1),filter .25s}
.btn:hover{filter:brightness(1.07)}
.btn:active{transform:translateY(1px) scale(.99)}
.hijau{background:${t.green};color:${t.navy}}
.biru{background:${t.blue};color:${t.paper}}
.tepi{border:2px solid ${t.blue};color:${t.blue};background:none}
.putih{border:2px solid ${t.paper};color:${t.paper}}
.aksi{display:flex;flex-wrap:wrap;gap:14px}
.aksi .btn,.putih{min-height:62px;padding:0 28px;font-size:1.25rem}
.aksi .hijau{padding:0 32px}

.kepala{position:relative;background:${t.paper};border-bottom:1px solid ${t.headRule}}
.kepala .w{padding-top:12px;padding-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:10px 28px}
.merek{display:flex;align-items:center;min-height:48px}
.merek img{display:block;height:clamp(32px,9vw,38px);width:auto}
.nav{display:flex;align-items:center;gap:4px}
.nav a{display:inline-flex;align-items:center;min-height:48px;padding:0 14px;border-radius:999px;text-decoration:none;font-size:1.0625rem;color:${t.ink}}
.nav [aria-current]{background:${t.soft};color:${t.navy};font-weight:700}
.kepala .btn{min-height:52px;font-size:1.0625rem}
.menu{display:none}
.menu summary{display:flex;align-items:center;min-height:48px;padding:0 20px;border:2px solid ${t.blue};border-radius:999px;color:${t.blue};font-size:1.125rem;font-weight:700;list-style:none;cursor:pointer}
.menu summary::-webkit-details-marker{display:none}
.menu nav{position:absolute;z-index:5;left:0;right:0;top:100%;padding:8px ${SIDE} 24px;background:${t.paper};border-bottom:1px solid ${t.headRule};display:flex;flex-direction:column}
.menu nav a:not(.btn){display:flex;align-items:center;min-height:56px;border-bottom:1px solid ${t.headRule};color:${t.ink};text-decoration:none}
.menu nav [aria-current]{color:${t.navy};font-weight:700}
.menu .btn{margin-top:20px}
@media (max-width:69.99rem){.nav{display:none}.menu{display:block}.kepala .w{gap:14px}.merek{margin-right:auto}}
@media (min-width:40rem){.menu .btn{display:none!important}}
@media (max-width:39.99rem){.kepala .w>.btn{display:none}}

.hero,.ajak,.kontak{background:${t.blue};color:${t.paper}}
.hero{position:relative;overflow:hidden}
.hero>.w{position:relative;display:flex;flex-direction:column;align-items:flex-start;gap:20px;padding-top:64px;padding-bottom:20px}
.cincin{position:absolute;right:-200px;top:-300px;width:860px;height:860px;fill:none;stroke:${t.ring};stroke-width:2}
.c-beranda{right:-180px;top:-120px}
.c-peluang{right:-220px;top:-260px;width:820px;height:820px}
.c-konsultasi{right:auto;top:auto;left:-300px;bottom:-340px;width:900px;height:900px}
.ombak{position:relative;display:block;width:100%;height:90px}
.h-beranda>.w,.h-peluang>.w,.h-depot>.w,.h-konsultasi>.w{flex-flow:row wrap;align-items:center;gap:40px 64px}
.kata{min-width:0;display:flex;flex-direction:column;gap:20px}
.h-tentang>.w{padding-top:48px;gap:24px}
.h-galeri>.w{gap:22px}
.h-faq h1{max-width:14em}
.tab{display:flex;flex-wrap:wrap;gap:10px}
.tab a{display:inline-flex;align-items:center;min-height:48px;padding:0 22px;border:2px solid ${t.paper};border-radius:999px;color:${t.paper};font-weight:700;font-size:1.125rem;text-decoration:none}
.tab [aria-current]{border:0;background:${t.paper};color:${t.navy}}
.pratinjau{padding:8px 20px;background:${t.mint};text-align:center;font-size:1rem}

.h-beranda>.w{gap:40px 56px;padding-top:72px;padding-bottom:28px}
.h-beranda .kata{flex:1.5 1 540px;align-items:flex-start;gap:26px}
.h-beranda h1{font-size:clamp(2.25rem,3.9vw,3.5rem)}
.h-beranda .lead{font-size:1.3125rem;max-width:33em}
.stpw{display:inline-flex;align-items:center;gap:10px;padding:8px 18px;border-radius:999px;background:${t.badge};font-size:1rem;font-weight:700}
.gambar{flex:1.2 1 440px;min-width:0;position:relative;padding-bottom:40px}
.kolase{display:flex;gap:14px;aspect-ratio:6/5}
.kolase>.foto{flex:none;width:56%;height:100%}
.kolase>div:last-child{flex:1;min-width:0;display:flex;flex-direction:column;gap:14px}
.kolase div .foto{height:calc(50% - 7px)}
.galon{position:absolute;left:-4%;bottom:0;width:30%;height:auto}
.g1{font-family:"Bricolage Grotesque","Segoe UI",sans-serif;font-weight:800}
.g2{font-weight:700}
.ayun{animation:ayun 6s ease-in-out infinite alternate}
@keyframes ayun{to{transform:translateX(-60px)}}
.lencana{position:absolute;left:-40px;top:-44px;width:192px;height:192px;border-radius:50%;background:${t.green};color:${t.navy};text-decoration:none;transform:rotate(-7deg);display:flex;align-items:center;justify-content:center;text-align:center;line-height:1.15;box-shadow:0 16px 32px ${t.shade30}}
.lencana span,.lencana b,.lencana small{display:block}
.lencana span span{font-size:1rem;font-weight:700}
.lencana b{font-size:2rem;letter-spacing:-.02em}
.lencana .besar{font-size:2.125rem}
.lencana small{font-size:.9375rem;font-weight:600}
.lencana b:not(.besar)+small{margin-top:4px}
.lencana .promo{font-size:1.0625rem}
.foto{display:block;width:100%;height:auto;object-fit:cover;border-radius:28px}
.f0{background:${t.paper}}.f1{background:${t.photo1}}.f2{background:${t.photo2}}.f3{background:${t.photo3}}
.r43,.r43 .foto{aspect-ratio:4/3}

.sebar{padding:64px 0 96px}
.sebar .w,.prospektus .w,.kerja .w{display:flex;flex-wrap:wrap;align-items:center;gap:40px 72px}
.sebar .kiri{flex:1 1 380px;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:18px}
.sebar h2 span{display:block;font-size:clamp(7.5rem,13vw,11.875rem);line-height:.86;letter-spacing:-.04em;color:${t.blue}}
.sebar p{color:${t.text2};max-width:28em}
.sebar .kanan{flex:1.3 1 480px;min-width:0;display:flex;flex-direction:column;gap:22px}
.pita{display:flex;height:72px;border-radius:18px;overflow:hidden;font-size:1.625rem}
.pita div{display:flex;align-items:center;justify-content:center}
${wilayah.map((w) => `.pita .p-${w.id}{flex:${w.jumlah} 1 0}`).join('')}
.p-bekasi{background:${t.navy};color:${t.paper}}.p-tangerang{background:${t.blue2};color:${t.paper}}.p-jakarta{background:${t.blue};color:${t.paper}}
.p-bogor{background:${t.blue3};color:${t.navy}}.p-depok{background:${t.blue4};color:${t.navy}}.p-lain{background:${t.blue5};color:${t.navy};min-width:30px}
.kotak{flex:none;width:16px;height:16px;min-width:0;border-radius:5px}
.kotak.p-lain{border:1px solid ${t.field}}
.sebar ul{${cols(240)};gap:12px 24px;font-size:1.1875rem}
.sebar li{display:flex;align-items:center;gap:10px}

.lihat{background:${t.mint};padding:88px 0}
.lihat .w{display:flex;flex-direction:column;gap:28px}
.judul{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:16px 32px}
.empat{${cols(240)};gap:16px}
.empat .foto{aspect-ratio:1;border-radius:24px}

.cara{background:${t.paper};padding:96px 0 104px}
.cara .w{display:flex;flex-direction:column;gap:52px}
#cara-kerja h2{max-width:16em}
.tahap{${cols(200)};gap:36px 0}
.tahap li{display:flex;flex-direction:column;gap:18px}
.titik{display:flex;align-items:center}
.titik span{flex:none;width:60px;height:60px;border-radius:50%;background:${t.blue};color:${t.paper};display:flex;align-items:center;justify-content:center;font-size:1.75rem}
.titik::after{content:"";flex:1;height:8px;background:${t.blue5}}
li:last-child>.titik span{background:${t.step}}
li:last-child>.titik::after{display:none}
.tahap .isi{display:flex;flex-direction:column;gap:8px;padding-right:28px}
.tahap p{font-size:1.125rem;color:${t.text2}}
.tiga{${cols(300)};gap:40px 0}
.tiga li{gap:20px}
.tiga .titik span{width:96px;height:96px}
.tiga .isi{padding-right:40px}
.tiga h3{font-size:1.625rem}
.tiga p{font-size:1.25rem}

.paket{padding:96px 0 88px}
.paket .w,.group .w,.perlu .w{display:flex;flex-direction:column;gap:40px}
.dua{display:flex;flex-wrap:wrap;gap:28px}
.kartu{min-width:0;border-radius:28px;display:flex;flex-direction:column}
.tua{background:${t.navy};color:${t.paper}}
.tua h3{color:inherit}
.tua p{color:${t.onNavy}}
.tua .angka{color:${t.green}}
.terang{background:${t.paper}}
.terang p,.terang li{color:${t.text3}}
.paket .dua{align-items:flex-start}
.paket .tua{flex:1.7 1 540px;padding:${card(28, 3.4, 48)};gap:28px}
.paket h3{font-size:2.25rem;line-height:1.1}
.harga{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:20px 40px}
.harga>div{display:flex;flex-direction:column;gap:2px}
.harga>:first-child{flex:1 1 280px;gap:8px}
.harga>:first-child p{max-width:22em}
.harga .angka{font-size:3.75rem}
.ket{margin-top:6px;font-size:1.0625rem}
.ket.tebal{margin-top:2px;font-weight:700;color:${t.paper}}
.cek li{display:flex}
.cek svg{margin-top:2px}
.paket .cek{padding-top:28px;border-top:1px solid ${t.navyRule};${cols(270)};gap:16px 32px;font-size:1.125rem;line-height:1.5}
.paket .cek li{gap:12px}
.paket .btn{align-self:flex-start;min-height:58px;padding:0 28px}
.paket .terang{flex:1 1 320px;border:1px solid ${t.rule};padding:${card(28, 3.4, 40)};gap:16px}
.paket .terang .angka{font-size:2.875rem;color:${t.blue}}
.angka span{font-family:"Source Sans 3","Segoe UI",system-ui,sans-serif;font-weight:600;font-size:1.25rem;letter-spacing:0;color:${t.text3}}
.paket .terang ul{display:flex;flex-direction:column;gap:8px;font-size:1.125rem;line-height:1.5}
.penafian{display:flex;align-items:flex-start;gap:14px;font-size:1.25rem;line-height:1.5;color:${t.navy};max-width:44em}
.penafian svg{margin-top:1px}

.prospektus{background:${t.paper};padding:96px 0}
.berkas{flex:0 1 300px;width:min(300px,70%);height:auto}
.prospektus .w>div{flex:1 1 520px;min-width:0;display:flex;flex-direction:column;gap:28px}
.garis{display:flex;flex-direction:column;font-size:1.3125rem;line-height:1.5}
.garis li{padding:20px 0;border-top:1px solid ${t.rule}}
.garis li:first-child{padding-top:0;border:0}
.garis li:last-child{padding-bottom:0}

.siapa{background:${t.soft};padding:96px 0}
.siapa .w{display:flex;flex-direction:column;gap:44px}
.siapa .dua{gap:28px 56px}
.daftar{flex:1 1 360px;min-width:0;background:${t.paper};border-radius:28px;padding:${card(26, 3, 38)};display:flex;flex-direction:column;gap:22px}
.daftar>p{font-weight:700;color:${t.navy}}
.daftar div{display:flex;flex-direction:column;gap:4px}
.daftar div+div{padding-top:20px;border-top:1px solid ${t.rule}}
.daftar div p{font-size:1rem;color:${t.text2}}
.daftar .nomor{font-size:1.5rem;line-height:1.25;color:${t.navy};overflow-wrap:anywhere}
.pihak{flex:1.5 1 480px;min-width:0;${cols(240)};gap:32px 40px;align-content:center}
.pihak div{display:flex;flex-direction:column;gap:8px}
.pihak p{font-size:1.125rem;color:${t.text3}}
.pihak .taut{font-size:1.0625rem;margin:-2px 0}

.tanya{background:${t.paper};padding:96px 0 120px}
.tanya .w{display:flex;flex-wrap:wrap;gap:36px 72px}
.tanya .kiri{flex:1 1 320px;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:20px}
.tanya .jawab{flex:1.7 1 520px;min-width:0}
.jawab{display:flex;flex-direction:column}
.jawab div{display:flex;flex-direction:column;gap:8px;padding:26px 0;border-top:1px solid ${t.rule}}
.jawab div:first-child{padding-top:0;border:0}
.jawab div:last-child{padding-bottom:0}
dt{font-weight:700;font-size:1.375rem;line-height:1.3;color:${t.navy}}
.jawab dd{color:${t.text3};max-width:38em}
.jawab a{font-weight:700}

.kontak .w{display:flex;flex-wrap:wrap;align-items:flex-start;gap:44px 72px;padding-top:40px;padding-bottom:104px}
.kontak h2,.ajak h2{font-size:clamp(2.125rem,3.8vw,3.375rem);line-height:1.05;color:inherit}
.kontak .kiri{flex:1 1 380px;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:24px;padding-top:16px}
.kontak .kiri p{color:${t.onBlue};max-width:24em}
.kontak .lead{font-size:1.3125rem}
.kontak .kanan{flex:1.4 1 480px;min-width:0}
.ajak .w{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:32px 56px;padding-top:36px;padding-bottom:96px}
.ajak .w>:first-child{flex:1.4 1 480px;min-width:0;display:flex;flex-direction:column;gap:14px}
.ajak p{font-size:1.3125rem;color:${t.onBlue};max-width:30em}

.h-konsultasi>.w{align-items:flex-start;gap:44px 72px;padding-bottom:96px}
.h-konsultasi .kiri{flex:1 1 400px;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:22px;padding-top:8px}
.h-konsultasi .sorot{font-size:clamp(1.625rem,2.6vw,2.125rem);max-width:none;text-wrap:wrap}
.h-konsultasi .lead{font-size:1.3125rem;max-width:26em}
.h-konsultasi h2{font-family:inherit;font-weight:700;font-size:1.375rem;line-height:1.3;letter-spacing:0;color:inherit}
.sesudah{margin-top:20px;padding-top:28px;border-top:1px solid ${t.wave};display:flex;flex-direction:column;gap:18px;width:100%;max-width:26em}
.sesudah ol{display:flex;flex-direction:column;gap:16px;color:${t.onBlue}}
.sesudah li{display:flex;gap:16px}
.sesudah li>:first-child{flex:none;width:40px;height:40px;border-radius:50%;background:${t.paper};color:${t.navy};display:flex;align-items:center;justify-content:center}
.h-konsultasi .kanan{flex:1.35 1 480px;min-width:0;display:flex;flex-direction:column;gap:14px}
.h-konsultasi .kanan>h2{font-size:1.5rem}

.formulir{background:${t.paper};color:${t.ink};border-radius:28px;padding:${card(22, 3, 36)};box-shadow:0 24px 60px ${t.shade28};font-size:1.1875rem;line-height:1.5}
@media (scripting:enabled){.muat{min-height:62rem}.h-konsultasi:has(.muat) .cincin{display:none}}
.formulir form{display:flex;flex-direction:column;gap:22px}
.pasang{${cols(230)};gap:20px}
.isian{display:flex;flex-direction:column;gap:8px;min-width:0}
.isian label,legend{font-weight:700}
.isian>input,select{width:100%;height:56px;padding:0 16px;border:2px solid ${t.field};border-radius:14px;font:inherit;color:${t.ink};background:${t.paper}}
select{padding:0 12px}
::placeholder{color:${t.placeholder};opacity:1}
.isian [aria-invalid=true]{border-color:${t.error}}
fieldset{padding:0;border:0;min-width:0;display:flex;flex-direction:column;gap:10px}
legend{padding:0;margin-bottom:10px}
.isian .pilih{display:flex;align-items:center;gap:12px;min-height:54px;padding:6px 16px;border:2px solid ${t.rule};border-radius:14px;font-weight:400}
[type=radio],[type=checkbox]{flex:none;width:22px;height:22px;margin:0;accent-color:${t.blue}}
.setuju{display:flex;flex-direction:column;gap:6px}
.setuju label{display:flex;gap:14px;font-size:.9375rem;line-height:1.6;color:${t.text3}}
.setuju input{width:24px;height:24px;margin-top:2px}
.setuju .taut,.setuju .galat{margin:-2px 0 -2px 38px;font-size:.9375rem}
.formulir .btn{min-height:62px;font-size:1.1875rem}
.nota{font-size:.9375rem;color:${t.text2};text-align:center}
.galat{color:${t.error};font-size:1rem;font-weight:600;line-height:1.4}
.kabar{padding:14px 18px;border-radius:14px;background:${t.soft2};color:${t.navy};font-weight:600}
.kabar:not([hidden])+form{margin-top:22px}
.sembunyi{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}

.h-peluang>.w{gap:36px 64px}
.h-peluang .kata{flex:1.6 1 520px}
.h-peluang .lead{max-width:31em}
.biaya{flex:0 1 360px;min-width:0;display:flex;flex-direction:column;gap:4px;padding:26px 30px;border-radius:24px;background:${t.paper};color:${t.ink};box-shadow:0 22px 44px ${t.shade34}}
.biaya p{font-size:1.125rem;line-height:1.5;color:${t.text2}}
.biaya p:first-child{font-size:1.0625rem;line-height:1.6;font-weight:700;color:${t.greenText}}
.biaya .angka{font-size:3.625rem;line-height:1.05;color:${t.navy};margin-bottom:6px}
.biaya .promo{margin-top:12px;padding:12px 16px;border-radius:14px;background:${t.mint};line-height:1.4;color:${t.ink}}
.promo strong{color:${t.greenText};white-space:nowrap}
.beda{padding:56px 0 96px}
.beda .w{display:flex;flex-direction:column;gap:32px}
.beda .penafian,.group .penafian{font-size:1.3125rem}
.group .penafian{max-width:46em}
.banding{overflow-x:auto;border-radius:24px;background:${t.paper};border:1px solid ${t.rule}}
table{width:100%;border-collapse:separate;border-spacing:0;font-size:1.1875rem;line-height:1.5;text-align:left}
th,td{padding:20px 24px;border-bottom:1px solid ${t.rule};vertical-align:top}
tbody th{color:${t.navy}}
td:nth-child(2){background:${t.soft2}}
thead tr>*{padding:22px 24px;border-bottom:2px solid ${t.navy};color:${t.navy};font-family:"Bricolage Grotesque","Segoe UI",system-ui,sans-serif;font-weight:800;font-size:1.625rem}
thead :nth-child(1){width:24%}
thead :nth-child(2){width:40%;background:${t.navy};color:${t.paper}}
.dapat{background:${t.paper};padding:96px 0}
.dapat .w{display:flex;flex-wrap:wrap;align-items:flex-start;gap:40px 72px}
.dapat .kiri{flex:1 1 380px;min-width:0;display:flex;flex-direction:column;gap:24px}
.dapat ul{flex:1.4 1 480px;min-width:0}
.dapat li{gap:16px}
.proposal{flex:1 1 100%;min-width:0;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:24px 48px;padding:${card(24, 3, 36)} ${card(24, 3.4, 44)};border-radius:28px;background:${t.soft2}}
.proposal>div{flex:1 1 420px;min-width:0;display:flex;gap:20px}
.proposal div div{display:flex;flex-direction:column;gap:6px}
.proposal h3,.lebih h3{font-size:1.5rem}
.proposal p{color:${t.text3};max-width:34em}
.proposal .btn{min-height:58px;padding:0 28px}
.group{background:${t.soft};padding:96px 0 112px}
.buka{display:flex;flex-direction:column;gap:14px;max-width:46em}
.buka p,.lebih p{color:${t.text3}}
.group .kartu{padding:${card(28, 3.4, 44)}}
.group .kartu h3{line-height:1.3}
.group .tua{flex:1.2 1 440px;gap:22px}
.group .tua>div{display:flex;flex-direction:column;gap:6px}
.group .tua .angka{font-size:4rem;margin-bottom:6px}
.group .tua .petak{gap:14px;padding-top:24px;border-top:1px solid ${t.navyRule}}
.petak div{display:grid;grid-template-columns:repeat(10,minmax(0,1fr));gap:8px}
.petak span{aspect-ratio:1;border-radius:8px;background:${t.green}}
.petak p{font-weight:600;font-size:1.375rem;line-height:1.35;color:${t.paper}}
.group .terang{flex:1 1 380px;gap:20px}
.group .pita{font-size:1.75rem;color:${t.paper}}
.mitra{flex:70 1 0;background:${t.blue}}.kelola{flex:30 1 0;background:${t.navy}}
.group .kotak{flex:none;width:18px;height:18px}
.group .terang ul{display:flex;flex-direction:column;gap:10px}
.group .terang li{display:flex;align-items:center;gap:12px;color:${t.ink}}
.group .cek{${cols(300)};gap:16px 40px;font-size:1.3125rem;line-height:1.45}
.group .cek li{gap:14px}
.lebih{display:flex;flex-direction:column;gap:14px;max-width:46em;padding:${card(26, 3, 40)};border-radius:28px;background:${t.paper}}

.h-depot>.w{padding-bottom:12px}
.h-depot .kata{flex:1.2 1 460px}
.h-depot .lead{font-size:1.3125rem}
.skema{flex:1 1 420px;min-width:0;display:flex;flex-direction:column;gap:12px}
.skema>div{position:relative;aspect-ratio:5/4}
.skema div div{position:absolute;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:6px;font-size:1.0625rem;font-weight:600;white-space:nowrap;text-align:center}
.skema p{font-size:1rem;color:${t.onBlue}}
.skema button{width:100%;min-width:48px;aspect-ratio:1;border:0;border-radius:50%;padding:0;background:${t.paper};color:${t.navy};font-size:1.75rem;cursor:pointer;transition:transform .25s cubic-bezier(.16,1,.3,1)}
.skema button:hover{transform:scale(1.04)}
.skema [aria-pressed=true]{box-shadow:0 0 0 6px ${t.navy}}
.b-tangerang{left:14%;top:30%;width:26%}.b-tangerang button{font-size:2.75rem}
.b-jakarta{left:38%;top:4%;width:18%}
.b-bekasi{left:68%;top:6%;width:35%}.b-bekasi button{background:${t.green};font-size:3.875rem}
.b-depok{left:39.5%;top:40%;width:18%}
.b-bogor{left:54%;top:69%;width:18%}
.b-lain{left:88%;top:64%;width:11%;line-height:1.25}.b-lain button{font-size:1.375rem}
.cari{padding:40px 0 104px}
.cari .w{display:flex;flex-direction:column;gap:28px}
.saring{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:20px 40px}
.keping{flex:1 1 520px;min-width:0;display:flex;flex-wrap:wrap;gap:10px}
.keping button{display:inline-flex;align-items:center;gap:10px;min-height:52px;padding:0 20px;border:2px solid ${t.field};border-radius:999px;background:${t.paper};color:${t.navy};font:inherit;font-size:1.125rem;font-weight:600;cursor:pointer}
.keping [aria-pressed=true]{background:${t.navy};border-color:${t.navy};color:${t.paper}}
.saring .isian{flex:0 1 320px}
.saring label{font-size:1.125rem}
.saring input{padding:0 18px}
#depot-ringkas{font-size:1.125rem;color:${t.text2}}
.lebar{display:flex;flex-direction:column;gap:18px;padding:${card(24, 3, 40)};border-radius:28px;background:${t.paper}}
.lebar h2{font-size:2rem;line-height:1.15;letter-spacing:-.015em}
.lebar ul{${cols(230, 'fill')};gap:4px 28px}
.lebar li{display:flex;align-items:center;gap:12px;min-height:48px}
#depot-kosong{align-items:flex-start;gap:14px;color:${t.text3}}
#depot-kosong p:first-child{font-weight:700;font-size:1.375rem;color:${t.navy}}
#depot-kosong .btn{min-height:52px;padding:0 24px}
.undang{margin-top:20px;font-size:clamp(1.625rem,2.6vw,2.25rem);line-height:1.2;letter-spacing:-.015em;color:${t.navy};max-width:22em;text-wrap:balance}

.album{padding:96px 0 112px;background:${t.soft}}
#depot{padding:48px 0 96px;background:none}
#peralatan{padding:96px 0;background:${t.paper}}
.album .w{display:flex;flex-direction:column;gap:28px}
.album .w>:first-child{display:flex;flex-direction:column;gap:8px;color:${t.text2}}
.album .deret{display:flex;flex-wrap:wrap;gap:20px}
#kegiatan p,#video p{color:${t.text3}}
#video .deret{display:grid;grid-template-columns:repeat(auto-fill,minmax(max(150px,22%),1fr));gap:28px 20px}
#video video{display:block;width:100%;height:auto;aspect-ratio:9/16;object-fit:cover;border-radius:28px;background:${t.navy}}
figure{min-width:0}
figcaption{margin-top:12px;font-size:1.125rem;color:${t.text3}}
figure.r43,.datar{flex:1 1 200px;aspect-ratio:auto}
.luas{flex:2 1 400px}.tegak{flex:1 1 200px}
.luas .foto,.datar .foto{aspect-ratio:16/10}.tegak .foto{aspect-ratio:4/5}

.kerja{padding:56px 0 96px}
.kerja .foto{flex:1 1 400px;min-width:0}
.kerja .w>:not(.foto){flex:1.2 1 460px;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:28px}
.kerja .w>:first-child{gap:26px}
.kerja .garis{align-self:stretch;font-size:1.5rem;line-height:1.4;font-weight:600;color:${t.navy}}
.kerja p{color:${t.text3};max-width:30em}
.data{background:${t.soft};padding:96px 0 112px}
.data .w{display:flex;flex-wrap:wrap;align-items:flex-start;gap:32px 72px}
.data h2{flex:1 1 280px}
.data dl{flex:2.4 1 560px;min-width:0;padding:${card(12, 2, 20)} ${card(24, 3, 40)};border-radius:28px;background:${t.paper}}
.data div div{display:flex;flex-wrap:wrap;gap:4px 32px;padding:20px 0}
.data div+div{border-top:1px solid ${t.rule}}
.data dt{flex:1 1 200px;font-size:1.125rem;line-height:1.6;font-weight:400;color:${t.text2}}
.data dd{flex:2 1 320px;min-width:0;font-weight:600;color:${t.navy};overflow-wrap:anywhere}
.perlu{background:${t.paper};padding:96px 0 120px}
.perlu .kartu{align-items:flex-start;gap:16px;padding:${card(28, 3.4, 48)}}
.perlu .tua{flex:1.3 1 460px}
.muda{flex:1 1 380px;background:${t.soft}}
.perlu h3{font-size:2.125rem;line-height:1.15;text-wrap:balance}
.tua p{max-width:26em}
.muda p{color:${t.text3};max-width:24em}
.perlu .btn{margin-top:12px;min-height:60px;padding:0 30px}

.soal{padding:48px 0 112px}
.soal .w{display:flex;flex-wrap:wrap;align-items:flex-start;gap:40px 72px}
aside{flex:1 1 320px;min-width:0;display:flex;flex-direction:column;gap:28px}
aside nav{display:flex;flex-direction:column;gap:4px}
aside nav a{display:inline-flex;align-items:center;min-height:48px;font-weight:700;font-size:1.3125rem}
.belum{display:flex;flex-direction:column;align-items:flex-start;gap:12px;padding:26px 24px;border-radius:28px;background:${t.navy};color:${t.onNavy}}
.belum p:first-child{font-size:1.75rem;line-height:1.15;color:${t.paper}}
.belum .btn{margin-top:8px;padding:0 20px;font-size:1.1875rem;white-space:nowrap}
.soal .isi{flex:999 1 560px;min-width:0;display:flex;flex-direction:column;gap:32px}
.soal .lebar{gap:24px;padding:${card(24, 3, 44)};scroll-margin-top:20px}
.soal h2{font-size:2.125rem}
.soal .jawab div{padding:24px 0}
.soal .jawab div:first-child{padding-top:0}
.soal .jawab div:last-child{padding-bottom:0}
.soal dt{font-size:1.4375rem}
.soal dd{max-width:36em}

.kaki{background:${t.navy};color:${t.onNavy};font-size:1rem;line-height:1.65}
.kaki .w{padding-top:64px;padding-bottom:40px;display:flex;flex-direction:column;gap:40px}
.atas{display:flex;flex-wrap:wrap;justify-content:space-between;gap:40px 64px}
.siapa-kami{flex:2 1 420px;min-width:0;display:flex;flex-direction:column;gap:14px}
.siapa-kami p{max-width:38em}
.siapa-kami p:first-child{font-size:1.75rem;line-height:1.1;color:${t.paper}}
.kaki nav{flex:1 1 300px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 28px;align-content:start}
.kaki a{display:inline-flex;align-items:center;min-height:48px;margin:-2px 0;color:${t.paper};font-weight:700}
.hubungi{flex:1 1 240px;display:flex;flex-direction:column;gap:4px}
.hubungi p:first-child{margin-bottom:6px;font-weight:700;font-size:1.25rem;color:${t.paper}}
.hubungi p:last-child{margin-top:6px}
.bawah{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px 28px;padding-top:24px;border-top:1px solid ${t.navyRule}}

@media (max-width:69.99rem){.h-beranda>.w{gap:64px 56px}.gambar{max-width:640px}.lencana{left:-8px}}
@media (max-width:47.99rem){
.banding{overflow:visible;border:0;background:none;border-radius:0}
table,tbody,tr,th,td{display:block}
thead{position:absolute;left:-9999px}
tbody tr{margin-bottom:16px;padding:20px;border:1px solid ${t.rule};border-radius:24px;background:${t.paper}}
tbody tr>*{padding:0;border:0}
tbody th{font-size:1.375rem;line-height:1.3}
tbody td{margin-top:12px;padding:12px 16px;border-radius:14px;background:none}
tbody td:empty{display:none}
td::before{content:attr(data-k);display:block;font-size:1rem;font-weight:700;color:${t.text2}}}
@media (max-width:39.99rem){
main>section:not(.hero,.ajak,.kontak){padding-top:56px;padding-bottom:64px}
.hero>.w{padding-top:40px}
#depot{padding:40px 0 64px}
#peralatan{padding:56px 0 64px}
.daftar .nomor{font-size:1.1875rem}
.lencana{width:160px;height:160px;top:-36px}
.lencana b,.lencana .besar{font-size:1.625rem}
.harga .angka,.group .tua .angka{font-size:3rem}
.petak div{gap:5px}
.b-bogor{left:60%}
.belum .btn{white-space:normal}
.perlu .btn{padding:10px 16px;font-size:1.125rem;text-align:center}
.kontak .w,.ajak .w,.h-konsultasi>.w{padding-bottom:64px}
.saring .isian{flex-basis:100%}}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}*,*::before,*::after{animation:none!important;transition:none!important}}
`.replace(/\n/g, '');

const sheets = { live: sheet(basePath('live')), preview: sheet(basePath('preview')) };
const hash = (css: string): string => `'sha256-${createHash('sha256').update(css).digest('base64')}'`;

/** The sheet for a mode, and its CSP source: a hash, so the policy needs no unsafe-inline. */
export const cssFor = (mode: SiteMode): string => (mode === 'live' ? sheets.live : sheets.preview);
export const cssHashFor = (mode: SiteMode): string => hash(cssFor(mode));

/** The live (site host) sheet. */
export const CSS: string = sheets.live;
export const CSS_HASH = hash(CSS);
