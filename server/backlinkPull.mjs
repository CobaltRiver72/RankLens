// ---------------------------------------------------------------------------
// Pull a competitor's backlinks from an API into the market store
// (docs/COMPETITOR-PLAN.md, Phase 3). The same rows an export import makes,
// marked source "api"; the newest pull per competitor + tool + report is current.
//
//   DataForSEO  POST /v3/backlinks/backlinks/live (or referring_domains/live)
//               $0.024 a request + $0.000036 a row (~$0.06 per 1,000); the
//               response's own `cost` is what is recorded.
//   Ahrefs      GET /v3/site-explorer/all-backlinks — units per row by column
//               (domain_rating_source is 5), at least 50 a request. Estimated
//               before, read back from the account's usage after.
//   Semrush     GET analytics/v1 type=backlinks | backlinks_refdomains —
//               40 units per line. Needs SEMRUSH_API_KEY.
//
// Every pull reserves its estimate through the daily spend ceiling FIRST;
// over the ceiling nothing is called. Nothing here runs on its own: a pull is
// started by a person in the app or by Claude through the MCP, after the
// estimate was shown.
// ---------------------------------------------------------------------------

export const PULL_SOURCES = ["dataforseo", "ahrefs", "semrush"];
export const MAX_PULL_ROWS = 1000;
const DFS_PER_REQUEST = 0.024;
const DFS_PER_ROW = 0.000036;
const SEMRUSH_UNITS_PER_LINE = 40;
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

/** What a pull will cost, before anything is called. `perDomain`: one link per referring domain (a wider, cheaper view). */
export function estimatePull({ source, perDomain = false, limit = MAX_PULL_ROWS }) {
  const n = Math.max(1, Math.min(MAX_PULL_ROWS, Math.floor(limit)));
  if (source === "dataforseo") return { rows: n, dataforseoUsd: +(DFS_PER_REQUEST + n * DFS_PER_ROW).toFixed(4), label: `about $${(DFS_PER_REQUEST + n * DFS_PER_ROW).toFixed(3)} on DataForSEO` };
  if (source === "ahrefs") {
    const units = Math.max(50, n * ahrefsUnitsPerRow());
    return { rows: n, ahrefsUnits: units, label: `up to about ${units.toLocaleString("en-US")} Ahrefs API units (read back from your account after)` };
  }
  if (source === "semrush") return { rows: n, semrushUnits: n * SEMRUSH_UNITS_PER_LINE, label: `up to ${(n * SEMRUSH_UNITS_PER_LINE).toLocaleString("en-US")} Semrush API units (40 a line)`, report: perDomain ? "refdomains" : "backlinks" };
  throw new Error(`source must be one of ${PULL_SOURCES.join(", ")}`);
}

/** Which sources this server has keys for. */
export function pullSources(env = process.env) {
  return {
    dataforseo: !!(env.DATAFORSEO_LOGIN && env.DATAFORSEO_PASSWORD),
    ahrefs: !!env.AHREFS_API_KEY,
    semrush: !!env.SEMRUSH_API_KEY,
  };
}

