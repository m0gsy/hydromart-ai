/**
 * AI-20: the Google Business Profile adapter, the only code that knows Google. A port (`GbpClient`) and a fetch
 * adapter with an injected `fetchImpl`. Fixed hosts, 10 s timeout, redirects never followed, one retry of a 401
 * with a fresh token (the second 401 is permanent). The job retries, not the adapter.
 *
 * Nothing here logs a body, header, token or review text: a failure is `gbp: <op> <status> <code>`. Per review only
 * name, star rating, comment, create/update time and whether a reply exists are read; the reviewer's name and
 * photo are not. API paths are from memory of Google's v4 / Business Information APIs: re-read at onboarding;
 * they are isolated here so that is the only place to change.
 */
import { type FetchImpl, type GbpFailure, type GbpResult, failureOf, logFailure, readJson, send } from './result';
import type { TokenSource } from './token';

const INFO_HOST = 'https://mybusinessbusinessinformation.googleapis.com/v1';
const V4_HOST = 'https://mybusiness.googleapis.com/v4';
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const REVIEW_NAME = /^accounts\/[A-Za-z0-9_-]+\/locations\/[A-Za-z0-9_-]+\/reviews\/[A-Za-z0-9_-]+$/;
const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

export type GbpLocationInfo = { name: string; title: string; verified: boolean };
export type GbpReviewInfo = { name: string; rating: number; comment: string | null; createTime: string; updateTime: string; hasReply: boolean; /** The text of the reply on Google, when there is one. */ replyComment?: string | null };
export type GbpPost = { summary: string; ctaUrl: string };

/**
 * The two writes (putReply, createLocalPost) must only be called after gbpConfig().ready, gbp_state.paused = false
 * and the agent kill switch `agent:reputasi` are all checked (AI-20b and AI-20c); this adapter does not check them.
 */
export interface GbpClient {
  listLocations(): Promise<GbpResult<GbpLocationInfo[]>>;
  listReviews(location: string, pageToken?: string): Promise<GbpResult<{ reviews: GbpReviewInfo[]; nextPageToken?: string }>>;
  /** One review as it is on Google now (AI-20c reads it right before a reply is sent). */
  getReview(reviewName: string): Promise<GbpResult<GbpReviewInfo>>;
  putReply(reviewName: string, comment: string): Promise<GbpResult<null>>;
  createLocalPost(location: string, post: GbpPost): Promise<GbpResult<{ name: string; searchUrl: string | null }>>;
}

const bad = (op: string, status = 200): GbpFailure => {
  const f: GbpFailure = { ok: false, permanent: true, status, code: 'BAD_INPUT' };
  logFailure(op, f);
  return f;
};

