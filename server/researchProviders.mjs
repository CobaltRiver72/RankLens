// ---------------------------------------------------------------------------
// The calls behind the four research reads (docs/COMPETITOR-RESEARCH.md), one function per source and feature. Each makes its requests
// through the daily spend ceiling (`reserve`, BEFORE the request) and the DataForSEO ledger (`dfsFetch`), and answers plain rows. Nothing
// here stores anything and nothing runs on its own: server/research.mjs plans, asks, calls these and stores.
//
//   DataForSEO  Labs ranked_keywords / domain_intersection   POST /v3/dataforseo_labs/google/{ranked_keywords,domain_intersection}/live
//               Labs relevant_pages                          POST /v3/dataforseo_labs/google/relevant_pages/live
//               Labs historical_rank_overview                POST /v3/dataforseo_labs/google/historical_rank_overview/live
//               Backlinks history                            POST /v3/backlinks/history/live          (rank_scale one_hundred)
//               Backlinks, broken                            POST /v3/backlinks/backlinks/live        (filters is_broken = true)
//               Each answer's own `cost` is what is recorded.
//   Ahrefs      GET /v3/site-explorer/{organic-keywords,top-pages,domain-rating-history,metrics-history,refdomains-history,broken-backlinks}
//               Units are read back from /v3/subscription-info/limits-and-usage around a whole read (the caller does that).
//
// `ctx`: { fetchImpl, env, reserve(c) -> { ok, reason? } }. A `stopped` reason means the ceiling (or an error after some rows) ended the
// read: what was fetched is returned, and the caller says so.
// ---------------------------------------------------------------------------

import { dfsFetch } from "./dfsClient.mjs";
import { dataforseoBase } from "../companion/providers/dataforseo.mjs";
import { AHREFS_MIN_UNITS, DFS, LABS_MAX_ROWS, ahrefsRowUnits } from "../src/lib/research/prices.ts";

const US = 2840;
const LANG = "en";

export const host = (raw) =>
  String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#:].*$/, "") || null;
const today = () => new Date().toISOString().slice(0, 10);
/** The day for a request: the caller's clock (tests, and the server's), else the real one. */
const dayOf = (ctx) => (ctx.today ? ctx.today() : today());
const monthOfDate = (d) => (/^\d{4}-\d{2}/.test(String(d ?? "")) ? String(d).slice(0, 7) : null);
const isoDay = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v ?? "")) ? String(v).slice(0, 10) : null);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const usdCost = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

// --- DataForSEO -------------------------------------------------------------------------------------------------------------------

const dfsAuth = (env) => "Basic " + Buffer.from(`${env.DATAFORSEO_LOGIN}:${env.DATAFORSEO_PASSWORD}`).toString("base64");

/** One DataForSEO POST: reserved first, the answer's `cost` returned. Throws on a failed task; `stopped` set when the ceiling refused. */
async function dfsPost(ctx, path, task, expected) {
  const verdict = await ctx.reserve({ dataforseoUsd: expected });
  if (!verdict.ok) return { stopped: verdict.reason, cost: 0, result: null };
  // The base the rest of DataForSEO uses (DATAFORSEO_SANDBOX, a local DATAFORSEO_BASE_URL), not a hard-coded host.
  const res = await dfsFetch(`${dataforseoBase(ctx.env)}${path}`, { method: "POST", headers: { authorization: dfsAuth(ctx.env), "content-type": "application/json" }, body: JSON.stringify([task]) }, { fetchImpl: ctx.fetchImpl, expected });
  const json = await res.json().catch(() => null);
  const t = json?.tasks?.[0];
  if (!res.ok || !t || t.status_code !== 20000) {
    throw new Error(`DataForSEO: ${t?.status_message || json?.status_message || `HTTP ${res.status}`}${t?.status_code ? ` (${t.status_code})` : ""}`);
  }
  return { cost: usdCost(t.cost), result: t.result?.[0] ?? {}, stopped: null };
}

/**
 * `dfsPost` for a read that makes several requests: a failure comes back as { error } instead of throwing, so the caller keeps what the
 * earlier requests already fetched (and paid for). Only a failure of the FIRST request, when nothing was fetched yet, is thrown by the caller.
 */
