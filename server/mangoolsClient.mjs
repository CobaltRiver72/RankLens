// ---------------------------------------------------------------------------
// Mangools API (https://api.mangools.com/v3): the one place that talks to it.
// Checked against their OpenAPI spec on 2026-10-21.
//
//   Auth        header X-Access-Token: <key> (from the account's API token page).
//   Backlinks   GET /linkminer/links?url=&page=&links_per_domain=&source=. Up to 500
//               links a page; every returned link is drawn from the plan's monthly
//               "Backlink rows" pool (`links` in /kwfinder/limits). An identical
//               request within 24 hours is served from cache and costs nothing.
//   Limits      GET /kwfinder/limits (free): the pools with what is left and `reset`
//               (seconds until reset). With no key, or a key that matches no account,
//               it answers 200 with nothing left, so it cannot prove a key works:
//               GET /kwfinder/requests (free, needs auth) does that.
//   Rate limits At most 3 requests per 30 seconds per pool, so: one request at a time,
//               at least 11 seconds between requests to the same pool. A 429 with
//               type "RateLimit" says `retry_after` (and a Retry-After header): wait
//               that long and send the same request again. A 429 with type
//               "CreditLimit" means the pool is spent: waiting never clears it. The
//               gateway can also answer 429 with an HTML page (no retry_after).
//
// Nothing here knows about RankLens: server/backlinkPull.mjs and server/apiKeys.mjs
// call it. Keys are read from the env passed in (never logged, never returned).
// ---------------------------------------------------------------------------

export const MANGOOLS_BASE = "https://api.mangools.com/v3";
export const LINKS_PAGE = 500;
/** Spacing between two requests to the links pool (the spec asks for at least 11 seconds). */
export const LINKS_GAP_MS = 11_000;
const MAX_RETRIES = 3;
/** The longest one wait is allowed to be, whatever the answer asks for. */
const MAX_WAIT_S = 120;
/** A 429 that says nothing about how long (the gateway's HTML page): its limit is per second, so a short wait. */
const UNTOLD_WAIT_S = 10;

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Spaces requests to one pool: `pace()` resolves once at least `gapMs` has passed since the previous
 * request was let through, and callers are let through one at a time, in order.
 */
export function createGate({ sleep = realSleep, now = Date.now, gapMs = LINKS_GAP_MS } = {}) {
  let last = null;
  let chain = Promise.resolve();
  return {
    sleep,
    pace() {
      const turn = chain.then(async () => {
        if (last != null) {
          const wait = last + gapMs - now();
          if (wait > 0) await sleep(wait);
        }
        last = now();
      });
      chain = turn.catch(() => {});
      return turn;
    },
  };
}

/** The gate every real request goes through, so a monthly re-pull and a person's pull can never overlap in time. */
export const sharedGate = createGate();

export class MangoolsError extends Error {
  constructor(message, { status = null, type = null } = {}) {
    super(message);
    this.name = "MangoolsError";
    this.status = status;
    this.type = type;
  }
}

const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

/**
 * GET one Mangools path (with its query string) and return the parsed JSON.
 * `paced`: the request draws on the links pool, so it waits for its turn on the gate first.
 * A RateLimit 429 waits and sends the same request again (up to 3 times); a CreditLimit 429 throws
 * { type: "CreditLimit" } at once; any other failure throws the API's own message.
 */
export async function mangoolsGet(pathAndQuery, { env = process.env, fetchImpl = globalThis.fetch, gate = sharedGate, paced = false } = {}) {
  for (let attempt = 0; ; attempt++) {
    if (paced) await gate.pace();
    const res = await fetchImpl(`${MANGOOLS_BASE}${pathAndQuery}`, { headers: { "x-access-token": env.MANGOOLS_API_KEY ?? "", accept: "application/json" } });
    const text = await res.text().catch(() => "");
    const body = parse(text);
    const err = body?.error;
    if (res.status === 429) {
      if (err?.type === "CreditLimit") throw new MangoolsError("Mangools: this month's backlink rows on the plan are used up", { status: 429, type: "CreditLimit" });
      if (attempt >= MAX_RETRIES) throw new MangoolsError(`Mangools: still rate limited after waiting ${MAX_RETRIES} times`, { status: 429, type: "RateLimit" });
      const header = Number(res.headers?.get?.("retry-after"));
      const told = Number(err?.retry_after) || (header > 0 ? header : 0);
      await gate.sleep(Math.min(told || UNTOLD_WAIT_S, MAX_WAIT_S) * 1000);
      continue;
    }
    if (res.status === 401) throw new MangoolsError(`Mangools doesn't accept this key${err?.message ? ` (${String(err.message).slice(0, 80)})` : ""}`, { status: 401, type: err?.type ?? "AuthError" });
    if (!res.ok) throw new MangoolsError(`Mangools: ${String(err?.message || text.slice(0, 120) || `HTTP ${res.status}`).slice(0, 200)}`, { status: res.status, type: err?.type ?? null });
    if (body == null) throw new MangoolsError(`Mangools answered something that isn't JSON (HTTP ${res.status})`, { status: res.status });
    return body;
  }
}

/**
 * The plan's Backlink rows (the `links` pool): how many are left this month, the monthly total, and the
 * seconds until the pool is full again. Free. A pool the answer doesn't carry reads as nothing left, as
 * Mangools itself answers a missing or unknown key.
 */
export async function mangoolsRowsLeft(opts = {}) {
  const body = await mangoolsGet("/kwfinder/limits", { ...opts, paced: false });
  const links = body?.resources?.links;
  const n = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return { rowsLeft: n(links?.remaining) ?? 0, rowsLimit: n(links?.limit), resetsInSeconds: n(links?.reset) };
}
