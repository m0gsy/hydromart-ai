// The public site's look, "Desain Akrab" (AK-5a): the HYDROMART blue on white sections alternating with a light grey one, Plus Jakarta Sans.
// Blue #0066cc is 5.6:1 on white and 5.0:1 on the grey; links use the darker #0060c2 (6.1:1 on white).
// Orange #d2671a never carries text: the note text is the dark orange #963c05 on its tint (7:1).
// Geometric only: the 12 px card, the 10 px control. No shadow, no gradient.
export const BRAND = '#0066cc';
export const THEME = {
  ground: '#f2f4f7', surface: '#ffffff', ink: '#10161f', muted: '#424c5a', rule: '#e1e5ea', paper: '#ffffff',
  link: '#0060c2', hover: '#10161f', btn: '#0066cc', btnHover: '#0060c2', onBtn: '#ffffff', info: '#e8f1fc',
  warn: '#963c05', warnBg: '#fff0e4',
} as const;
