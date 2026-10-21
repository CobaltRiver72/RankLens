// ---------------------------------------------------------------------------
// Google Analytics (GA4) calls, with `fetch` only (no Google SDK) and the one Google token RankLens already holds (companion/gsc.mjs).
//
//   const ga4 = createGa4Google({ getToken, hasAnalytics });
//   await ga4.accountSummaries();            // the properties the login can see
//   await ga4.property("123456789");         // time zone, currency, created
//   await ga4.keyEvents("123456789");        // the property's key events (GA4's "conversions")
//   await ga4.dataStreams("123456789");      // web streams: the site's default URL, used to match a client's domain
//   await ga4.report("123456789", { dimensions, metrics, start, end, dimensionFilter })  // runReport, paged, with the quota Google returns
//
// Admin API: analyticsadmin.googleapis.com/v1beta. Data API: analyticsdata.googleapis.com/v1beta. Both need analytics.readonly.
//
// A failure says what to do, in plain words ("the login can't see this property: ask for Viewer access"), and carries `status` and
// `code` so the pass can tell "wait" (429, 5xx: retried here with jittered backoff, capped) from "stop" (403: waiting will not help).
// Nothing here writes, and nothing here is called unless the owner connected Google and a property.
// ---------------------------------------------------------------------------

const ADMIN = "https://analyticsadmin.googleapis.com/v1beta";
const DATA = "https://analyticsdata.googleapis.com/v1beta";

/** An Analytics failure: `code` is one of no-permission, not-enabled, not-found, quota, busy, expired, bad-request, failed. */
export class Ga4Error extends Error {
  constructor(message, { status = 0, code = "failed", retryable = false } = {}) {
    super(message);
    this.name = "Ga4Error";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

/** The plain-words error for a Google answer. */
export function explain(status, body, what = "Google Analytics") {
  const raw = String(body?.error?.message || body?.error_description || body?.error || "").trim();
  const reason = String(body?.error?.status || "");
  if (status === 401) return new Ga4Error("Google says the login has expired. Reconnect Google in Imports.", { status, code: "expired" });
  if (status === 403 && /has not been used in project|is disabled|accessNotConfigured|SERVICE_DISABLED/i.test(`${raw} ${JSON.stringify(body?.error?.details ?? "")}`)) {
    return new Ga4Error(`${what} is not switched on in the Google Cloud project RankLens logs in with. Enable the Google Analytics Data API and the Google Analytics Admin API (docs/GA4-SETUP.md).`, { status, code: "not-enabled" });
  }
  if (status === 403 && /insufficient authentication scopes|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(`${raw} ${reason}`)) {
    return new Ga4Error("The Analytics permission was not granted. Reconnect Google in Imports and leave Analytics ticked.", { status, code: "no-permission" });
  }
  if (status === 403) return new Ga4Error("The connected Google login can't see this property. Ask for Viewer access to it on the client's Google Analytics, then try again.", { status, code: "no-permission" });
  if (status === 404) return new Ga4Error("Google Analytics has no such property for this login. Check the property number, or ask for Viewer access.", { status, code: "not-found" });
  if (status === 429) return new Ga4Error(`Google Analytics says too many requests${raw ? ` (${raw})` : ""}. RankLens waits and tries again.`, { status, code: "quota", retryable: true });
  if (status >= 500) return new Ga4Error(`Google Analytics had a problem on its side (${status}). RankLens tries again later.`, { status, code: "busy", retryable: true });
  if (status === 400) return new Ga4Error(`Google Analytics refused the request${raw ? `: ${raw}` : ""}.`, { status, code: "bad-request" });
  return new Ga4Error(`Google Analytics answered ${status}${raw ? `: ${raw}` : ""}.`, { status, code: "failed" });
}

/** A retryable failure: Google's "slow down" (429), a 5xx, or a network error. A 403 is not worth waiting for. */
export function isRetryable(e) {
  if (e instanceof Ga4Error) return e.retryable;
  const status = Number(e?.status);
  if (status === 429 || status >= 500) return true;
  if (status >= 400) return false;
  return true; // a network failure says nothing about the request
}

/** "20260412" (GA4's date) → "2026-04-12". */
export function isoOfGa4Date(d) {
  const s = String(d);
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : s;
}

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Google's propertyQuota → what the store keeps: tokens used and left today. Null when Google sent none.
 * @returns {{ tokensUsed: number, tokensLeft: number, perDay: number, hourLeft: number|null } | null}
 */
export function quotaOf(propertyQuota) {
  const day = propertyQuota?.tokensPerDay;
  if (!day) return null;
  const used = num(day.consumed);
  const left = num(day.remaining);
  return { tokensUsed: used, tokensLeft: left, perDay: used + left, hourLeft: propertyQuota?.tokensPerHour ? num(propertyQuota.tokensPerHour.remaining) : null };
}

/**
 * @param {{
 *   getToken: () => Promise<string>,
 *   hasAnalytics?: () => boolean,
 *   fetchFn?: typeof fetch,
 *   sleep?: (ms:number) => Promise<void>,
 *   random?: () => number,
 *   retryDelaysMs?: number[],
 *   maxDelayMs?: number,
 *   maxInFlight?: number,
 *   pageSize?: number,
 *   log?: Pick<Console,"warn"|"log">,
 * }} o
 */
export function createGa4Google({ getToken, hasAnalytics = () => true, fetchFn = (...a) => fetch(...a), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random, retryDelaysMs = [2_000, 8_000, 30_000, 60_000], maxDelayMs = 90_000, maxInFlight = 10, pageSize = 100_000, log = console } = {}) {
  // At most `maxInFlight` calls at once (Google allows 10 at once per property).
  let inFlight = 0;
  const waiting = [];
  const stats = { calls: 0, retries: 0, lastError: null };
  const acquire = () =>
    inFlight < maxInFlight
      ? (inFlight++, Promise.resolve())
      : new Promise((resolve) => waiting.push(resolve));
  const release = () => {
    const next = waiting.shift();
    if (next) next();
    else inFlight--;
  };

  /** Full jitter, capped: half to full of the step, never more than maxDelayMs. */
  const delayFor = (attempt) => Math.min(maxDelayMs, Math.round(retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)] * (0.5 + random() * 0.5)));

