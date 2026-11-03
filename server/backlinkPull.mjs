// ---------------------------------------------------------------------------
// Fetch backlinks from an API — a competitor's (stored in the market store) or
// the client's own (handed to the app, which imports them like an export).
// docs/COMPETITOR-PLAN.md, Phase 3.
//
//   DataForSEO  POST /v3/backlinks/backlinks/live (mode as_is, or one_per_domain)
//               1,000 rows a request, paged by `offset` (up to 20,000 rows);
//               $0.024 a request + $0.000036 a row; each response's own `cost`
//               is what is recorded, and its total_count says how many exist.
//   Ahrefs      GET /v3/site-explorer/all-backlinks. A plan caps the rows ONE
//               request returns (250 on the user's plan, 25 on Standard) and the
//               API has no offset or cursor, so it is paged by date: newest
//               first_seen first, then `where first_seen <= the last one seen`,
//               duplicates dropped. Units per row by column, at least 50 a
//               request; estimated before, read back from the account after.
//   Semrush     GET analytics/v1 type=backlinks | backlinks_refdomains, one
//               request (display_limit), 40 units a line.
//   Mangools    GET /v3/linkminer/links (LinkMiner), 500 links a page, paged by `page`,
//               one request at a time with 11 seconds between them (server/
//               mangoolsClient.mjs). No dollars: every returned link draws on the
//               plan's monthly Backlink rows. The rows left are read first (free) and
//               a pull that could exceed them is refused. Each page reserves 500 rows
//               through MAX_MANGOOLS_ROWS_PER_DAY.
//
// Each request reserves its estimate through the daily spend ceiling first;
// at the ceiling the fetch stops and keeps what it has, and says so. Nothing
// here runs on its own: a person (app) or Claude (MCP) starts a fetch after
// the estimate was shown. Keys come from process.env, which the saved API keys
// (server/apiKeys.mjs) or Hostinger's environment fill.
// ---------------------------------------------------------------------------

import { dfsFetch, dfsContext, runScope } from "./dfsClient.mjs";
import { logApiUse } from "./apiUseSink.mjs";
import { redactSecrets } from "./apiKeys.mjs";
import { LINKS_GAP_MS, LINKS_PAGE, MangoolsError, mangoolsGet, mangoolsRowsLeft, sharedGate } from "./mangoolsClient.mjs";

export const PULL_SOURCES = ["dataforseo", "ahrefs", "semrush", "mangools"];
/** DataForSEO's offset goes to 20,000; the same bound keeps an Ahrefs date-paged fetch finite. */
export const MAX_PULL_ROWS = 20000;
const DFS_PAGE = 1000;
const DFS_PER_REQUEST = 0.024;
const DFS_PER_ROW = 0.000036;
const SEMRUSH_UNITS_PER_LINE = 40;
const mangoolsPages = (n) => Math.ceil(n / LINKS_PAGE);
const AHREFS_REQUEST = 1000; // asked for; the plan decides how many come back
const ahrefsUnitsPerRow = () => Number(process.env.AHREFS_UNITS_PER_ROW) || 6;

