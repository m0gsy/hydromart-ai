// The public site's look, "Fresh Flow" (owner's pick at gate G4, 29 Nov 2026): the customer brand of hydromart.id's apps, teal on warm cream.
// Teal #0c97ac is 3.3:1 on the cream, so it never carries text: only borders, the dot and the focus ring (3:1 for non-text).
// Text is ink, muted (4.5:1 and up on cream and white) or deep teal; buttons are white on #0a7f92 (4.7:1).
// Amber #b97d10 is 3.1:1 on its tint, so the note text is the danger red (5.8:1) on the amber tint.
// Typographic and geometric only: the dot, the pill, the 16 px card. No shadow, no gradient, no image.
export const TEAL = '#0c97ac';
export const THEME = {
  ground: '#faf9f5', surface: '#ffffff', ink: '#16282e', muted: '#64757c', rule: '#e9e7df', paper: '#ffffff',
  link: '#0b4d57', hover: '#16282e', btn: '#0a7f92', btnHover: '#0b4d57', onBtn: '#ffffff', info: '#e4f5f7',
  warn: '#b3261e', warnBg: '#faf1de',
  extra:
    `:focus-visible{outline-color:${TEAL}}` +
    `.kepala{border-bottom-color:#e9e7df}` +
    `.merek{letter-spacing:-.01em}` +
    `.merek::before{content:"";width:.75rem;height:.75rem;border-radius:50%;background:${TEAL};margin-right:.5rem}` +
    `main{max-width:46rem;padding-top:3rem}` +
    `h1{font-size:clamp(2rem,6vw,3rem);line-height:1.1;letter-spacing:-.02em;font-weight:800;padding-top:1rem;border-top:.25rem solid ${TEAL};max-width:30ch}` +
    `h2{font-weight:700;letter-spacing:-.01em}` +
    `.angka{background:#e4f5f7;border:1px solid #e9e7df;border-radius:1rem;padding:1rem 1.25rem}` +
    `.catatan{border-radius:.5rem;border:1px solid #b97d10}` +
    `.tombol{border-radius:999px;padding:.5rem 1.5rem;border-color:#0a7f92}` +
    `.tombol:hover{border-color:#0b4d57}` +
    `.tombol.kedua{border-color:#0a7f92;color:#0b4d57}` +
    `.isian input:not([type=checkbox]),.isian select{border-radius:.75rem;border-width:1px;background:#ffffff}` +
    `details{border:1px solid #e9e7df;border-radius:1rem;background:#ffffff;padding:.25rem 1rem;margin-bottom:.5rem}` +
    `.kaki{color:#16282e}`,
} as const;