  async function once(method, url, body) {
    if (!hasAnalytics()) throw new Ga4Error("Analytics permission not granted: Reconnect Google in Imports and leave Analytics ticked.", { code: "no-permission" });
    const token = await getToken();
    stats.calls++;
    let res;
    try {
      res = await fetchFn(url, {
        method,
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (e) {
      throw new Ga4Error(`Could not reach Google Analytics (${e?.message || e}).`, { code: "busy", retryable: true });
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) throw explain(res.status, json);
    return json ?? {};
  }

  /** One call, retried on 429 / 5xx / network with jittered, capped waits. A 403 or 400 is the answer, not retried. */
  async function call(method, url, body) {
    await acquire();
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          return await once(method, url, body);
        } catch (e) {
          if (!(e instanceof Ga4Error) || !e.retryable || attempt >= retryDelaysMs.length) {
            stats.lastError = String(e?.message || e);
            throw e;
          }
          stats.retries++;
          const wait = delayFor(attempt);
          log.warn(`[ga4] ${e.message} Waiting ${Math.round(wait / 1000)} s, then retrying (${attempt + 1}/${retryDelaysMs.length}).`);
          await sleep(wait);
        }
      }
    } finally {
      release();
    }
  }

  async function pages(urlOf, pick) {
    const out = [];
    let pageToken = "";
    for (let i = 0; i < 50; i++) {
      const j = await call("GET", urlOf(pageToken));
      out.push(...(pick(j) ?? []));
      pageToken = j.nextPageToken || "";
      if (!pageToken) break;
    }
    return out;
  }