const host = (raw) =>
  String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/[/?#:].*$/, "") || null;
const day = (v) => {
  if (v == null || v === "") return null;
  if (typeof v === "number" || /^\d{9,11}$/.test(String(v))) return new Date(Number(v) * 1000).toISOString().slice(0, 10);
  const s = String(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};
const clampRows = (n) => Math.max(1, Math.min(MAX_PULL_ROWS, Math.floor(Number(n) || 1000)));
const dfsCost = (rows) => +(Math.ceil(rows / DFS_PAGE) * DFS_PER_REQUEST + rows * DFS_PER_ROW).toFixed(4);

/** What a fetch will cost at most, before anything is called. `perDomain`: one link per referring domain (a wider, cheaper view). */
export function estimatePull({ source, perDomain = false, limit = 1000 }) {
  const n = clampRows(limit);
  if (source === "dataforseo") return { rows: n, dataforseoUsd: dfsCost(n), label: `up to $${dfsCost(n).toFixed(3)} on DataForSEO (${Math.ceil(n / DFS_PAGE)} request${n > DFS_PAGE ? "s" : ""})` };
  if (source === "ahrefs") {
    const units = Math.max(50, n * ahrefsUnitsPerRow());
    return { rows: n, ahrefsUnits: units, label: `up to about ${units.toLocaleString("en-US")} Ahrefs API units (read back from your account after)` };
  }
  if (source === "semrush") return { rows: n, semrushUnits: n * SEMRUSH_UNITS_PER_LINE, label: `up to ${(n * SEMRUSH_UNITS_PER_LINE).toLocaleString("en-US")} Semrush API units (40 a line)`, report: perDomain ? "refdomains" : "backlinks" };
  if (source === "mangools") {
    // Pages of 500: the last page is paid for whole, so the rows are the pages' worth.
    const pages = mangoolsPages(n);
    const rows = pages * LINKS_PAGE;
    return { rows, mangoolsRows: rows, requests: pages, label: `up to ${rows.toLocaleString("en-US")} backlink rows of the Mangools plan (${pages} request${pages > 1 ? "s" : ""}, about ${Math.ceil(((pages - 1) * LINKS_GAP_MS) / 1000)} seconds; no dollars)` };
  }
  throw new Error(`source must be one of ${PULL_SOURCES.join(", ")}`);
}

/**
 * The estimate, plus what the source says is left, for the sources that can say: Mangools' Backlink rows this month (a free
 * call). A pull that could use more than are left says so in the label. When the rows left can't be read, the estimate stands alone.
 */
export async function estimatePullWithQuota(o, { env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const est = estimatePull(o);
  if (o.source !== "mangools" || !env.MANGOOLS_API_KEY) return est;
  try {
    const { rowsLeft, resetsInSeconds } = await mangoolsRowsLeft({ env, fetchImpl });
    const resets = resetsInSeconds != null ? `, resets in ${Math.max(1, Math.ceil(resetsInSeconds / 86400))} day${Math.ceil(resetsInSeconds / 86400) === 1 ? "" : "s"}` : "";
    const enough = rowsLeft >= est.rows;
    return { ...est, rowsLeft, ...(resetsInSeconds != null ? { resetsInSeconds } : {}), enough, label: `${est.label}; ${rowsLeft.toLocaleString("en-US")} rows left this month${resets}${enough ? "" : ". NOT ENOUGH ROWS LEFT: this pull would be refused"}` };
  } catch (e) {
    return { ...est, rowsLeft: null, label: `${est.label}; the rows left this month couldn't be read just now (${String(e?.message || e).slice(0, 100)})` };
  }
}

/** Which sources this server has keys for (read at call time: saving a key takes effect at once). */
export function pullSources(env = process.env) {
  return {
    dataforseo: !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD),
    ahrefs: !!env.AHREFS_API_KEY,
    semrush: !!env.SEMRUSH_API_KEY,
    mangools: !!env.MANGOOLS_API_KEY,
  };
}

// --- DataForSEO -----------------------------------------------------------------------------

/**
 * Where the link sits, from DataForSEO's `semantic_location` (the HTML5 element around it): article / main → article, aside → sidebar,
 * footer → footer, nav / header → menu, any other element → other; none given → null ("not judged"). Contract §13.3.
 */
export function placementOf(semanticLocation) {
  const s = String(semanticLocation ?? "").trim().toLowerCase();
  if (!s) return null;
  if (s === "article" || s === "main") return "article";
  if (s === "aside") return "sidebar";
  if (s === "footer") return "footer";
  if (s === "nav" || s === "header") return "menu";
  return "other";
}

async function dataforseo({ target, perDomain, limit, fetchImpl, env, reserve }) {
  const auth = "Basic " + Buffer.from(`${env.DATAFORSEO_LOGIN}:${env.DATAFORSEO_PASSWORD}`).toString("base64");
  // "One per referring domain" is the backlinks endpoint's own one_per_domain mode: real links (anchor,
  // dofollow, spam score, rank), one per site. The referring_domains endpoint has no anchors or rel at all.
  const url = "https://api.dataforseo.com/v3/backlinks/backlinks/live";
  const rows = [];
  let total = null;
  let spentUsd = 0;
  let pages = 0;
  let stopped = null;
  for (let offset = 0; offset < limit; offset += DFS_PAGE) {
    const want = Math.min(DFS_PAGE, limit - offset);
    const verdict = await reserve({ dataforseoUsd: dfsCost(want) });
    if (!verdict.ok) {
      stopped = verdict.reason;
      break;
    }
    const task = { target, limit: want, offset, mode: perDomain ? "one_per_domain" : "as_is", order_by: ["rank,desc"], include_subdomains: true, backlinks_status_type: "live" };
    // A network error on page 7 of 20 must not throw away the 6 pages already paid for: with rows in hand it is a stop, like the Mangools path.
    let res;
    try {
      res = await dfsFetch(url, { method: "POST", headers: { authorization: auth, "content-type": "application/json" }, body: JSON.stringify([task]) }, { fetchImpl, expected: dfsCost(want) });
    } catch (e) {
      const why = `DataForSEO: ${String(e?.message || e).slice(0, 160)}`;
      if (!rows.length) throw new Error(why);
      stopped = why;
      break;
    }
    const json = await res.json().catch(() => null);
    const t = json?.tasks?.[0];
    if (!res.ok || !t || t.status_code !== 20000) {
      const why = `DataForSEO: ${t?.status_message || json?.status_message || `HTTP ${res.status}`}${t?.status_code ? ` (${t.status_code})` : ""}`;
      if (!rows.length) throw new Error(why);
      stopped = why;
      break;
    }
    pages++;
    if (typeof t.cost === "number") spentUsd += t.cost;
    const r0 = t.result?.[0] ?? {};
    if (typeof r0.total_count === "number") total = r0.total_count;
    const items = r0.items ?? [];
    for (const i of items) {
      rows.push({ sourceUrl: i.url_from, sourceDomain: host(i.domain_from || i.url_from), targetUrl: i.url_to, anchor: i.anchor ?? "", nofollow: i.dofollow === undefined ? undefined : !i.dofollow, linkType: i.item_type, firstSeen: day(i.first_seen), lastSeen: day(i.last_seen), lost: !!i.is_lost, rank: i.domain_from_rank ?? null, spamScore: i.backlink_spam_score ?? null, pageRank: typeof i.page_from_rank === "number" ? i.page_from_rank : null, placement: placementOf(i.semantic_location) });
    }
    if (items.length < want || (total != null && offset + items.length >= total)) break;
  }
  return { rows, total, pages, stopped, report: "backlinks", spent: { dataforseoUsd: pages ? +spentUsd.toFixed(4) : 0 } };
}

// --- Ahrefs -----------------------------------------------------------------------------------

async function ahrefsUsage(env, fetchImpl) {
  try {
    const r = await fetchImpl("https://api.ahrefs.com/v3/subscription-info/limits-and-usage", { headers: { authorization: `Bearer ${env.AHREFS_API_KEY}` } });
    const j = await r.json();
    return j?.limits_and_usage?.units_usage_api_key ?? j?.limits_and_usage?.units_usage_workspace ?? null;
  } catch {
    return null;
  }
}

async function ahrefs({ target, perDomain, limit, fetchImpl, env, reserve, spend }) {
  const before = await ahrefsUsage(env, fetchImpl);
  const rows = [];
  const seen = new Set();
  let cursor = null; // the oldest first_seen read so far
  let strict = false; // after a page of nothing new: step past the tie instead of re-reading it
  let pages = 0;
  let pageCap = null;
  let reserved = 0;
  let stopped = null;
  while (rows.length < limit) {
    const est = Math.max(50, Math.min(AHREFS_REQUEST, limit - rows.length) * ahrefsUnitsPerRow());
    const verdict = await reserve({ ahrefsUnits: est });
    if (!verdict.ok) {
      stopped = verdict.reason;
      break;
    }
    reserved += est;
    const qs = new URLSearchParams({
      target,
      mode: "subdomains",
      select: "url_from,url_to,anchor,is_dofollow,domain_rating_source,first_seen,last_seen,is_lost",
      limit: String(Math.min(AHREFS_REQUEST, limit - rows.length)),
      aggregation: perDomain ? "1_per_domain" : "similar_links",
      history: "live",
      order_by: "first_seen:desc",
    });
    if (cursor) qs.set("where", JSON.stringify({ field: "first_seen", is: [strict ? "lt" : "lte", cursor] }));
    // Same as DataForSEO: a dropped connection after some pages are paid for keeps those pages and stops, it does not reject the whole pull.
    let res;
    try {
      res = await fetchImpl(`https://api.ahrefs.com/v3/site-explorer/all-backlinks?${qs}`, { headers: { authorization: `Bearer ${env.AHREFS_API_KEY}` } });
    } catch (e) {
      const why = `Ahrefs: ${String(e?.message || e).slice(0, 160)}`;
      if (!rows.length) throw new Error(why);
      stopped = why;
      break;
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const why = `Ahrefs: ${json?.error?.message || json?.error || json?.message || `HTTP ${res.status}`}`;
      if (!rows.length) throw new Error(why);
      stopped = why;
      break;
    }
    pages++;
    const page = json?.backlinks ?? [];
    pageCap ??= page.length;
    let fresh = 0;
    for (const b of page) {
      const k = `${b.url_from}|${b.url_to}`;
      if (seen.has(k)) continue;
      seen.add(k);
      fresh++;
      rows.push({ sourceUrl: b.url_from, sourceDomain: host(b.url_from), targetUrl: b.url_to, anchor: b.anchor ?? "", nofollow: b.is_dofollow === undefined ? undefined : !b.is_dofollow, firstSeen: day(b.first_seen), lastSeen: day(b.last_seen), lost: !!b.is_lost, domainRating: typeof b.domain_rating_source === "number" ? b.domain_rating_source : null });
      if (rows.length >= limit) break;
    }
    const oldest = page.length ? page[page.length - 1].first_seen : null;
    // The end: a page shorter than the plan's cap, or nothing older left.
    if (!page.length || page.length < pageCap || !oldest) break;
    if (!fresh) {
      if (strict) break;
      strict = true; // more than a page share one first_seen: step past it (those beyond the cap are missed)
      stopped = `more than ${pageCap} links share one first-seen time; the rest of those were skipped`;
    } else {
      strict = false;
    }
    cursor = oldest;
  }
  const after = await ahrefsUsage(env, fetchImpl);
  const used = before != null && after != null ? Math.max(0, after - before) : null;
  // Book what Ahrefs really charged beyond what was reserved, so the daily ceiling stays true.
  if (used != null && used > reserved) await spend.record?.({ ahrefsUnits: used - reserved });
  return { rows, total: null, pages, pageCap, stopped, report: "backlinks", spent: { ahrefsUnits: used }, reservedUnits: reserved };
}

// --- Semrush ----------------------------------------------------------------------------------

/** Semrush answers CSV with ";" — or a line starting "ERROR". */
function parseSemrush(text, columns) {
  const t = String(text ?? "").trim();
  if (!t) return [];
  if (/^ERROR\b/i.test(t)) {
    if (/NOTHING FOUND/i.test(t)) return [];
    throw new Error(`Semrush: ${t.slice(0, 200)}`);
  }
  const lines = t.split(/\r?\n/).slice(1);
  return lines.filter(Boolean).map((line) => {
    const cells = line.split(";");
    return Object.fromEntries(columns.map((c, i) => [c, cells[i] ?? ""]));
  });
}

async function semrush({ target, perDomain, limit, fetchImpl, env, reserve }) {
  const verdict = await reserve({ semrushUnits: limit * SEMRUSH_UNITS_PER_LINE });
  if (!verdict.ok) return { rows: [], total: null, pages: 0, stopped: verdict.reason, report: perDomain ? "refdomains" : "backlinks", spent: { semrushUnits: 0 } };
  const columns = perDomain ? ["domain", "domain_ascore", "backlinks_num", "first_seen", "last_seen"] : ["source_url", "target_url", "anchor", "nofollow", "page_ascore", "first_seen", "last_seen", "lostlink"];
  const qs = new URLSearchParams({ key: env.SEMRUSH_API_KEY, type: perDomain ? "backlinks_refdomains" : "backlinks", target, target_type: "root_domain", export_columns: columns.join(","), display_limit: String(limit) });
  const res = await fetchImpl(`https://api.semrush.com/analytics/v1/?${qs}`);
  const text = await res.text();
  // Semrush puts the key itself in some errors ("invalid api key: …"): masked before it can reach a screen or a log.
  if (!res.ok || /invalid api key/i.test(text)) throw new Error(`Semrush: HTTP ${res.status} ${redactSecrets(text.slice(0, 160), env)}`);
  const recs = parseSemrush(text, columns);
  const rows = perDomain
    ? recs.map((r) => ({ sourceDomain: host(r.domain), linkCount: Number(r.backlinks_num) || null, firstSeen: day(r.first_seen), lastSeen: day(r.last_seen) }))
    : recs.map((r) => ({ sourceUrl: r.source_url, sourceDomain: host(r.source_url), targetUrl: r.target_url, anchor: r.anchor ?? "", nofollow: r.nofollow === "" ? undefined : r.nofollow === "true" || r.nofollow === "1", firstSeen: day(r.first_seen), lastSeen: day(r.last_seen), lost: r.lostlink === "true" || r.lostlink === "1" }));
  return { rows, total: null, pages: 1, stopped: null, report: perDomain ? "refdomains" : "backlinks", spent: { semrushUnits: recs.length * SEMRUSH_UNITS_PER_LINE } };
}

// --- Mangools -----------------------------------------------------------------------------------

/**
 * A LinkMiner link as the stored row. Mangools' fields: source / target (URLs), anchor, type ("TextLink", "ImageLink" …),
 * no_follow, deleted (the link is gone), first_seen / last_seen (yyyy-mm-dd), domainId (the linking site). Its Trust Flow /
 * Citation Flow (source_tf / source_cf) are Majestic metrics on their own scale, not Domain Rating, so they are not
 * stored in the DR column (a Mangools export file doesn't keep them in the market store either).
 */
export function mangoolsRow(l) {
  return {
    sourceUrl: l.source,
    sourceDomain: host(l.domainId || l.source),
    targetUrl: l.target,
    anchor: l.anchor ?? "",
    nofollow: l.no_follow === undefined || l.no_follow === null ? undefined : !!l.no_follow,
    linkType: l.type,
    firstSeen: day(l.first_seen),
    lastSeen: day(l.last_seen),
    lost: l.deleted === true,
  };
}

async function mangools({ target, perDomain, limit, fetchImpl, env, reserve, gate = sharedGate, onProgress }) {
  const opts = { env, fetchImpl, gate };
  const pages = mangoolsPages(limit);
  const refused = (why) => ({ rows: [], total: null, pages: 0, stopped: why, report: "backlinks", spent: { mangoolsRows: 0 } });
  // The rows left come first (free): a pull that could use more than that is refused before it asks for any link.
  let left;
  try {
    left = await mangoolsRowsLeft(opts);
  } catch (e) {
    throw new Error(`Mangools: couldn't read the plan's rows left (${String(e?.message || e).replace(/^Mangools:? ?/, "")}), so nothing was pulled.`);
  }
  const worst = pages * LINKS_PAGE;
  if (left.rowsLeft < worst) {
    return refused(left.rowsLeft > 0 ? `Mangools has ${left.rowsLeft.toLocaleString("en-US")} backlink rows left this month and this pull could use ${worst.toLocaleString("en-US")}` : "Mangools shows no backlink rows left this month (or doesn't accept the key)");
  }
  const rows = [];
  let total = null;
  let got = 0;
  let done = 0;
  let stopped = null;
  for (let page = 0; page < pages; page++) {
    // A page is at most 500 links; once the total is known, the last page can't hold more than what is left to read.
    const want = total != null && !perDomain ? Math.max(1, Math.min(LINKS_PAGE, total - got)) : LINKS_PAGE;
    const verdict = await reserve({ mangoolsRows: want });
    if (!verdict.ok) {
      stopped = verdict.reason;
      break;
    }
    const qs = new URLSearchParams({ url: target, page: String(page), links_per_domain: perDomain ? "1" : "0", source: "0" });
    let json;
    try {
      json = await mangoolsGet(`/linkminer/links?${qs}`, { ...opts, paced: true });
    } catch (e) {
      const why = e instanceof MangoolsError ? e.message : `Mangools: ${String(e?.message || e)}`;
      if (!rows.length) throw new Error(why);
      stopped = why;
      break;
    }
    done++;
    if (typeof json?.meta?.available_links === "number") total = json.meta.available_links;
    const links = Array.isArray(json?.links) ? json.links : [];
    for (const l of links) rows.push(mangoolsRow(l));
    got += links.length;
    onProgress?.({ pages: done, expectedPages: pages, rows: rows.length, total: perDomain ? null : total });
    // The end: a page with fewer than 500 links, or (all links, not one per site) every link there is read.
    if (links.length < LINKS_PAGE || (!perDomain && total != null && got >= total)) break;
  }
  return { rows, total: perDomain ? null : total, pages: done, stopped, report: "backlinks", spent: { mangoolsRows: got } };
}

// --- the usage log --------------------------------------------------------------------------------

/**
 * What a pull used, per client, in the API's own units (server/apiUse.mjs). Ahrefs: the units its account counter rose by (read back), or, when that could not be
 * read, what was reserved (an estimate). Semrush: 40 units a line that came back (counted). Mangools: one backlink row a link that came back (counted).
 * DataForSEO is dollars and has its own ledger (server/spendLedger.mjs). Runs inside the pull's run scope, so the client and who asked are in the context.
 */
function logPullUse(source, target, r) {
  const monthly = dfsContext().source === "schedule";
  const feature = monthly ? "backlinks-monthly" : "backlinks-pull";
  const what = `${target}${r.report === "refdomains" ? " · one link per site" : ""}`;
  if (source === "ahrefs") {
    if (r.spent?.ahrefsUnits != null) logApiUse({ source, feature, units: r.spent.ahrefsUnits, basis: "read", what });
    else if (r.pages && r.reservedUnits) logApiUse({ source, feature, units: r.reservedUnits, basis: "estimated", what });
  } else if (source === "semrush") logApiUse({ source, feature, units: r.spent?.semrushUnits, basis: "counted", what });
  else if (source === "mangools") logApiUse({ source, feature, units: r.spent?.mangoolsRows, basis: "counted", what });
}

// --- entry points -------------------------------------------------------------------------------

/**
 * Fetch a domain's backlinks from one API, page by page inside the daily ceiling.
 * @param {{ spend: { reserve(c: object): Promise<{ ok: boolean, reason?: string }>, record?(c: object): Promise<void> }, fetchImpl?: typeof fetch, env?: Record<string, string|undefined>, gate?: { pace(): Promise<void>, sleep(ms: number): Promise<void> }, onProgress?: (p: { pages: number, expectedPages: number, rows: number, total: number|null }) => void }} deps
 * @param {{ target: string, source: "dataforseo"|"ahrefs"|"semrush"|"mangools", perDomain?: boolean, limit?: number }} o
 * @returns {Promise<{ rows: object[], total: number|null, pages: number, pageCap?: number|null, stopped: string|null, report: "backlinks"|"refdomains", spent: object, estimate: object, target: string }>}
 */
export async function fetchBacklinks(deps, o) {
  const { spend, fetchImpl = globalThis.fetch, env = process.env, gate, onProgress = o.onProgress } = deps;
  const target = host(o.target);
  if (!target || !/\./.test(target)) throw new Error("the site must be a domain");
  if (!PULL_SOURCES.includes(o.source)) throw new Error(`source must be one of ${PULL_SOURCES.join(", ")}`);
  if (!pullSources(env)[o.source]) throw new Error(`No ${o.source === "semrush" ? "Semrush API key" : o.source === "ahrefs" ? "Ahrefs API key" : o.source === "mangools" ? "Mangools API key" : "DataForSEO login"} is saved on the server (Imports → API connections), so it can't fetch from ${o.source}.`);
  const limit = clampRows(o.limit ?? 1000);
  const estimate = estimatePull({ source: o.source, perDomain: !!o.perDomain, limit });
  const impl = { dataforseo, ahrefs, semrush, mangools }[o.source];
  // One run for the spend ledger: the balance is read before and after the pull (a Semrush or Ahrefs pull makes no DataForSEO call, so it records nothing).
  const got = await runScope({ client: o.project || undefined, feature: o.source === "dataforseo" ? "backlinks-pull" : undefined, action: "Backlinks pull", label: `Backlinks pull: ${target}`, source: "person" }, async () => {
    const r = await impl({ target, perDomain: !!o.perDomain, limit, fetchImpl, env, reserve: (c) => spend.reserve(c), spend, gate, onProgress });
    logPullUse(o.source, target, r);
    const { reservedUnits, ...answer } = r;
    void reservedUnits;
    return answer;
  });
  return { ...got, estimate, target };
}

/**
 * When this competitor was last pulled from this API, as { at, rows }: the newest API import, committed or kept apart as partial (stored,
 * uncommitted). A kept-apart pull was paid for, so the once-a-day rule and the monthly schedule must count it; `store.lastImportAt` and
 * `competitorImports` read committed imports only. `sinceMs`: ignore pulls before this time. Null when none (or the store has no such table).
 */
export function lastApiPull(store, project, competitor, tool, sinceMs = 0) {
  try {
    const r = store.db?.prepare?.("SELECT started_at AS at, rows FROM bl_import WHERE project = ? AND competitor = ? AND tool = ? AND source = 'api' AND started_at >= ? ORDER BY started_at DESC LIMIT 1").get(String(project), host(competitor) ?? "", String(tool), sinceMs);
    return r ? { at: Number(r.at), rows: Number(r.rows) } : null;
  } catch {
    return null;
  }
}

/**
 * Fetch one competitor's backlinks and store them as an import in the market store.
 *
 * A pull that does not reach the end of the competitor's links (stopped at the daily ceiling, a network error, a 1,000-row sample
 * of 20,000, or one link per site) must not retire a bigger current import: the store takes the NEWEST complete import per
 * competitor + tool + report as current, so a pull stopped at 3,000 rows would silently shrink a 20,000-row import's links,
 * dofollow share, anchors and link gap. Such a pull is kept (rows stored, never deleted) but left uncommitted, i.e. not current,
 * and the answer says so. With no bigger import to protect, any rows it got are committed as before.
 */
export async function pullCompetitorBacklinks(deps, o) {
  const { store, now = Date.now } = deps;
  const got = await fetchBacklinks(deps, { target: o.competitor, source: o.source, perDomain: o.perDomain, limit: o.limit, project: o.project, onProgress: o.onProgress });
  if (!got.rows.length && got.stopped) return { ok: false, stopped: got.stopped, estimate: got.estimate };
  const id = `bli_${now()}_${o.source}_${Math.random().toString(36).slice(2, 8)}`;
  store.beginImport({ id, project: o.project, competitor: got.target, tool: o.source, report: got.report, fileName: null, asOf: new Date(now()).toISOString().slice(0, 10), source: "api", now: now() });
  const stored = store.addLinkRows(id, got.rows);
  // Did this pull read to the end of what the competitor has? A cap at the asked-for limit, a stop, or a per-site view did not.
  const reachedEnd = !got.stopped && !o.perDomain && (got.rows.length < got.estimate.rows || (got.total != null && got.rows.length >= got.total));
  const bigger = store.currentImports(o.project, got.target).filter((i) => i.tool === o.source && i.report === got.report && i.rows > stored);
  const keepApart = !reachedEnd && bigger.length > 0;
  if (!keepApart) store.commitImport(id);
  const base = { ok: true, importId: id, competitor: got.target, source: o.source, report: got.report, rows: stored, total: got.total, pages: got.pages, ...(got.pageCap ? { pageCap: got.pageCap } : {}), ...(got.stopped ? { stopped: got.stopped } : {}), estimate: got.estimate, spent: got.spent };
  if (!keepApart) return base;
  const best = Math.max(...bigger.map((i) => i.rows));
  const why = got.stopped ? `stopped at ${stored.toLocaleString("en-US")} rows` : o.perDomain ? `${stored.toLocaleString("en-US")} links, one per site` : `${stored.toLocaleString("en-US")} of ${(got.total ?? got.estimate.rows).toLocaleString("en-US")}+ links`;
  return { ...base, current: false, keptAsPartial: true, message: `${why}: kept as partial, the earlier import (${best.toLocaleString("en-US")} links) stays current.` };
}
