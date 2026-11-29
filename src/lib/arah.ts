// AI-15 S4 design gate: which direction a preview shows. Anything but "b" is A, so a plain link is today's look.
export type Arah = 'a' | 'b';
export const arahOf = (v: string | string[] | undefined): Arah => ((Array.isArray(v) ? v[0] : v) === 'b' ? 'b' : 'a');
