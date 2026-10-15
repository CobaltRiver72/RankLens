// What a frozen snapshot (src/lib/report/snapshot.ts) reads from the market store for one client and one day or month: where the tracked keywords
// stood on Google and in the map pack, the shop's rating and reviews on its map listing, and the map grid scans. Read-only; nothing here spends
// or writes. (The Search Console, AI, links and work parts are read elsewhere: mcp/tools/reportSnapshot.mjs.)

import { projectDomain } from "../src/lib/projectDomain.ts";
import { addDays } from "../src/lib/placement/results.ts";
import { gbpSnapshot, gridSnapshot, pickFor, rankingsSnapshot, dayStartMs } from "../src/lib/report/snapshot.ts";
import { monthRange } from "../src/lib/report/monthly.ts";

const DAY = 86_400_000;

/**
 * The time range of stored checks that can stand for the spec. A start day reads forward: the first check on or after it may be weeks away,
 * so the range runs 45 days from the first check at or after the start (a keyword first checked later than that is not in the starting point).
 */
function window(store, project, spec) {
  if (spec.kind === "start") {
    const first = store.firstCheckAt(project.id);
    if (!first) return null;
    const from = Math.max(dayStartMs(spec.day) - 14 * DAY, first - 1);
    return [from, Math.max(from, dayStartMs(spec.day)) + 45 * DAY];
  }
  if (spec.kind === "month") return [dayStartMs(`${spec.month}-01`), dayStartMs(addDays(monthRange(spec.month).end, 1)) - 1];
  return [dayStartMs(spec.day) - 31 * DAY, dayStartMs(spec.day) + DAY - 1];
}

export function marketSnapshot(store, project, spec) {
  const range = window(store, project, spec);
  const read = (kind) => (range ? store.checksBetween(project.id, { from: range[0], to: range[1], kind, items: 100, limit: 20000 }) : []);
  const organic = read("organic");
  const maps = read("maps");
  const domain = projectDomain(project) ?? null;
  let cids = [];
  try {
    cids = store.mapsListings(project.id, { domains: domain ? [domain] : [], names: [project.name], limit: 5 }).map((l) => l.cid).filter(Boolean);
  } catch {
    /* no map data */
  }
  const id = { domain, cids, names: [project.name] };

  // The map grid: choose each keyword's scan from the list (no points read), then read the points of the chosen ones only.
  let mapGrid = null;
  try {
    const all = store.scansOf(project.id, { limit: 1000 }).filter((s) => s.status === "done" || s.status === "partial");
    const byKeyword = new Map();
    for (const s of all) byKeyword.set(s.keyword, [...(byKeyword.get(s.keyword) ?? []), s]);
    const picked = [];
    for (const list of byKeyword.values()) {
      list.sort((a, b) => (a.finishedAt ?? a.startedAt) - (b.finishedAt ?? b.startedAt));
      const s = pickFor(list, (x) => x.finishedAt ?? x.startedAt, spec);
      if (s) picked.push({ id: s.id, keyword: s.keyword, size: s.size, spacingMiles: s.spacingMiles, startedAt: s.startedAt, finishedAt: s.finishedAt, status: s.status, source: s.source, points: store.scanPoints(s.id).points });
    }
    mapGrid = gridSnapshot(picked, spec);
  } catch {
    /* no map grid data */
  }

  return { rankings: rankingsSnapshot(organic, maps, id, spec), gbp: gbpSnapshot(maps, id, spec), mapGrid };
}

/** A snapshot spec from a query string: kind=start&day= | kind=month&month= | kind=now[&day=]. Null when it is not one. */
export function specFromQuery(q, today = new Date().toISOString().slice(0, 10)) {
  const kind = q.get("kind");
  const day = q.get("day");
  const dayOk = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? "") && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
  if (kind === "start" && dayOk(day)) return { kind: "start", day };
  if (kind === "month" && /^\d{4}-(0[1-9]|1[0-2])$/.test(q.get("month") ?? "")) return { kind: "month", month: q.get("month") };
  if (kind === "now") return { kind: "now", day: dayOk(day) ? day : today };
  return null;
}