export function createGbpClient(opts: { tokens: TokenSource; accountId: string; fetchImpl?: FetchImpl }): GbpClient {
  const fetchImpl: FetchImpl = opts.fetchImpl ?? ((url, init) => fetch(url, init));
  const account = ID.test(opts.accountId) ? opts.accountId : '';
  // "locations/123" (Business Information) or "accounts/9/locations/123" (v4): both name the same place.
  const locationId = (name: string) => /^(?:accounts\/[A-Za-z0-9_-]+\/)?locations\/([A-Za-z0-9_-]{1,64})$/.exec(name)?.[1];

  async function call<T>(op: string, url: string, init: { method: string; body?: unknown }, read: (json: unknown) => T): Promise<GbpResult<T>> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const t = await opts.tokens.get(attempt > 0);
      if (!t.ok) return t;
      const res = await send(fetchImpl, url, {
        method: init.method,
        headers: { authorization: `Bearer ${t.token}`, ...(init.body === undefined ? {} : { 'content-type': 'application/json' }) },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
      if (!(res instanceof Response)) {
        logFailure(op, res);
        return res;
      }
      if (res.status === 401 && attempt === 0) continue;
      if (!res.ok) {
        const f = await failureOf(res);
        logFailure(op, f);
        return f;
      }
      try {
        const body = await readJson(res).catch(() => ({ tooBig: false as const, json: undefined }));
        if (body.tooBig) {
          const big: GbpFailure = { ok: false, permanent: true, status: res.status, code: 'BAD_RESPONSE' };
          logFailure(op, big);
          return big;
        }
        return { ok: true, data: read(body.json ?? {}) };
      } catch {
        const f: GbpFailure = { ok: false, permanent: false, status: res.status, code: 'BAD_RESPONSE' };
        logFailure(op, f);
        return f;
      }
    }
    /* istanbul ignore next: the loop always returns */
    return { ok: false, permanent: true, status: 401, code: 'HTTP_401' };
  }

  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const readReview = (r: unknown): GbpReviewInfo | null => {
    const o = r as { name?: unknown; starRating?: unknown; comment?: unknown; createTime?: unknown; updateTime?: unknown; reviewReply?: unknown };
    const rating = STARS[str(o.starRating)];
    if (!rating || !str(o.name)) return null;
    const comment = str(o.comment);
    return { name: str(o.name), rating, comment: comment === '' ? null : comment, createTime: str(o.createTime), updateTime: str(o.updateTime) || str(o.createTime), hasReply: Boolean(o.reviewReply), replyComment: str((o.reviewReply as { comment?: unknown } | undefined)?.comment) || null };
  };
  return {
    listLocations() {
      if (!account) return Promise.resolve(bad('locations'));
      const url = `${INFO_HOST}/accounts/${account}/locations?readMask=name,title,metadata&pageSize=100`;
      return call('locations', url, { method: 'GET' }, (j) => {
        const rows = (j as { locations?: unknown[] }).locations ?? [];
        return rows.flatMap((r) => {
          const o = r as { name?: unknown; title?: unknown; metadata?: { hasVoiceOfMerchant?: unknown } };
          // hasVoiceOfMerchant: the place is verified and the account controls it (re-read at onboarding).
          return locationId(str(o.name)) ? [{ name: str(o.name), title: str(o.title), verified: o.metadata?.hasVoiceOfMerchant === true }] : [];
        });
      });
    },
    listReviews(location, pageToken) {
      const id = locationId(location);
      if (!account || !id) return Promise.resolve(bad('reviews'));
      const page = pageToken === undefined ? '' : `&pageToken=${encodeURIComponent(pageToken)}`;
      return call('reviews', `${V4_HOST}/accounts/${account}/locations/${id}/reviews?pageSize=50${page}`, { method: 'GET' }, (j) => {
        const body = j as { reviews?: unknown[]; nextPageToken?: unknown };
        const reviews = (body.reviews ?? []).flatMap((r) => readReview(r) ?? []);
        return { reviews, ...(typeof body.nextPageToken === 'string' && body.nextPageToken ? { nextPageToken: body.nextPageToken } : {}) };
      });
    },
    getReview(reviewName) {
      if (!REVIEW_NAME.test(reviewName)) return Promise.resolve(bad('review'));
      return call('review', `${V4_HOST}/${reviewName}`, { method: 'GET' }, (j) => {
        const r = readReview(j);
        if (!r) throw new Error('no review');
        return r;
      });
    },
    putReply(reviewName, comment) {
      if (!REVIEW_NAME.test(reviewName)) return Promise.resolve(bad('reply'));
      return call('reply', `${V4_HOST}/${reviewName}/reply`, { method: 'PUT', body: { comment } }, () => null);
    },
    createLocalPost(location, post) {
      const id = locationId(location);
      if (!account || !id) return Promise.resolve(bad('post'));
      const body = { languageCode: 'id', topicType: 'STANDARD', summary: post.summary, callToAction: { actionType: 'LEARN_MORE', url: post.ctaUrl } };
      return call('post', `${V4_HOST}/accounts/${account}/locations/${id}/localPosts`, { method: 'POST', body }, (j) => {
        const o = j as { name?: unknown; searchUrl?: unknown };
        if (!str(o.name)) throw new Error('no post name');
        return { name: str(o.name), searchUrl: /^https:\/\//.test(str(o.searchUrl)) ? str(o.searchUrl) : null };
      });
    },
  };
}
