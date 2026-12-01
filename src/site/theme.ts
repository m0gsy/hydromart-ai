// The public site's look, "Desain Akrab" (owner's pick, 1 Dec 2026): the HYDROMART blue on a light grey ground, system fonts for now.
// Blue #0066cc is 5.6:1 on white and 5.0:1 on the grey ground; links use the darker #0060c2 (6.1:1 on white).
// Orange #d2671a never carries text: the note text is the dark orange #963c05 on its tint (7:1).
// Typographic and geometric only: the dot, the pill, the 16 px card. No shadow, no gradient, no image.
export const BRAND = '#0066cc';
export const THEME = {
  ground: '#f2f4f7', surface: '#ffffff', ink: '#10161f', muted: '#424c5a', rule: '#e1e5ea', paper: '#ffffff',
  link: '#0060c2', hover: '#10161f', btn: '#0066cc', btnHover: '#0060c2', onBtn: '#ffffff', info: '#e8f1fc',
  warn: '#963c05', warnBg: '#fff0e4',
  extra:
    `:focus-visible{outline-color:${BRAND}}` +
    `.kepala{border-bottom-color:#e1e5ea}` +
    `.merek{letter-spacing:-.01em}` +
    `.merek::before{content:"";width:.75rem;height:.75rem;border-radius:50%;background:${BRAND};margin-right:.5rem}` +
    `main{max-width:46rem;padding-top:3rem}` +
    `h1{font-size:clamp(2rem,6vw,3rem);line-height:1.1;letter-spacing:-.02em;font-weight:800;padding-top:1rem;border-top:.25rem solid ${BRAND};max-width:30ch}` +
    `h2{font-weight:700;letter-spacing:-.01em}` +
    `.angka{background:#e8f1fc;border:1px solid #e1e5ea;border-radius:1rem;padding:1rem 1.25rem}` +
    `.catatan{border-radius:.5rem;border:1px solid #d2671a}` +
    `.tombol{border-radius:999px;padding:.5rem 1.5rem;border-color:#0066cc}` +
    `.tombol:hover{border-color:#0060c2}` +
    `.tombol.kedua{border-color:#0066cc;color:#0060c2}` +
    `.isian input:not([type=checkbox]),.isian select{border-radius:.75rem;border-width:1px;background:#ffffff}` +
    `details{border:1px solid #e1e5ea;border-radius:1rem;background:#ffffff;padding:.25rem 1rem;margin-bottom:.5rem}` +
    `.kaki{color:#10161f}`,
} as const;