async function dfsTry(ctx, path, task, expected) {
  try {
    return await dfsPost(ctx, path, task, expected);
  } catch (e) {
    return { error: String(e?.message || e), cost: 0, result: null, stopped: null };
  }
}

const serpEl = (el) => (el && typeof el === "object" ? (el.organic && typeof el.organic === "object" ? el.organic : el) : null);
const absUrl = (domain, u, rel) => (u ? String(u) : rel ? `https://${domain}${String(rel).startsWith("/") ? "" : "/"}${rel}` : null);

/** Keyword gap, DataForSEO: the competitor's organic keywords (top 20), highest volume first. */
export async function gapDataforseo(ctx, { domain, clientDomain, rows, method = "ranked" }) {
  const out = [];
  let spent = 0;
  let requests = 0;
  let stopped = null;
  let error = null;
  let total = null;
  const want = Math.max(1, Math.min(rows, LABS_MAX_ROWS));
  const cost = (n) => +(DFS.labsRequest + n * DFS.labsRow).toFixed(4);
  if (method === "intersection") {
    // 1) keywords the competitor ranks for and the client does not (Labs' own view); 2) keywords both rank for, the client beyond the top 10.
    const base = { target1: domain, target2: clientDomain, location_code: US, language_code: LANG, item_types: ["organic"], limit: want, order_by: ["keyword_data.keyword_info.search_volume,desc"] };
    const calls = [
      { ...base, intersections: false, filters: [["first_domain_serp_element.rank_group", "<=", 20]] },
      { ...base, intersections: true, filters: [["first_domain_serp_element.rank_group", "<=", 20], "and", ["second_domain_serp_element.rank_group", ">", 10]] },
    ];
    for (const task of calls) {
      const got = await dfsTry(ctx, "/v3/dataforseo_labs/google/domain_intersection/live", task, cost(want));
      if (got.error) {
        // The second call failed after the first was paid for: its rows are kept and the read says it stopped short.
        if (!requests) throw new Error(got.error);
        stopped = got.error;
        error = got.error;
        break;
      }
      if (got.stopped) {
        stopped = got.stopped;
        break;
      }
      requests++;
      spent += got.cost;
      total = got.result.total_count ?? total;
      for (const i of got.result.items ?? []) {
        const first = serpEl(i.first_domain_serp_element);
        const second = serpEl(i.second_domain_serp_element);
        out.push({ keyword: i.keyword_data?.keyword, position: num(first?.rank_group), url: absUrl(domain, first?.url), volume: num(i.keyword_data?.keyword_info?.search_volume), traffic: num(first?.etv), cpc: num(i.keyword_data?.keyword_info?.cpc), clientPosition: num(second?.rank_group) });
      }
    }
    return { rows: out, total, requests, stopped, ...(error ? { error } : {}), spent: { dataforseoUsd: +spent.toFixed(4) } };
  }
  for (let offset = 0; offset < want; offset += LABS_MAX_ROWS) {
    const n = Math.min(LABS_MAX_ROWS, want - offset);
    const task = { target: domain, location_code: US, language_code: LANG, item_types: ["organic"], ignore_synonyms: true, limit: n, offset, filters: ["ranked_serp_element.serp_item.rank_group", "<=", 20], order_by: ["keyword_data.keyword_info.search_volume,desc"] };
    const got = await dfsTry(ctx, "/v3/dataforseo_labs/google/ranked_keywords/live", task, cost(n));
    if (got.error) {
      // A later page failed: the pages already paid for are kept.
      if (!requests) throw new Error(got.error);
      stopped = got.error;
      error = got.error;
      break;
    }
    if (got.stopped) {
      stopped = got.stopped;
      break;
    }
    requests++;
    spent += got.cost;
    total = got.result.total_count ?? total;
    const items = got.result.items ?? [];
    for (const i of items) {
      const s = i.ranked_serp_element?.serp_item;
      out.push({ keyword: i.keyword_data?.keyword, position: num(s?.rank_group), url: absUrl(domain, s?.url, s?.relative_url), volume: num(i.keyword_data?.keyword_info?.search_volume), traffic: num(s?.etv), cpc: num(i.keyword_data?.keyword_info?.cpc) });
    }
    if (items.length < n) break;
  }
  return { rows: out, total, requests, stopped, ...(error ? { error } : {}), spent: { dataforseoUsd: +spent.toFixed(4) } };
}

