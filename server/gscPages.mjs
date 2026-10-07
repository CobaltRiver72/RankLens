// ---------------------------------------------------------------------------
// Search Console per page for LinkMap's site plan (docs/LINKMAP-API-CONTRACT.md §10.1), from the server's lifetime store.
//
// Only from SYNCED, SETTLED history (src/lib/gsc/coverage.ts): a client that isn't connected, isn't tracked, is still downloading or has
// no settled day gets `not ready` with the reason, never zeros. Reads go through the same reader as /api/gsc (a worker thread when there
// is one), grouped on the store's own integer ids, so a big site never holds the event loop.
//
// `gsc` is { read(fn, ...args), info(site) → { tracked, history } }, supplied by server/index.mjs once the store is open (null before).
// ---------------------------------------------------------------------------

import { usableRange } from "../src/lib/gsc/coverage.ts";
import { WINDOW_NAMES, foldKey, mergeMetrics, windowsFor, ZERO } from "../src/lib/gsc/pageWindows.ts";

const MAX_PAGES_READ = 50_000;
const TOP_QUERIES = 50;
/** Rows read when looking for a page's address variants: a hub page ("/area/") is a substring of hundreds of others. */
const VARIANT_SEARCH_LIMIT = 5000;

/** The usable range for a client, or why there is none. */
export function coverageOf(gsc, project, today) {
  if (!gsc) return { ok: false, reason: "The Search Console store isn't available on this server." };
  const site = project.gscProperty ?? null;
  if (!site) return { ok: false, reason: "This client isn't connected to Search Console (the user connects it on Imports)." };
  const info = gsc.info(site);
  const range = usableRange({ gscProperty: site, tracked: info.tracked, history: info.history }, today);
  if (!range.ok) return range;
  return { ok: true, site, range: { from: range.from, to: range.to }, through: info.history.through, windows: windowsFor(range) };
}

const coverageBody = (c) => ({ from: c.range.from, to: c.range.to, through: c.through, complete: true, windows: Object.fromEntries(c.windows.map((w) => [w.name, { start: w.start, end: w.end, days: w.days, partial: w.partial, ...(w.note ? { note: w.note } : {}) }])) });

/** Every page the store has (and every inventory page without rows), folded, with the four windows. */
export async function pagesReport(gsc, c, inventory = []) {
  const byKey = new Map();
  const slot = (key, url) => {
    let e = byKey.get(key);
    if (!e) byKey.set(key, (e = { urlKey: key, variants: new Map(), win: {} }));
    if (url) e.variants.set(url, 0);
    return e;
  };
  let truncated = false;
  for (const w of c.windows) {
    const { total, rows } = await gsc.read("pages", c.site, w.start, w.end, { limit: MAX_PAGES_READ, order: "impressions" });
    if (total > rows.length) truncated = true;
    const parts = new Map();
    for (const r of rows) {
      const key = foldKey(r.page);
      if (!key) continue;
      const e = slot(key, r.page);
      e.variants.set(r.page, (e.variants.get(r.page) ?? 0) + r.impressions);
      if (!parts.has(key)) parts.set(key, []);
      parts.get(key).push(r);
    }
    for (const [key, list] of parts) byKey.get(key).win[w.name] = mergeMetrics(list);
  }
  const inv = new Set();
  for (const u of inventory) {
    const key = foldKey(u);
    if (!key) continue;
    inv.add(key);
    slot(key, null).inventoryUrl ??= u;
  }
  const items = [...byKey.values()].map((e) => {
    const best = [...e.variants.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? e.inventoryUrl ?? `https://${e.urlKey}`;
    return {
      url: best,
      urlKey: e.urlKey,
      inInventory: inv.has(e.urlKey),
      variants: [...e.variants.keys()].filter((v) => v !== best),
      windows: Object.fromEntries(WINDOW_NAMES.map((n) => [n, e.win[n] ?? ZERO])),
    };
  });
  items.sort((a, b) => b.windows.lifetime.impressions - a.windows.lifetime.impressions || b.windows.lifetime.clicks - a.windows.lifetime.clicks || a.urlKey.localeCompare(b.urlKey));
  return { coverage: coverageBody(c), items, truncated };
}

/** One page: its windows, top queries per window (variants folded), and the variants found. */
export async function pageDetail(gsc, c, url) {
  const key = foldKey(url);
  if (!key) return null;
  const path = key.slice(key.indexOf("/"));
  const needle = path === "/" ? key.slice(0, key.indexOf("/")) : path;
  const life = c.windows.find((w) => w.name === "lifetime");
  const { total: candTotal, rows: cands } = await gsc.read("pages", c.site, life.start, life.end, { search: needle, limit: VARIANT_SEARCH_LIMIT, order: "impressions" });
  const variants = cands.filter((r) => foldKey(r.page) === key).map((r) => r.page);
  const windows = {};
  for (const w of c.windows) {
    const { rows: inWindow } = await gsc.read("pages", c.site, w.start, w.end, { search: needle, limit: VARIANT_SEARCH_LIMIT, order: "impressions" });
    const totals = inWindow.filter((r) => foldKey(r.page) === key);
    const queries = new Map();
    for (const v of variants.slice(0, 12)) {
      const qp = await gsc.read("queryPages", c.site, w.start, w.end, { pageExact: v, limit: 2000 });
      for (const r of qp) {
        const list = queries.get(r.query) ?? [];
        list.push(r);
        queries.set(r.query, list);
      }
    }
    windows[w.name] = {
      totals: totals.length ? mergeMetrics(totals) : ZERO,
      queries: [...queries.entries()]
        .map(([query, list]) => ({ query, ...mergeMetrics(list) }))
        .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions || a.query.localeCompare(b.query))
        .slice(0, TOP_QUERIES)
        .map(({ query, clicks, impressions, position }) => ({ query, clicks, impressions, position })),
    };
  }
  // Addresses further down than the rows read are not seen: said, never hidden.
  return { urlKey: key, variants, windows, coverage: coverageBody(c), ...(candTotal > cands.length ? { variantsMayBeIncomplete: true } : {}) };
}

/** What a safety check needs about pages: lifetime and 12-month clicks, from the stored history. A Map of urlKey → metrics. */
export async function clickFacts(gsc, c) {
  const { items } = await pagesReport(gsc, c, []);
  return new Map(items.map((i) => [i.urlKey, { clicks12m: i.windows.m12.clicks, clicksLifetime: i.windows.lifetime.clicks, impressionsLifetime: i.windows.lifetime.impressions, partial: c.windows.find((w) => w.name === "lifetime")?.partial ?? false }]));
}
