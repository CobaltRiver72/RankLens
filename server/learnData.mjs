// ---------------------------------------------------------------------------
// What the timeline chart and "Did it work?" read, from the stores on this server (docs/DATA-PLAN.md §5.1, §5.6): one client's events
// (everything done and everything seen to change), and the outcome series — clicks, Search Console position, the daily rank
// position of its keywords, map coverage from the grid scans, and how often AI names it — each as plain {day, value} points.
//
// Read-only and in-process: the vault through the in-process reader, the Search Console store, the market store, the AI store. It
// never fetches anything and never spends. Each number says where it comes from (`source`).
// ---------------------------------------------------------------------------

import { buildEvents, scopeContext } from "../src/lib/timeline/events.ts";
import { allGoogleUpdates } from "../src/lib/placement/googleUpdates.ts";
import { pageKey } from "../src/lib/rank/trackedPositions.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { clientMetrics } from "../src/lib/grid/metrics.ts";
import { clientIdentity, isBrandPrompt } from "../src/lib/ai/identity.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";

const DAY = 86_400_000;
const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const startOfDay = (d) => Date.parse(`${d}T00:00:00Z`);
const endOfDay = (d) => Date.parse(`${d}T23:59:59.999Z`);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const round1 = (n) => Math.round(n * 10) / 10;

export const METRICS = {
  clicks: { label: "Clicks", unit: "clicks a day", better: "higher", source: "Google Search Console (the lifetime store on this server)" },
  "gsc-position": { label: "Position in Google", unit: "average position", better: "lower", source: "Google Search Console, average position a day" },
  rank: { label: "Rank checks", unit: "position (21 = not in the top 20)", better: "lower", source: "daily Google rank checks from the shop's pin (the market store)" },
  coverage: { label: "Map coverage", unit: "% of the grid in the top 3", better: "higher", source: "Google Maps grid scans from the shop's pin (the market store)" },
  ai: { label: "AI named-in", unit: "% of AI answers naming the client", better: "higher", source: "AI Visibility runs (the AI store), brand checks left out" },
};

/**
 * @param {{
 *   vault: { read(names: string[]): Promise<{ tables: Record<string, any[]> } | null> },
 *   market: any | null,
 *   ai?: any | null,
 *   watch?: any | null,
 *   gsc?: { read(fn: string, ...args: any[]): Promise<any>, tracked(site: string): boolean } | null,
 *   now?: () => number,
 * }} o
 */
