import type { WaTemplateCategory } from '@/generated/prisma/client';
import type { WaLine } from './config';
import { WA3_TEMPLATES } from './sales/templates';

/**
 * The templates number 2 may send, by name. Meta's approval state lives in wa_templates; the
 * names, parameter counts and the exact text the owner submits live here. `cs_lanjutan` is the one
 * out-of-window template (a CS agent continuing an earlier chat): UTILITY, no parameter. If Meta
 * reclassifies it as MARKETING it stays blocked until the owner decides: number 2 sends no marketing.
 */
export const WA2_TEMPLATES = {
  cs_lanjutan: {
    language: 'id',
    category: 'UTILITY',
    bodyParams: 0,
    text: 'Halo, tim CS Hydromart ingin melanjutkan percakapan sebelumnya. Balas pesan ini supaya kami bisa membantu. Balas STOP untuk berhenti menerima pesan.',
  },
} as const;


const BY_LINE = { CS: WA2_TEMPLATES, SALES: WA3_TEMPLATES } as const;
export type WaTemplateName = keyof typeof WA2_TEMPLATES | keyof typeof WA3_TEMPLATES;
export type TemplateDef = { language: 'id'; category: WaTemplateCategory; bodyParams: number; text: string };

/** The definition of `name` on `line`, or null when that line does not own it (number 2 can never send a `sales_*` template). */
export const templateOf = (line: WaLine, name: string): TemplateDef | null => (Object.hasOwn(BY_LINE[line], name) ? (BY_LINE[line] as Record<string, TemplateDef>)[name]! : null);

