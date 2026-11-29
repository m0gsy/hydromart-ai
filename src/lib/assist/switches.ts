// AI-19/27: the app-side switches. Both must be set (blank = off): ASSIST_NOTICE_OK only once the
// lawyer's privacy notice is live. Actions answer 404 and buttons stay hidden while this is false.
export type AssistEnv = Record<string, string | undefined>;

const on = (v: string | undefined): boolean => v?.trim().toLowerCase() === 'true';

export const assistReady = (env: AssistEnv = process.env): boolean => on(env.ASSIST_ENABLED) && on(env.ASSIST_NOTICE_OK);

/** AI-19b: what an HQ person may be told about the gate: the NAMES of what is missing, never a value. */
export function assistMissing(env: AssistEnv = process.env): string[] {
  const missing: string[] = [];
  if (!on(env.ASSIST_ENABLED)) missing.push('ASSIST_ENABLED');
  if (!on(env.ASSIST_NOTICE_OK)) missing.push('ASSIST_NOTICE_OK');
  if (!env.LLM_PERSONAL_DATA_VENDORS?.trim()) missing.push('LLM_PERSONAL_DATA_VENDORS');
  const routes = (env.LLM_ROUTES ?? '').split(',').map((r) => r.trim().split('=')[0]);
  for (const purpose of ['agent:cs-faq', 'agent:sales-asisten']) if (!routes.includes(purpose)) missing.push(`LLM_ROUTES ${purpose}`);
  return missing;
}
