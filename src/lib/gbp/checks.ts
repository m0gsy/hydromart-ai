/**
 * AI-20: what we will not put on Google, beyond the content rules (`contentChecks`, `breaksContentRules`) that
 * still apply to a post: a length limit, no phone-like digit run or email (the privacy filter as a checker) and no
 * URL in the text (a post carries one fixed call-to-action URL instead).
 */
import { hidePersonalData } from '@/lib/llm/privacy';

export const POST_MAX = 1400;
export const REPLY_MAX = 1000;
export type GbpChecks = { length: boolean; personal: boolean; url: boolean };

const URL_LIKE = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|id|co|net|org|io)\b/i;

export function gbpChecks(text: string, kind: 'post' | 'reply'): GbpChecks {
  const max = kind === 'post' ? POST_MAX : REPLY_MAX;
  return { length: text.trim().length >= 1 && text.length <= max, personal: hidePersonalData([text]).count === 0, url: !URL_LIKE.test(text) };
}

export const gbpChecksPass = (c: GbpChecks): boolean => c.length && c.personal && c.url;
