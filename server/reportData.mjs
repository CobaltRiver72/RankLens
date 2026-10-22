// What the monthly client report reads from the market store for one client and one month (docs/REPORTS-PLAN.md §2): where the tracked keywords
// stood on Google and in the map pack at the start of the month against the end (src/lib/report/rankings.ts), and the changes in Google's results
// that were notable (the page types it shows, a new AI answer box). Read-only; nothing here spends or writes.

import { projectDomain } from "../src/lib/projectDomain.ts";
import { buildRankings } from "../src/lib/report/rankings.ts";
import { safeLine } from "../src/lib/report/evidence.ts";
import { startedDay } from "../src/lib/report/startDate.ts";

const DAY = 86_400_000;
const MARKET_KINDS = new Set(["page-type-change", "feature-appear", "feature-gone"]);

export function reportData(store, project, month) {
  const [y, m] = month.split("-").map(Number);
  const start = Date.UTC(y, m - 1, 1);
  const end = Date.UTC(y, m, 1) - 1;
  const read = (kind) => store.checksBetween(project.id, { from: start - 12 * DAY, to: end, kind, items: 100, limit: 8000 });
  // The checks nearest the day the SEO work began (14 days either side), so each keyword can say where it stood then. Only when a start day is set.
  // Either field: older clients carry only `startedAt` (ms).
  const startedOn = startedDay(project) || null;
  const startMs = startedOn ? Date.parse(`${startedOn}T00:00:00Z`) : null;
  const readStart = (kind) => (startMs == null ? [] : store.checksBetween(project.id, { from: startMs - 14 * DAY, to: startMs + 14 * DAY + DAY, kind, items: 100, limit: 8000 }));
  const merge = (a, b) => {
    const seen = new Set(a.map((c) => `${c.keyword}|${c.location}|${c.device}|${c.checkedAt}`));
    return [...a, ...b.filter((c) => !seen.has(`${c.keyword}|${c.location}|${c.device}|${c.checkedAt}`))];
  };
  const organic = merge(read("organic"), readStart("organic"));
  const maps = merge(read("maps"), readStart("maps"));
  const domain = projectDomain(project) ?? null;
  let cids = [];
  try {
    cids = store.mapsListings(project.id, { domains: domain ? [domain] : [], names: [project.name], limit: 5 }).map((l) => l.cid).filter(Boolean);
  } catch {
    /* no map data */
  }
  const rankings = buildRankings(organic, maps, { domain, cids, names: [project.name] }, month, { startedOn });
  // Notable changes in Google's results for this client's keywords, in words a client reads (RankLens's own wording of what changed; guarded).
  const market = store
    .events(project.id, { from: start, to: end, limit: 500 })
    .filter((e) => MARKET_KINDS.has(e.kind) && e.severity !== "info")
    .slice(0, 40)
    // The kind and the feature ride along so the report can word each change plainly and keep only the ones a shop owner cares about (monthly.ts `marketLines`).
    .map((e) => ({ keyword: e.keyword, day: e.day, kind: e.kind, ...(e.who ? { who: e.who } : {}), text: safeLine(e.summary, `Google's results for "${e.keyword}" changed.`) }));
  return { rankings, market };
}
