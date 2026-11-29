// AI-19/27: the app-side switches. Both must be set (blank = off): ASSIST_NOTICE_OK only once the
// lawyer's privacy notice is live. Actions answer 404 and buttons stay hidden while this is false.
export type AssistEnv = Record<string, string | undefined>;

const on = (v: string | undefined): boolean => v?.trim().toLowerCase() === 'true';

export const assistReady = (env: AssistEnv = process.env): boolean => on(env.ASSIST_ENABLED) && on(env.ASSIST_NOTICE_OK);
