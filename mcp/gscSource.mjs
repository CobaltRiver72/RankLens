import { identityClassifier, IDENTITY_VERSION } from "../src/lib/identity/classifier.ts";
// ---------------------------------------------------------------------------
// Search Console data for ONE client and ONE date range, from the hosted
// server's lifetime store (/api/gsc/*, see server/gscApi.mjs).
//
// This replaces downloading the whole vault — 184 MB of every client — to
// answer a question about one of them. Each tool call is now one small request
// that names the client and the range; the server sums the stored days and
// returns just that. It also reaches past Google's 16 months: the store keeps
// every day it has ever fetched.
//
// Keyword classification (branded / intent / city) runs HERE, with the app's
// own src/lib/engine/enrich.ts rather than a copy of it, using the rules the
// browser pushes with each client. Node loads the .ts file directly (type
// stripping, Node 22.18+); it has only type imports.
// ---------------------------------------------------------------------------

import { authedFetch, vaultConfigured } from "./vaultSource.mjs";

const CLIENTS_TTL_MS = 5 * 60 * 1000;
let clientsCache = null; // { at, clients }
let availability = null; // { at, ok, reason }

async function api(path, params = {}, init = undefined) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  const res = await authedFetch(`/api/gsc/${path}${qs.size ? `?${qs}` : ""}`, init);
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = body?.message || body?.reason || body?.error || body?.code || `HTTP ${res.status}`;
    const e = new Error(`RankLens GSC store: ${msg}`);
    e.status = res.status;
    e.body = body;
    throw e;
  }
  return body;
}

/**
 * Whether the hosted server has the lifetime store. Checked once a minute; an
 * older deploy (or a runtime without node:sqlite) answers no, and the tools
 * fall back to the vault snapshots they used before.
 */
export async function gscStoreAvailable() {
  if (!vaultConfigured()) return false;
  if (availability && Date.now() - availability.at < 60_000) return availability.ok;
  try {
    const s = await api("status");
    availability = { at: Date.now(), ok: !!s.available, reason: s.reason };
  } catch (e) {
    availability = { at: Date.now(), ok: false, reason: String(e?.message || e) };
  }
  return availability.ok;
}

export async function gscClients() {
  if (clientsCache && Date.now() - clientsCache.at < CLIENTS_TTL_MS) return clientsCache.clients;
  const { clients } = await api("clients");
  clientsCache = { at: Date.now(), clients };
  return clients;
}

/** Same matching order as the server: id, exact name, name substring, domain. */
export async function resolveGscClient(name) {
  const clients = await gscClients();
  if (!name) {
    const withData = clients.filter((c) => c.stored?.daysWithData);
    if (withData.length === 1) return withData[0];
    throw new Error(`Multiple clients — pass project. Available: ${clients.map((c) => c.name).join(", ")}`);
  }
  const n = name.toLowerCase();
  const hit =
    clients.find((c) => c.clientId === name || c.projectId === name) ||
    clients.find((c) => c.name.toLowerCase() === n) ||
    clients.find((c) => c.name.toLowerCase().includes(n)) ||
    clients.find((c) => (c.domain || "").toLowerCase().includes(n));
  if (!hit) throw new Error(`Project "${name}" not found. Available: ${clients.map((c) => c.name).join(", ")}`);
  if (!hit.gscProperty) throw new Error(`${hit.name} has no Search Console property set in RankLens.`);
  return hit;
}

export const gsc = {
  summary: (client, start, end) => api("summary", { client: client.clientId, start, end }),
  queries: (client, start, end, o = {}) => api("queries", { client: client.clientId, start, end, ...o }),
  pages: (client, start, end, o = {}) => api("pages", { client: client.clientId, start, end, ...o }),
  queryPages: (client, start, end, o = {}) => api("query-pages", { client: client.clientId, start, end, ...o }),
  series: (client, start, end, o = {}) => api("series", { client: client.clientId, start, end, ...o }),
  devices: (client, start, end) => api("devices", { client: client.clientId, start, end }),
  countries: (client, start, end) => api("countries", { client: client.clientId, start, end }),
  queryUrls: (client, start, end, query) => api("query-urls", { client: client.clientId, start, end, query }),
  fleet: (start, end) => api("fleet", { start, end }),
  alerts: (o = {}) => api("alerts", { client: o.client?.clientId, fresh: o.fresh ? "1" : undefined }),
  googleProperties: () => api("google-properties"),
  connectPreview: (clientId, property) => api("connect", { client: clientId, property }),
  connect: (clientId, property) => api("connect", { client: clientId, property, confirm: property }, { method: "POST" }),
};