  const idOf = (id) => {
    const s = String(id ?? "").replace(/^properties\//, "").trim();
    if (!/^\d{3,}$/.test(s)) throw new Ga4Error(`"${id}" is not a Google Analytics property number (digits only, from Admin → Property details).`, { code: "bad-request" });
    return s;
  };

  return {
    stats: () => ({ ...stats }),

    /** The properties the login can see: [{ propertyId, name, account, accountName }]. */
    async accountSummaries() {
      const accounts = await pages(
        (t) => `${ADMIN}/accountSummaries?pageSize=200${t ? `&pageToken=${encodeURIComponent(t)}` : ""}`,
        (j) => j.accountSummaries,
      );
      const out = [];
      for (const a of accounts) {
        for (const p of a.propertySummaries ?? []) {
          out.push({ propertyId: String(p.property ?? "").replace(/^properties\//, ""), name: p.displayName ?? "", account: String(a.account ?? "").replace(/^accounts\//, ""), accountName: a.displayName ?? "" });
        }
      }
      return out.filter((p) => p.propertyId);
    },

    /** One property's details: { propertyId, name, timeZone, currency, createdAt }. */
    async property(propertyId) {
      const id = idOf(propertyId);
      const j = await call("GET", `${ADMIN}/properties/${id}`);
      return { propertyId: id, name: j.displayName ?? "", timeZone: j.timeZone || "America/Los_Angeles", currency: j.currencyCode || "USD", createdAt: j.createTime ? String(j.createTime).slice(0, 10) : null };
    },

    /** The property's key events: [{ eventName, custom, createdAt }]. */
    async keyEvents(propertyId) {
      const id = idOf(propertyId);
      const list = await pages(
        (t) => `${ADMIN}/properties/${id}/keyEvents?pageSize=200${t ? `&pageToken=${encodeURIComponent(t)}` : ""}`,
        (j) => j.keyEvents,
      );
      return list.map((k) => ({ eventName: k.eventName, custom: !!k.custom, createdAt: k.createTime ? String(k.createTime).slice(0, 10) : null })).filter((k) => k.eventName);
    },

    /** The property's data streams: [{ type, name, measurementId, uri, host }] (web streams carry the site's default URL). */
    async dataStreams(propertyId) {
      const id = idOf(propertyId);
      const list = await pages(
        (t) => `${ADMIN}/properties/${id}/dataStreams?pageSize=200${t ? `&pageToken=${encodeURIComponent(t)}` : ""}`,
        (j) => j.dataStreams,
      );
      return list.map((s) => {
        const uri = s.webStreamData?.defaultUri ?? "";
        let host = "";
        try {
          host = uri ? new URL(/^https?:\/\//i.test(uri) ? uri : `https://${uri}`).hostname.replace(/^www\./, "").toLowerCase() : "";
        } catch {
          host = "";
        }
        return { type: s.type ?? "", name: s.displayName ?? "", measurementId: s.webStreamData?.measurementId ?? null, uri, host };
      });
    },

    /**
     * runReport, every page of it. `dimensions` and `metrics` are GA4 names; `start`/`end` are the property's own days ("2026-04-01").
     * Returns { rows: [{ dims: {date, ...}, metrics: {sessions, ...} }], flags, quota, timeZone }:
     *   dims.date is ISO; flags = { otherRow, sampled, thresholded } (Google folded rare rows into "(other)", sampled the answer,
     *   or withheld small counts); quota = what the property has left today (null when Google did not say).
     */
    async report(propertyId, { dimensions, metrics, start, end, dimensionFilter, orderBys }) {
      const id = idOf(propertyId);
      const out = { rows: [], flags: { otherRow: false, sampled: false, thresholded: false }, quota: null, timeZone: null };
      for (let offset = 0, guard = 0; guard < 200; guard++) {
        const j = await call("POST", `${DATA}/properties/${id}:runReport`, {
          dateRanges: [{ startDate: start, endDate: end }],
          dimensions: dimensions.map((name) => ({ name })),
          metrics: metrics.map((name) => ({ name })),
          ...(dimensionFilter ? { dimensionFilter } : {}),
          ...(orderBys ? { orderBys } : {}),
          limit: String(pageSize),
          offset: String(offset),
          returnPropertyQuota: true,
          keepEmptyRows: false,
        });
        const dh = (j.dimensionHeaders ?? []).map((h) => h.name);
        const mh = (j.metricHeaders ?? []).map((h) => h.name);
        for (const r of j.rows ?? []) {
          const dims = {};
          const mets = {};
          (r.dimensionValues ?? []).forEach((v, i) => {
            dims[dh[i] ?? dimensions[i]] = v?.value ?? "";
          });
          (r.metricValues ?? []).forEach((v, i) => {
            mets[mh[i] ?? metrics[i]] = num(v?.value);
          });
          if (dims.date) dims.date = isoOfGa4Date(dims.date);
          out.rows.push({ dims, metrics: mets });
        }
        const md = j.metadata ?? {};
        if (md.dataLossFromOtherRow) out.flags.otherRow = true;
        if (Array.isArray(md.samplingMetadatas) && md.samplingMetadatas.length) out.flags.sampled = true;
        if (md.subjectToThresholding) out.flags.thresholded = true;
        if (md.timeZone) out.timeZone = md.timeZone;
        out.quota = quotaOf(j.propertyQuota) ?? out.quota;
        const total = num(j.rowCount);
        offset += (j.rows ?? []).length;
        if (!(j.rows ?? []).length || offset >= total) break;
      }
      return out;
    },
  };
}

/** The production wiring: the one Google token (companion/gsc.mjs), and the Analytics permission it reports. */
export async function defaultGa4Google(opts = {}) {
  const gsc = await import("../companion/gsc.mjs");
  return createGa4Google({ getToken: () => gsc.getAccessToken(), hasAnalytics: () => gsc.hasScope(gsc.SCOPE_ANALYTICS), ...opts });
}
