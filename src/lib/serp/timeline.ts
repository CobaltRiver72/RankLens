// ---------------------------------------------------------------------------
// "Who moved when" (handoff item D): one row per competitor, one column per
// date, the position in each cell, the client's own row on top. Organic and
// map pack separately; one keyword, or (no keyword) each one's best position.
//
// Built from stored checks, so it is the same data the change log reads.
//
// Pure: the app and the MCP load it.
// ---------------------------------------------------------------------------

import { domainOf, type RankedItem } from "../rank/competitors.ts";
import { normalizeDomain } from "../projectDomain.ts";
import { brandMatch } from "../market/competitorsView.ts";
import { dayOf } from "./changes.ts";

export interface TimelineCheck {
  keyword: string;
  checkedAt: number;
  items: readonly RankedItem[];
}

export interface TimelineRow {
  key: string;
  name: string;
  domain: string | null;
  own: boolean;
  /** One per date: the position, or null when not in the top N that day. */
  cells: (number | null)[];
  /** Day-to-day changes in position (including entering and leaving). */
  moves: number;
  chosen: boolean;
}

export interface Timeline {
  dates: string[];
  rows: TimelineRow[];
}

const MAX_ROWS = 40;

export function buildTimeline(
  checks: readonly TimelineCheck[],
  o: { kind: "organic" | "maps"; ownDomain?: string | null; ownNames?: readonly string[]; keyword?: string | null; top?: number; chosen?: readonly string[] },
): Timeline {
  const N = o.top ?? 10;
  const type = o.kind === "maps" ? "maps" : "organic";
  const own = normalizeDomain(o.ownDomain);
  const chosen = new Set((o.chosen ?? []).map((d) => normalizeDomain(d) ?? d));
  const wanted = (checks as readonly TimelineCheck[]).filter((c) => !o.keyword || c.keyword === o.keyword);
  // The latest check of each keyword on each day.
  const perDay = new Map<string, Map<string, TimelineCheck>>();
  for (const c of wanted) {
    const day = dayOf(c.checkedAt);
    if (!perDay.has(day)) perDay.set(day, new Map());
    const m = perDay.get(day)!;
    const cur = m.get(c.keyword);
    if (!cur || c.checkedAt > cur.checkedAt) m.set(c.keyword, c);
  }
  const dates = [...perDay.keys()].sort();
  const isOwn = (key: string, name: string) => !!own && (key === own || key.endsWith(`.${own}`) || (!key.includes(".") && type === "maps" && (brandMatch(name, own) || (o.ownNames ?? []).some((n) => n && n.toLowerCase() === name.toLowerCase()))));

  const rows = new Map<string, { name: string; domain: string | null; cells: (number | null)[] }>();
  const ownRow = { name: "You", domain: own ?? null, cells: dates.map(() => null as number | null) };
  dates.forEach((day, i) => {
    for (const c of perDay.get(day)!.values()) {
      for (const it of c.items) {
        if (it.type !== type || it.rankGroup == null || it.rankGroup > N) continue;
        const dom = domainOf(it) ?? null;
        const title = it.title ?? dom ?? "";
        const key = dom ?? ((it as { cid?: string }).cid ? `cid:${(it as { cid?: string }).cid}` : `name:${title.toLowerCase()}`);
        const cell = (row: { cells: (number | null)[] }) => {
          row.cells[i] = row.cells[i] == null ? it.rankGroup! : Math.min(row.cells[i]!, it.rankGroup!);
        };
        if (isOwn(key, title)) {
          cell(ownRow);
          continue;
        }
        let r = rows.get(key);
        if (!r) rows.set(key, (r = { name: type === "maps" ? title || key : key, domain: dom, cells: dates.map(() => null) }));
        cell(r);
      }
    }
  });

  const moves = (cells: (number | null)[]) => cells.reduce<number>((n, v, i) => (i > 0 && v !== cells[i - 1] ? n + 1 : n), 0);
  const list: TimelineRow[] = [...rows.entries()].map(([key, r]) => ({ key, name: r.name, domain: r.domain, own: false, cells: r.cells, moves: moves(r.cells), chosen: !!r.domain && chosen.has(r.domain) }));
  const seen = (r: TimelineRow) => r.cells.filter((v) => v != null).length;
  const avg = (r: TimelineRow) => {
    const v = r.cells.filter((x): x is number => x != null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 99;
  };
  list.sort((a, b) => Number(b.chosen) - Number(a.chosen) || seen(b) - seen(a) || avg(a) - avg(b) || a.name.localeCompare(b.name));
  return {
    dates,
    rows: [{ key: "own", name: "You", domain: own ?? null, own: true, cells: ownRow.cells, moves: moves(ownRow.cells), chosen: false }, ...list.slice(0, MAX_ROWS)],
  };
}