/** Top pages, DataForSEO: relevant_pages (traffic and keyword count; it names no top keyword: the caller fills it from stored keywords). */
export async function pagesDataforseo(ctx, { domain, rows }) {
  const n = Math.max(1, Math.min(rows, LABS_MAX_ROWS));
  const task = { target: domain, location_code: US, language_code: LANG, item_types: ["organic"], ignore_synonyms: true, limit: n, order_by: ["metrics.organic.etv,desc"] };
  const got = await dfsPost(ctx, "/v3/dataforseo_labs/google/relevant_pages/live", task, +(DFS.labsRequest + n * DFS.labsRow).toFixed(4));
  if (got.stopped) return { rows: [], total: null, requests: 0, stopped: got.stopped, spent: { dataforseoUsd: 0 } };
  const out = (got.result.items ?? []).map((i) => ({ url: i.page_address, traffic: num(i.metrics?.organic?.etv), keywords: num(i.metrics?.organic?.count), value: num(i.metrics?.organic?.estimated_paid_traffic_cost) }));
  return { rows: out, total: got.result.total_count ?? null, requests: 1, stopped: null, spent: { dataforseoUsd: +got.cost.toFixed(4) } };
}

/** Authority, DataForSEO: Labs historical_rank_overview (traffic, keywords) and Backlinks history (rank 0-100, referring domains), by month. */
export async function authorityDataforseo(ctx, { domain, from }) {
  const months = new Map();
  const at = (m) => months.get(m) ?? months.set(m, { month: m }).get(m);
  let spent = 0;
  let requests = 0;
  const nMonths = Math.max(1, Math.round((Date.parse(`${dayOf(ctx)}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / (30.4 * 86_400_000)) + 1);
  const hist = await dfsPost(ctx, "/v3/dataforseo_labs/google/historical_rank_overview/live", { target: domain, location_code: US, language_code: LANG, date_from: from }, +(DFS.historicalRequest + nMonths * DFS.historicalRow).toFixed(4));
  if (hist.stopped) return { points: [], requests, stopped: hist.stopped, spent: { dataforseoUsd: 0 } };
  requests++;
  spent += hist.cost;
  for (const i of hist.result.items ?? []) {
    if (!i.year || !i.month) continue;
    const m = `${i.year}-${String(i.month).padStart(2, "0")}`;
    const p = at(m);
    p.orgTraffic = num(i.metrics?.organic?.etv);
    p.orgKeywords = num(i.metrics?.organic?.count);
  }
  let stopped = null;
  let error = null;
  const back = await dfsPost(ctx, "/v3/backlinks/history/live", { target: domain, date_from: from, date_to: dayOf(ctx), rank_scale: "one_hundred" }, +(DFS.backlinksRequest + nMonths * DFS.backlinksRow).toFixed(4)).catch((e) => ({ error: e }));
  if (back.error) {
    stopped = String(back.error?.message || back.error);
    error = stopped;
  } else if (back.stopped) stopped = back.stopped;
  else {
    requests++;
    spent += back.cost;
    for (const i of back.result.items ?? []) {
      const m = monthOfDate(i.date);
      if (!m) continue;
      const p = at(m);
      p.rank = num(i.rank);
      p.refdomains = num(i.referring_domains);
      p.backlinks = num(i.backlinks);
    }
  }
  const points = [...months.values()].filter((p) => p.month >= from.slice(0, 7)).sort((a, b) => a.month.localeCompare(b.month));
  return { points, requests, stopped, ...(error ? { error } : {}), spent: { dataforseoUsd: +spent.toFixed(4) } };
}

/** Broken backlinks, DataForSEO: the backlinks endpoint filtered to broken targets; kept when the page answers 404 or 410. */
export async function brokenDataforseo(ctx, { domain, rows }) {
  const out = [];
  let spent = 0;
  let requests = 0;
  let stopped = null;
  let error = null;
  for (let offset = 0; offset < rows; offset += 1000) {
    const n = Math.min(1000, rows - offset);
    const task = { target: domain, mode: "as_is", filters: ["is_broken", "=", true], order_by: ["rank,desc"], limit: n, offset, include_subdomains: true, backlinks_status_type: "live" };
    const got = await dfsTry(ctx, "/v3/backlinks/backlinks/live", task, +(DFS.backlinksRequest + n * DFS.backlinksRow).toFixed(4));
    if (got.error) {
      // A later page failed: the pages already paid for are kept.
      if (!requests) throw new Error(got.error);
      stopped = got.error;
      error = got.error;
      break;
    }
    if (got.stopped) {
      stopped = got.stopped;
      break;
    }
    requests++;
    spent += got.cost;
    const items = got.result.items ?? [];
    for (const i of items) {
      const status = num(i.url_to_status_code);
      if (status !== 404 && status !== 410) continue;
      out.push({ urlFrom: i.url_from, urlTo: i.url_to, domainFrom: host(i.domain_from || i.url_from), status, anchor: i.anchor ?? "", dr: null, firstSeen: isoDay(i.first_seen), lastSeen: isoDay(i.last_seen) });
    }
    if (items.length < n) break;
  }
  return { rows: out, requests, stopped, ...(error ? { error } : {}), spent: { dataforseoUsd: +spent.toFixed(4) } };
}

// --- Ahrefs -------------------------------------------------------------------------------------------------------------------------

/** One Ahrefs GET, reserved first (`units` is the estimate). Throws on an error answer. */
async function ahrefsGet(ctx, path, params, units) {
  const verdict = await ctx.reserve({ ahrefsUnits: units });
  if (!verdict.ok) return { stopped: verdict.reason, json: null };
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "").map(([k, v]) => [k, String(v)]));
  const res = await ctx.fetchImpl(`https://api.ahrefs.com/v3/site-explorer/${path}?${qs}`, { headers: { authorization: `Bearer ${ctx.env.AHREFS_API_KEY}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`Ahrefs: ${json?.error?.message || (typeof json?.error === "string" ? json.error : null) || json?.message || `HTTP ${res.status}`}`);
  return { json, stopped: null };
}
const est = (rows, kind, env) => Math.max(AHREFS_MIN_UNITS, rows * ahrefsRowUnits(kind, env));

/** Keyword gap, Ahrefs: the competitor's organic keywords in the top 20, by volume. */
export async function gapAhrefs(ctx, { domain, rows, country = "us" }) {
  const got = await ahrefsGet(
    ctx,
    "organic-keywords",
    { target: domain, mode: "subdomains", protocol: "both", country, date: dayOf(ctx), select: "keyword,best_position,best_position_url,volume,sum_traffic,cpc", where: JSON.stringify({ field: "best_position", is: ["lte", 20] }), order_by: "volume:desc", limit: rows },
    est(rows, "organic-keywords", ctx.env),
  );
  if (got.stopped) return { rows: [], total: null, requests: 0, stopped: got.stopped, spent: {} };
  const out = (got.json?.keywords ?? []).map((k) => ({ keyword: k.keyword, position: num(k.best_position), url: k.best_position_url ?? null, volume: num(k.volume), traffic: num(k.sum_traffic), cpc: num(k.cpc) == null ? null : k.cpc / 100 }));
  return { rows: out, total: null, requests: 1, stopped: null, spent: {} };
}

/** Top pages, Ahrefs: traffic, keywords and the top keyword of each page. */
export async function pagesAhrefs(ctx, { domain, rows, country = "us" }) {
  const got = await ahrefsGet(
    ctx,
    "top-pages",
    { target: domain, mode: "subdomains", protocol: "both", country, date: dayOf(ctx), select: "url,sum_traffic,keywords,top_keyword,top_keyword_best_position,top_keyword_volume,value", order_by: "sum_traffic:desc", limit: rows },
    est(rows, "top-pages", ctx.env),
  );
  if (got.stopped) return { rows: [], total: null, requests: 0, stopped: got.stopped, spent: {} };
  const out = (got.json?.pages ?? []).map((p) => ({ url: p.url, traffic: num(p.sum_traffic), keywords: num(p.keywords), topKeyword: p.top_keyword ?? null, topPosition: num(p.top_keyword_best_position), topVolume: num(p.top_keyword_volume), value: num(p.value) == null ? null : p.value / 100 }));
  return { rows: out, total: null, requests: 1, stopped: null, spent: {} };
}

/** Authority, Ahrefs: Domain Rating, organic traffic and referring domains by month (three requests). */
export async function authorityAhrefs(ctx, { domain, from }) {
  const months = new Map();
  const at = (m) => months.get(m) ?? months.set(m, { month: m }).get(m);
  const base = { target: domain, date_from: from, date_to: dayOf(ctx), history_grouping: "monthly" };
  const minimum = est(1, "history", ctx.env);
  let requests = 0;
  const dr = await ahrefsGet(ctx, "domain-rating-history", base, minimum);
  if (dr.stopped) return { points: [], requests, stopped: dr.stopped, spent: {} };
  requests++;
  for (const r of dr.json?.domain_ratings ?? []) {
    const m = monthOfDate(r.date);
    if (m) at(m).dr = num(r.domain_rating);
  }
  let stopped = null;
  let error = null;
  const met = await ahrefsGet(ctx, "metrics-history", { ...base, mode: "subdomains", protocol: "both" }, minimum).catch((e) => ({ error: e }));
  if (met.error) {
    stopped = String(met.error?.message || met.error);
    error = stopped;
  } else if (met.stopped) stopped = met.stopped;
  else {
    requests++;
    for (const r of met.json?.metrics ?? []) {
      const m = monthOfDate(r.date);
      if (!m) continue;
      const p = at(m);
      p.orgTraffic = num(r.org_traffic);
      p.paidTraffic = num(r.paid_traffic);
    }
    const ref = await ahrefsGet(ctx, "refdomains-history", { ...base, mode: "subdomains", protocol: "both" }, minimum).catch((e) => ({ error: e }));
    if (ref.error) {
      stopped = String(ref.error?.message || ref.error);
      error = stopped;
    } else if (ref.stopped) stopped = ref.stopped;
    else {
      requests++;
      for (const r of ref.json?.refdomains ?? []) {
        const m = monthOfDate(r.date);
        if (m) at(m).refdomains = num(r.refdomains);
      }
    }
  }
  const points = [...months.values()].filter((p) => p.month >= from.slice(0, 7)).sort((a, b) => a.month.localeCompare(b.month));
  return { points, requests, stopped, ...(error ? { error } : {}), spent: {} };
}

/** Broken backlinks, Ahrefs: links whose target page answers 404 or 410. */
export async function brokenAhrefs(ctx, { domain, rows }) {
  const where = { or: [{ field: "http_code_target", is: ["eq", 404] }, { field: "http_code_target", is: ["eq", 410] }] };
  const got = await ahrefsGet(
    ctx,
    "broken-backlinks",
    { target: domain, mode: "subdomains", protocol: "both", aggregation: "similar_links", select: "url_from,url_to,anchor,http_code_target,domain_rating_source,first_seen_link,last_visited", where: JSON.stringify(where), order_by: "domain_rating_source:desc", limit: rows },
    est(rows, "broken-backlinks", ctx.env),
  );
  if (got.stopped) return { rows: [], requests: 0, stopped: got.stopped, spent: {} };
  const out = (got.json?.backlinks ?? [])
    .filter((b) => b.http_code_target == null || b.http_code_target === 404 || b.http_code_target === 410)
    .map((b) => ({ urlFrom: b.url_from, urlTo: b.url_to, domainFrom: host(b.url_from), status: num(b.http_code_target), anchor: b.anchor ?? "", dr: num(b.domain_rating_source), firstSeen: isoDay(b.first_seen_link), lastSeen: isoDay(b.last_visited) }));
  return { rows: out, requests: 1, stopped: null, spent: {} };
}

/** Ahrefs' units used so far (the account's API key, else the workspace): read before and after a whole read. Free. Null when it cannot be read. */
export async function ahrefsUsage({ fetchImpl, env }) {
  try {
    const r = await fetchImpl("https://api.ahrefs.com/v3/subscription-info/limits-and-usage", { headers: { authorization: `Bearer ${env.AHREFS_API_KEY}` } });
    const j = await r.json();
    return j?.limits_and_usage?.units_usage_api_key ?? j?.limits_and_usage?.units_usage_workspace ?? null;
  } catch {
    return null;
  }
}
