// ---------------------------------------------------------------------------
// Reading the SERP change log from the market store (handoff item D).
//
// Each good check is read against the good check before it, per keyword
// (src/lib/serp/changes.ts), and what differs is stored as a dated change in
// `serp_event` (stable ids: reading a pair twice stores nothing twice). Checks
// set aside as suspect never take part: a bad check is neither a change nor a
// baseline. Run by the rank scheduler after every pass, and once over the
// whole history after a deploy.
//
// The page-type note ("the dominant type no longer matches the target page")
// needs the type of each keyword's target page: its page kind in the sitemap
// inventory (`sitePage`), mapped by src/lib/serp/pageType.ts.
// ---------------------------------------------------------------------------

import { diffMaps, diffOrganic, diffOrigin, originKey } from "../src/lib/serp/changes.ts";
import { pageTypeOfKind } from "../src/lib/serp/pageType.ts";
import { projectDomain } from "../src/lib/projectDomain.ts";
import { rosterKey } from "../src/lib/rank/types.ts";
import { canonicalUrlKey } from "../src/lib/backlinks/urlKey.ts";

/**
 * Store the changes of every good check from `since` on (0: all history) for each client with checks.
 * `tables`: the vault's project, trackedKeyword and sitePage rows. Returns how many changes were new.
 */
export function syncEvents({ store, tables, since = 0, projectId = null }) {
  let added = 0;
  const pages = new Map();
  for (const p of tables.sitePage || []) if (p?.projectId && p.urlKey) pages.set(`${p.projectId}|${p.urlKey}`, p);
  const trackedBy = new Map();
  for (const k of tables.trackedKeyword || []) if (k?.projectId) trackedBy.set(`${k.projectId}|${rosterKey(k.query)}`, k);
  for (const p of (tables.project || []).filter((x) => x && !x.trashedAt && !x.deletedAt && (!projectId || x.id === projectId))) {
    const ownDomain = projectDomain(p);
    const events = [];
    for (const kind of ["organic", "maps"]) {
      for (const c of store.goodChecksSince(p.id, { from: since, kind })) {
        const prev = store.lastGood(p.id, c.keyword, c.location, c.device, c.checkedAt, kind);
        const tracked = trackedBy.get(`${p.id}|${c.keyword}`);
        const targetUrl = tracked?.pageUrl ?? null; // the keyword's target page (TrackedKeyword.pageUrl)
        const key = targetUrl ? canonicalUrlKey(targetUrl) : null;
        const ctx = {
          project: p.id,
          keyword: c.keyword,
          location: c.location,
          device: c.device,
          ownDomain,
          ownNames: [p.name].filter(Boolean),
          targetType: key ? pageTypeOfKind(pages.get(`${p.id}|${key}`)?.kind) : null,
          targetUrl,
        };
        const cur = { id: c.id, checkedAt: c.checkedAt, items: c.items, itemTypes: c.itemTypes, depth: c.depth };
        const before = prev ? { id: prev.id, checkedAt: prev.checkedAt, items: prev.items, itemTypes: prev.itemTypes, depth: prev.depth } : null;
        // A new place to check from: note the switch and read no moves across it (the same Google, a different spot).
        if (prev && originKey(prev.from) !== originKey(c.from)) {
          events.push(...diffOrigin(prev.from, c.from, cur, ctx));
          continue;
        }
        events.push(...(kind === "organic" ? diffOrganic(before, cur, ctx) : diffMaps(before, cur, ctx)));
      }
    }
    if (events.length) added += store.addEvents(events);
  }
  return added;
}