export function createLearnData(deps) {
  const { vault, now = Date.now } = deps;
  // The stores are read through `deps` each time: one that was still starting when this was made is there on the next read.
  const m = () => deps.market ?? null;
  const aiS = () => deps.ai ?? null;
  const w = () => deps.watch ?? null;
  const g = () => deps.gsc ?? null;
  const cache = new Map();
  /** Vault tables, kept 15 seconds (one screen asks for several things at once). */
  async function tables(names) {
    const key = [...names].sort().join(",");
    const hit = cache.get(key);
    if (hit && now() - hit.at < 15_000) return hit.tables;
    const snap = await vault.read(names);
    const t = snap?.tables ?? {};
    cache.set(key, { at: now(), tables: t });
    return t;
  }

  async function projectOf(clientId) {
    const t = await tables(["project"]);
    return (t.project ?? []).find((p) => p && p.id === clientId && !p.trashedAt && !p.deletedAt) ?? null;
  }
  const trackedOf = async (clientId) => ((await tables(["trackedKeyword"])).trackedKeyword ?? []).filter((k) => k && k.projectId === clientId && k.status !== "retired");

  /** The tracked keywords a scope is about: the keyword; the page's keywords; or all of them. */
  function keywordsOf(scope, tracked) {
    if (scope.kind === "keyword") return tracked.filter((k) => rosterKey(k.query) === rosterKey(scope.value));
    if (scope.kind === "page") return tracked.filter((k) => k.pageUrl && pageKey(k.pageUrl) === pageKey(scope.value));
    return tracked;
  }

  // --- events ---------------------------------------------------------------------------------------------------------------------

  /** Everything dated on one client, from `from` to `to` (yyyy-mm-dd): the chart's markers. */
  async function events(clientId, { from = "0000-01-01", to = "9999-12-31" } = {}) {
    const p = await projectOf(clientId);
    if (!p) return null;
    const t = await tables(["trackedKeyword", "annotation", "workItem", "linkPlanItem", "googleUpdate"]);
    const fromMs = from === "0000-01-01" ? 0 : startOfDay(from);
    const toMs = to === "9999-12-31" ? now() + DAY : endOfDay(to);
    const pageChanges = w() ? w().changes(clientId, { from: fromMs, to: toMs, limit: 2000 }) : [];
    const gbpEvents = m() ? m().events(clientId, { from: fromMs, to: toMs, limit: 5000 }).filter((e) => String(e.kind).startsWith("gbp_")) : [];
    const all = buildEvents({
      projectId: clientId,
      annotations: t.annotation ?? [],
      workItems: t.workItem ?? [],
      linkItems: t.linkPlanItem ?? [],
      googleUpdates: allGoogleUpdates(t.googleUpdate ?? []),
      pageChanges,
      gbpEvents,
    }).filter((e) => e.day >= from && e.day <= to);
    const tracked = (t.trackedKeyword ?? []).filter((k) => k && k.projectId === clientId);
    return {
      events: all,
      startedOn: typeof p.startedOn === "string" && DAY_RE.test(p.startedOn) ? p.startedOn : null,
      keywordPages: [...scopeContext(tracked).keywordPage].map(([keyword, page]) => ({ keyword, page })),
    };
  }

  // --- series ---------------------------------------------------------------------------------------------------------------------

  const points = (map) => [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([day, v]) => ({ day, value: v.n ? round1(v.sum / v.n) : null, n: v.n }));
  const add = (map, day, value) => {
    const v = map.get(day) ?? { sum: 0, n: 0 };
    v.sum += value;
    v.n += 1;
    map.set(day, v);
  };

  /**
   * One metric's daily points for a scope, from `from` to `to` (yyyy-mm-dd).
   * @returns {Promise<{ metric: string, scope: object, points: {day: string, value: number|null, n: number}[], note?: string, ...METRICS[string] } | null>}
   */
  async function series(clientId, metric, scope, { from, to }) {
    const def = METRICS[metric];
    if (!def) return null;
    const p = await projectOf(clientId);
    if (!p) return null;
    const head = { metric, scope, ...def };
    const map = new Map();

    if (metric === "clicks" || metric === "gsc-position") {
      if (!g() || !p.gscProperty || !g().tracked(p.gscProperty)) return { ...head, points: [], note: "Search Console is not connected and synced for this client." };
      const filter = scope.kind === "page" ? { page: scope.value } : scope.kind === "keyword" ? { query: scope.value } : {};
      let rows = (await g().read("series", p.gscProperty, from, to, filter)) ?? [];
      // A page is stored under one spelling of its address: try the common ones until one has rows.
      if (scope.kind === "page" && !rows.length) {
        for (const alt of pageSpellings(scope.value)) {
          rows = (await g().read("series", p.gscProperty, from, to, { page: alt })) ?? [];
          if (rows.length) break;
        }
      }
      for (const r of rows) {
        if (metric === "clicks") add(map, r.date, r.clicks);
        else if (r.impressions > 0 && r.position != null) add(map, r.date, r.position);
      }
      return { ...head, points: points(map) };
    }

    if (metric === "rank") {
      const domain = projectDomain(p);
      if (!m() || !domain) return { ...head, points: [], note: "No rank checks stored for this client." };
      const kws = keywordsOf(scope, await trackedOf(clientId));
      for (const k of kws) {
        const checks = m().positions(clientId, k.query, [domain], { from: startOfDay(from), to: endOfDay(to), ...(k.location ? { location: k.location } : {}), ...(k.device ? { device: k.device } : {}) });
        // The day's last check; not in the results read = just past the depth, so a fall out of the top 20 still counts as a fall.
        const byDay = new Map();
        for (const c of checks) byDay.set(dayOf(c.checkedAt), (c.positions[domain] ?? (c.depth || 20) + 1));
        for (const [day, v] of byDay) add(map, day, v);
      }
      return { ...head, points: points(map), keywords: kws.length };
    }

    if (metric === "coverage") {
      if (!m()) return { ...head, points: [], note: "No map scans stored for this client." };
      const kws = keywordsOf(scope, await trackedOf(clientId));
      for (const k of kws) {
        for (const sc of m().scansOf(clientId, { keyword: k.query, limit: 400 })) {
          if (sc.status !== "done" && sc.status !== "partial") continue;
          const day = dayOf(sc.startedAt);
          if (day < from || day > to) continue;
          const cm = clientMetrics(m().scanPoints(sc.id).points);
          if (cm.shareTop3 != null) add(map, day, cm.shareTop3);
        }
      }
      return { ...head, points: points(map), keywords: kws.length };
    }

    // ai: the client's, not a page's or a keyword's: AI answers are asked about the business and its services.
    if (!aiS()) return { ...head, points: [], note: "AI Visibility is not on for this client." };
    const c = clientIdentity({ name: p.name, domain: projectDomain(p), aliases: p.aiAliases?.client });
    const brand = new Set((p.aiPrompts ?? []).filter((x) => isBrandPrompt(x, c)).map((x) => x.id));
    const rows = aiS().rows(clientId, { from: startOfDay(from), to: endOfDay(to) }).filter((r) => r.kind === "cycle" && !brand.has(r.promptId) && !r.cyclePending);
    const cycles = new Map();
    for (const r of rows) {
      const v = cycles.get(r.cycleAt) ?? { hits: 0, of: 0 };
      v.of += 1;
      if (r.mentioned) v.hits += 1;
      cycles.set(r.cycleAt, v);
    }
    for (const [at, v] of cycles) add(map, dayOf(at), Math.round((v.hits / v.of) * 100));
    return { ...head, points: points(map), note: scope.kind === "site" ? undefined : "AI answers are about the whole business, so this is the client's line." };
  }

  return { events, series, projectOf, trackedOf, keywordsOf, tables, METRICS };
}

/** The spellings a page address is stored under: with and without www, with and without a trailing slash. */
export function pageSpellings(u) {
  const out = new Set([u]);
  try {
    const x = new URL(u);
    const alt = x.pathname.endsWith("/") ? x.pathname.slice(0, -1) || "/" : `${x.pathname}/`;
    for (const host of [x.host, x.host.startsWith("www.") ? x.host.slice(4) : `www.${x.host}`]) {
      for (const proto of ["https:", "http:"]) {
        out.add(`${proto}//${host}${x.pathname}${x.search}`);
        out.add(`${proto}//${host}${alt}${x.search}`);
      }
    }
  } catch {
    /* as given */
  }
  return [...out];
}