/** The GSC-store client for a project row (matched by project id), or null when it has no property/store. */
export async function gscClientForProject(projectId) {
  if (!(await gscStoreAvailable())) return null;
  const c = (await gscClients()).find((x) => x.projectId === projectId);
  return c?.gscProperty ? c : null;
}

// --- classification, with the app's own code --------------------------------

let enrichMod = null;
async function enrichModule() {
  if (!enrichMod) enrichMod = import("../src/lib/engine/enrich.ts");
  return enrichMod;
}

/**
 * A function that adds { branded, intent, geo, modifier } to a keyword row,
 * using the client's pushed rules (brand terms fall back to ones derived from
 * the name, as the app's rulesFor() does).
 */
export async function makeEnricher(client) {
  const { enrichQuery } = await enrichModule();
  const rules = client.rules ?? {};
  // The pushed rules come from the app's rulesFor (an emptied list stays empty); only a registry without rules falls back to the name.
  const brandTerms = rules.brandTerms !== undefined ? rules.brandTerms : [client.name];
  const classify=identityClassifier({...client,...client.rules?.identity,brandTerms});
  const isBranded=q=>classify(q)==="brand";
  const opts = { cities: rules.cities ?? [], services: rules.services ?? [] };
  return (row) => ({ ...row, ...enrichQuery(row.query, isBranded(row.query), opts),brandClass:classify(row.query),identityVersion:IDENTITY_VERSION });
}

/** URL exclusions from the client's rules, matching engine.mjs makeExcluder. */
export function excluderFor(client) {
  const patterns = (client.rules?.excludedPatterns ?? []).map((p) => p.toLowerCase());
  const pages = new Set((client.rules?.excludedPages ?? []).map((u) => u.toLowerCase()));
  if (!patterns.length && !pages.size) return null;
  return (url) => {
    const u = String(url).toLowerCase();
    return pages.has(u) || patterns.some((p) => p && u.includes(p));
  };
}

/**
 * Take the excluded pages' clicks and impressions out of a range's totals (audit #11), so a headline doesn't count the spam the
 * lists beside it leave out. CTR is recomputed and the position re-weighted without those impressions. `excluded` is the page
 * rows' sum; Search Console counts a search once per page, so it never takes the totals below zero.
 */
export function withoutExcluded(totals, pageRows, ex) {
  if (!ex || !totals) return totals;
  let clicks = 0;
  let impressions = 0;
  let posW = 0;
  for (const r of pageRows ?? []) {
    if (!ex(r.page)) continue;
    clicks += r.clicks;
    impressions += r.impressions;
    posW += (r.position || 0) * r.impressions;
  }
  if (!clicks && !impressions) return totals;
  const c = Math.max(0, (totals.clicks ?? 0) - clicks);
  const i = Math.max(0, (totals.impressions ?? 0) - impressions);
  const pos = totals.position && i > 0 ? Math.max(1, (totals.position * (totals.impressions ?? 0) - posW) / i) : i > 0 ? totals.position : null;
  return { ...totals, clicks: c, impressions: i, ctr: i ? c / i : 0, position: pos };
}

/** The store's summary for a range with the client's excluded pages taken out (one extra read only when it has exclusions). */
export async function summaryWithoutExcluded(client, start, end) {
  const res = await gsc.summary(client, start, end);
  const ex = excluderFor(client);
  if (!ex || !res.summary) return res;
  const pages = await gsc.pages(client, start, end, { limit: 50000 });
  return { ...res, summary: withoutExcluded(res.summary, pages.rows, ex) };
}

/**
 * Keywords whose every ranking page is excluded — hidden, as the app hides
 * them. Only costs a request when the client actually has exclusions.
 */
export async function excludedQueriesFor(client, start, end) {
  const ex = excluderFor(client);
  if (!ex) return new Set();
  // The app reads up to 1,000,000 keyword-by-page rows for this (lib/gsc/live.ts); the server's default is 50,000.
  const { rows } = await gsc.queryPages(client, start, end, { limit: 1000000 });
  const byQ = new Map();
  for (const r of rows) {
    const e = byQ.get(r.query) ?? { total: 0, excl: 0 };
    e.total++;
    if (ex(r.page)) e.excl++;
    byQ.set(r.query, e);
  }
  const out = new Set();
  for (const [q, c] of byQ) if (c.total > 0 && c.excl === c.total) out.add(q);
  return out;
}
