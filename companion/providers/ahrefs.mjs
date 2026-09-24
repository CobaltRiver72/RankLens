// Ahrefs API v3 — official REST API (docs.ahrefs.com), billed to the caller's
// OWN Ahrefs account. Two endpoints, deliberately kept separate because their
// cost model differs:
//
//   • domain-rating-free — GET /v3/public/domain-rating-free
//     FREE (0 API units), current Domain Rating only. Confirmed live: returns
//     {domain_rating:{domain_rating,license,warning}}. NOTE: Ahrefs is removing
//     unauthenticated access to this endpoint on 2026-08-10 — we always send
//     the bearer token so this keeps working before and after that date.
//
//   • domain-traffic — GET /v3/site-explorer/metrics
//     PAID, 10 API units per request (confirmed in Ahrefs' docs), draws from
//     the account's shared monthly unit pool (not a per-call dollar charge).
//     Returns {metrics:{org_traffic,org_keywords,paid_traffic,...}}.
//
//   • usageInfo — GET /v3/subscription-info/limits-and-usage
//     FREE, lets the app show "this will use N of your Y remaining units"
//     before a paid check runs, and surface the monthly reset date.

const BASE = "https://api.ahrefs.com";

function authHeader(apiKey) {
  return "Bearer " + apiKey;
}

async function ahrefsRequest(path, apiKey, signal) {
  const res = await fetch(BASE + path, {
    headers: { authorization: authHeader(apiKey) },
    signal,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* fall through — handled by guards below */
  }
  if (!res.ok) {
    const msg = json?.error?.message || json?.message || `HTTP ${res.status}`;
    throw new Error(`Ahrefs ${path} failed: ${msg}`);
  }
  return json || {};
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function errResult(item, kind, error) {
  return { id: item.id, domain: item.domain, kind, checkedAt: Date.now(), unitsUsed: 0, error: String(error) };
}

/**
 * FREE — current Domain Rating only. Sequential (one request per domain);
 * Ahrefs' v3 API has no batch form for this endpoint.
 * @param {{id:string,domain:string}[]} items
 * @param {string} apiKey
 * @param {(r:object)=>void} [onResult]
 * @returns {Promise<object[]>}
 */
export async function domainRatingFree(items, apiKey, onResult, signal) {
  const out = [];
  for (const item of items) {
    if (signal?.aborted) break;
    let r;
    try {
      const qs = new URLSearchParams({ target: item.domain });
      const json = await ahrefsRequest(`/v3/public/domain-rating-free?${qs}`, apiKey, signal);
      const dr = json?.domain_rating?.domain_rating;
      r = {
        id: item.id,
        domain: item.domain,
        kind: "dr-free",
        checkedAt: Date.now(),
        unitsUsed: 0,
        domainRating: typeof dr === "number" ? dr : undefined,
      };
    } catch (e) {
      r = errResult(item, "dr-free", e?.message || e);
    }
    out.push(r);
    if (onResult) onResult(r);
  }
  return out;
}

/** API units Ahrefs charges per site-explorer/metrics request (per their docs). */
export const UNITS_PER_TRAFFIC_CALL = 10;

/**
 * PAID — 10 units/request, drawn from the account's shared monthly pool.
 * @param {{id:string,domain:string}[]} items
 * @param {string} apiKey
 * @param {(r:object)=>void} [onResult]
 * @returns {Promise<object[]>}
 */
export async function domainTraffic(items, apiKey, onResult, signal) {
  const date = todayIso();
  const out = [];
  for (const item of items) {
    // Checked before EVERY paid call: a cancelled sweep stops spending at the
    // next domain, instead of paying for the rest with nobody left to read it.
    if (signal?.aborted) break;
    let r;
    try {
      // mode=subdomains: a bare domain (no scheme) under "mode=domain" silently
      // excludes www/other subdomains — Ahrefs' own docs warn about this.
      const qs = new URLSearchParams({ target: item.domain, date, mode: "subdomains", protocol: "both" });
      const json = await ahrefsRequest(`/v3/site-explorer/metrics?${qs}`, apiKey, signal);
      const m = json?.metrics || {};
      r = {
        id: item.id,
        domain: item.domain,
        kind: "traffic",
        checkedAt: Date.now(),
        unitsUsed: UNITS_PER_TRAFFIC_CALL,
        orgTraffic: typeof m.org_traffic === "number" ? m.org_traffic : undefined,
        orgKeywords: typeof m.org_keywords === "number" ? m.org_keywords : undefined,
        paidTraffic: typeof m.paid_traffic === "number" ? m.paid_traffic : undefined,
      };
    } catch (e) {
      r = errResult(item, "traffic", e?.message || e);
    }
    out.push(r);
    if (onResult) onResult(r);
  }
  return out;
}

/**
 * FREE — subscription plan + unit usage for this API key, so the app can show
 * real remaining-budget numbers before a paid check runs.
 * @param {string} apiKey
 */
export async function usageInfo(apiKey) {
  const json = await ahrefsRequest("/v3/subscription-info/limits-and-usage", apiKey);
  const u = json?.limits_and_usage || {};
  return {
    subscription: u.subscription ?? null,
    usageResetDate: u.usage_reset_date ?? null,
    unitsLimitWorkspace: u.units_limit_workspace ?? null,
    unitsUsageWorkspace: u.units_usage_workspace ?? null,
    unitsLimitApiKey: u.units_limit_api_key ?? null,
    unitsUsageApiKey: u.units_usage_api_key ?? null,
  };
}