async function dataforseo({ competitor, perDomain, limit, fetchImpl, env }) {
  const auth = "Basic " + Buffer.from(`${env.DATAFORSEO_LOGIN}:${env.DATAFORSEO_PASSWORD}`).toString("base64");
  const refdomains = perDomain;
  const url = `https://api.dataforseo.com/v3/backlinks/${refdomains ? "referring_domains" : "backlinks"}/live`;
  const task = refdomains
    ? { target: competitor, limit, order_by: ["rank,desc"], include_subdomains: true, backlinks_status_type: "live" }
    : { target: competitor, limit, mode: "as_is", order_by: ["rank,desc"], include_subdomains: true, backlinks_status_type: "live" };
  const res = await fetchImpl(url, { method: "POST", headers: { authorization: auth, "content-type": "application/json" }, body: JSON.stringify([task]) });
  const json = await res.json().catch(() => null);
  const t = json?.tasks?.[0];
  if (!res.ok || !t || t.status_code !== 20000) throw new Error(`DataForSEO: ${t?.status_message || json?.status_message || `HTTP ${res.status}`}`);
  const items = t.result?.[0]?.items ?? [];
  const rows = refdomains
    ? items.map((i) => ({ sourceDomain: host(i.domain), linkCount: i.backlinks ?? null, rank: i.rank ?? null, spamScore: i.backlinks_spam_score ?? null, firstSeen: day(i.first_seen) }))
    : items.map((i) => ({ sourceUrl: i.url_from, sourceDomain: host(i.domain_from || i.url_from), targetUrl: i.url_to, anchor: i.anchor ?? "", nofollow: i.dofollow === undefined ? undefined : !i.dofollow, linkType: i.item_type, firstSeen: day(i.first_seen), lastSeen: day(i.last_seen), lost: !!i.is_lost, rank: i.domain_from_rank ?? null, spamScore: i.backlink_spam_score ?? null }));
  return { rows, report: refdomains ? "refdomains" : "backlinks", spent: { dataforseoUsd: typeof t.cost === "number" ? t.cost : null } };
}

async function ahrefsUsage(env, fetchImpl) {
  try {
    const r = await fetchImpl("https://api.ahrefs.com/v3/subscription-info/limits-and-usage", { headers: { authorization: `Bearer ${env.AHREFS_API_KEY}` } });
    const j = await r.json();
    return j?.limits_and_usage?.units_usage_api_key ?? j?.limits_and_usage?.units_usage_workspace ?? null;
  } catch {
    return null;
  }
}

async function ahrefs({ competitor, perDomain, limit, fetchImpl, env }) {
  const before = await ahrefsUsage(env, fetchImpl);
  const qs = new URLSearchParams({
    target: competitor,
    mode: "subdomains",
    select: "url_from,url_to,anchor,is_dofollow,domain_rating_source,first_seen,last_seen,is_lost",
    limit: String(limit),
    aggregation: perDomain ? "1_per_domain" : "similar_links",
    history: "live",
    order_by: "domain_rating_source:desc",
  });
  const res = await fetchImpl(`https://api.ahrefs.com/v3/site-explorer/all-backlinks?${qs}`, { headers: { authorization: `Bearer ${env.AHREFS_API_KEY}` } });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`Ahrefs: ${json?.error?.message || json?.error || json?.message || `HTTP ${res.status}`}`);
  const rows = (json?.backlinks ?? []).map((b) => ({ sourceUrl: b.url_from, sourceDomain: host(b.url_from), targetUrl: b.url_to, anchor: b.anchor ?? "", nofollow: b.is_dofollow === undefined ? undefined : !b.is_dofollow, firstSeen: day(b.first_seen), lastSeen: day(b.last_seen), lost: !!b.is_lost, domainRating: typeof b.domain_rating_source === "number" ? b.domain_rating_source : null }));
  const after = await ahrefsUsage(env, fetchImpl);
  return { rows, report: "backlinks", spent: { ahrefsUnits: before != null && after != null ? Math.max(0, after - before) : null } };
}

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

