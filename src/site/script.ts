// AI-15 (PR-S3): the one script of the public site, hand-written, no framework, served as a file with a content hash
// (src/app/situs/skrip). It counts the page view and the WhatsApp clicks (first-party, no cookie, no storage), closes the
// phone menu, filters the depot list by region and name on /depot and, where the Konsultasi form is, runs it: ask the AI
// web for a token (code CLOSED = show the closed copy, send nothing), post the JSON to the lead route, show the per-field refusals. Plain DOM only: text goes in through textContent.
import { createHash } from 'node:crypto';

export const SCRIPT = `(function(){
var s=document.currentScript,D=s.dataset,A=D.ai||'',g=function(i){return document.getElementById(i)};
function hit(k){fetch(D.hit,{method:'POST',keepalive:true,headers:{'content-type':'application/json'},body:JSON.stringify({p:D.slug,k:k})}).catch(function(){})}
hit('VIEW');
document.addEventListener('click',function(e){if(e.target.closest&&e.target.closest('a[data-wa]'))hit('WA_CLICK')});
var m=document.querySelector('.menu');
m.addEventListener('click',function(e){if(e.target.closest('a'))m.open=false});
document.addEventListener('keydown',function(e){if(e.key=='Escape'&&m.open){m.open=false;m.firstChild.focus()}});
var q=g('cari-depot');
if(q){
var R='semua',P=document.querySelectorAll('[data-pilih]'),W=document.querySelectorAll('[data-wilayah]');
var T=function(){
var k=q.value.toLowerCase().trim(),n=0;
W.forEach(function(w){var a=0;w.querySelectorAll('li').forEach(function(l){l.hidden=(R!='semua'&&R!=w.dataset.wilayah)||l.textContent.toLowerCase().indexOf(k)<0;if(!l.hidden)a++});w.hidden=!a;n+=a});
P.forEach(function(b){b.setAttribute('aria-pressed',b.dataset.pilih==R?'true':'false')});
g('depot-ringkas').textContent='Menampilkan '+n+' nama depot.';g('depot-kosong').hidden=n>0};
P.forEach(function(b){b.addEventListener('click',function(){R=b.dataset.pilih;T()})});
q.addEventListener('input',T);
g('depot-ulang').addEventListener('click',function(){R='semua';q.value='';T();q.focus()});
if(q.value)T()
}
var f=g('konsul-form');
if(!f)return;
var st=g('konsul-status'),tk='',N=['fullName','phone','locationText','locationOwnership','capitalRange','startPlan','consent'];
function say(t){st.textContent=t;st.hidden=!t;if(t)st.focus()}
function siap(){g('konsul').classList.remove('muat')}
fetch(A+'/api/public/lead-token',{cache:'no-store'}).then(function(r){
if(!r.ok)throw 0;
return r.json().then(function(j){if(j.code=='CLOSED'){g('konsul-tutup').hidden=false;siap();return}tk=j.token;f.hidden=false;siap()})
}).catch(function(){siap();say('Formulir belum bisa dimuat. Muat ulang halaman ini.')});
var M={LIMIT:'Terlalu banyak percobaan. Coba lagi nanti.',TOKEN:'Muat ulang halaman ini, lalu coba lagi.',EXPIRED:'Formulir sudah kedaluwarsa. Muat ulang halaman ini.',TOO_FAST:'Isi formulir dengan tenang, lalu kirim lagi.',BUSY:'Formulir sedang ramai. Coba lagi besok.',ORIGIN:'Formulir tidak bisa dikirim dari halaman ini.'},F={fullName:'Tulis nama lengkap Anda, tanpa tautan.',phone:'Tulis nomor WhatsApp yang aktif, contoh: 0812 3456 7890.',consent:'Centang persetujuan untuk melanjutkan.',locationText:'Tulis kecamatan dan kota, contoh: Setu, Kab. Bekasi.',locationOwnership:'Pilih salah satu keadaan lokasi depot.'};
f.addEventListener('submit',function(e){
e.preventDefault();
var b={formToken:tk,consentVersion:f.dataset.v,kantor_url:f.elements.kantor_url.value,consent:f.elements.consent.checked,src:new URLSearchParams(location.search).get('src')||''},x=f.elements.kirim;
N.slice(0,6).forEach(function(n){b[n]=f.elements[n].value});
x.disabled=true;say('');
fetch(A+'/api/public/leads',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(function(r){
return r.json().catch(function(){return{}}).then(function(j){
if(r.ok){f.hidden=true;say('Terima kasih. Sales Hydromart akan menghubungi Anda.');hit('FORM_SENT');return}
var first=null,er=j.errors||{};
N.forEach(function(n){var m=er[n]||(n=='consent'?er.consentVersion:''),p=g('e-'+n);p.textContent=m?F[n]||'Periksa isian ini.':'';p.hidden=!m;var el=n=='locationOwnership'?g('f-'+n):f.elements[n];if(n!='locationOwnership')el.setAttribute('aria-invalid',m?'true':'false');if(m&&!first)first=el});
if(first){say('Periksa isian yang ditandai.');first.focus()}else say(M[j.code]||'Formulir belum terkirim. Coba lagi sebentar.')
})}).catch(function(){say('Formulir belum terkirim. Coba lagi sebentar.')}).then(function(){x.disabled=false})
})
})()`;

/** The file name carries the content hash, so the file may be cached for a year and a change ships under a new name. */
export const SCRIPT_FILE = `${createHash('sha256').update(SCRIPT).digest('hex').slice(0, 16)}.js`;
