// The public site's look: the redesign the owner approved in December 2026. Every colour lives in the "site" group of
// src/styles/hydromart-tokens.json; css.test.ts checks the pairs that carry text against WCAG AA.
// The focus ring is the design's amber with a navy band inside it, because amber alone is 1.8:1 on white.
import tokens from '@/styles/hydromart-tokens.json';

export const THEME = tokens.site;