async function semrush({ competitor, perDomain, limit, fetchImpl, env }) {
  const refdomains = perDomain;
  const columns = refdomains ? ["domain", "domain_ascore", "backlinks_num", "first_seen", "last_seen"] : ["source_url", "target_url", "anchor", "nofollow", "page_ascore", "first_seen", "last_seen", "lostlink"];
  const qs = new URLSearchParams({ key: env.SEMRUSH_API_KEY, type: refdomains ? "backlinks_refdomains" : "backlinks", target: competitor, target_type: "root_domain", export_columns: columns.join(","), display_limit: String(limit) });
  const res = await fetchImpl(`https://api.semrush.com/analytics/v1/?${qs}`);
  const text = await res.text();
  if (!res.ok) throw new Error(`Semrush: HTTP ${res.status} ${text.slice(0, 120)}`);
  const recs = parseSemrush(text, columns);
  const rows = refdomains
    ? recs.map((r) => ({ sourceDomain: host(r.domain), linkCount: Number(r.backlinks_num) || null, firstSeen: day(r.first_seen), lastSeen: day(r.last_seen) }))
    : recs.map((r) => ({ sourceUrl: r.source_url, sourceDomain: host(r.source_url), targetUrl: r.target_url, anchor: r.anchor ?? "", nofollow: r.nofollow === "" ? undefined : r.nofollow === "true" || r.nofollow === "1", firstSeen: day(r.first_seen), lastSeen: day(r.last_seen), lost: r.lostlink === "true" || r.lostlink === "1" }));
  return { rows, report: refdomains ? "refdomains" : "backlinks", spent: { semrushUnits: recs.length * SEMRUSH_UNITS_PER_LINE } };
}

/**
 * Pull one competitor's backlinks and store them as a committed import.
 * @param {{ store: any, spend: { reserve(c: object): Promise<{ ok: boolean, reason?: string }>, record?(c: object): Promise<void> }, fetchImpl?: typeof fetch, env?: Record<string, string|undefined>, now?: () => number }} deps
 * @param {{ project: string, competitor: string, source: "dataforseo"|"ahrefs"|"semrush", perDomain?: boolean, limit?: number }} o
 */
export async function pullCompetitorBacklinks(deps, o) {
  const { store, spend, fetchImpl = globalThis.fetch, env = process.env, now = Date.now } = deps;
  const competitor = host(o.competitor);
  if (!competitor || !/\./.test(competitor)) throw new Error("competitor must be a domain");
  if (!PULL_SOURCES.includes(o.source)) throw new Error(`source must be one of ${PULL_SOURCES.join(", ")}`);
  if (!pullSources(env)[o.source]) throw new Error(`This server has no ${o.source === "semrush" ? "SEMRUSH_API_KEY" : o.source === "ahrefs" ? "AHREFS_API_KEY" : "DataForSEO login"} set, so it can't pull from ${o.source}.`);
  const limit = Math.max(1, Math.min(MAX_PULL_ROWS, Math.floor(o.limit ?? MAX_PULL_ROWS)));
  const est = estimatePull({ source: o.source, perDomain: !!o.perDomain, limit });
  const verdict = await spend.reserve({ ...(est.dataforseoUsd ? { dataforseoUsd: est.dataforseoUsd } : {}), ...(est.ahrefsUnits ? { ahrefsUnits: est.ahrefsUnits } : {}), ...(est.semrushUnits ? { semrushUnits: est.semrushUnits } : {}) });
  if (!verdict.ok) return { ok: false, stopped: verdict.reason, estimate: est };
  const impl = { dataforseo, ahrefs, semrush }[o.source];
  const got = await impl({ competitor, perDomain: !!o.perDomain, limit, fetchImpl, env });
  // Ahrefs' real usage can be more than the estimate: book the difference so the daily ceiling stays true.
  if (got.spent.ahrefsUnits != null && est.ahrefsUnits && got.spent.ahrefsUnits > est.ahrefsUnits) await spend.record?.({ ahrefsUnits: got.spent.ahrefsUnits - est.ahrefsUnits });
  const id = `bli_${now()}_${o.source}_${Math.random().toString(36).slice(2, 8)}`;
  store.beginImport({ id, project: o.project, competitor, tool: o.source, report: got.report, fileName: null, asOf: new Date(now()).toISOString().slice(0, 10), source: "api", now: now() });
  const stored = store.addLinkRows(id, got.rows);
  store.commitImport(id);
  return { ok: true, importId: id, competitor, source: o.source, report: got.report, rows: stored, estimate: est, spent: got.spent };
}
