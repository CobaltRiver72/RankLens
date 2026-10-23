// The Keyword page's Google history: one keyword's paid SERP checks (DataForSEO, the serpCheck rows) over time, split by device, with the
// ones that did not find the client kept (drawn at the bottom as "not in the top N", never dropped). Search Console is not here: it is an
// average over every search, this is where the client stood in ONE search. Pure: the page draws from these, the tests load them.

import { positionOf } from "../rank/competitors.ts";
import type { RankedItem } from "../rank/competitors.ts";
import { rosterKey } from "../rank/types.ts";
import { mapsPositionRead, type MapsIdentity } from "../rank/mapsPosition.ts";
import { LEGACY_SERP_DEPTH, normalizeSerpDepth } from "../serp/depth.ts";
import type { SerpCheck } from "../serp/types.ts";

export type HistDevice = "desktop" | "mobile";
export const HIST_DEVICES: readonly HistDevice[] = ["desktop", "mobile"];
export const HIST_DEVICE_NAME: Record<HistDevice, string> = { desktop: "Computer", mobile: "Phone" };

/** One stored check of the keyword, with where the client stood in it worked out. */
export interface HistoryCheck {
  id: string;
  /** Milliseconds. */
  at: number;
  device: HistDevice;
  /** How many results it read (10–100; a check from before depth was kept read 10). */
  depth: number;
  place: string;
  /** The client's organic position, null when it was looked for and not found in the `depth` read. */
  position: number | null;
  /** The client held the featured snippet. */
  snippet: boolean;
  row: SerpCheck;
}

/** Where the client sits on the chart: its position, #1 for a snippet with no organic place, null for "not found". */
export const plotted = (c: Pick<HistoryCheck, "position" | "snippet">): number | null => c.position ?? (c.snippet ? 1 : null);

const hasSnippet = (items: readonly { type: string; domain?: string; url?: string }[], own: string | null | undefined) => {
  if (!own) return false;
  const want = own.toLowerCase().replace(/^www\./, "");
  return items.some((i) => i.type === "featured_snippet" && ((i.domain ?? i.url ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0] === want));
};

/**
 * The keyword's checks that answered, newest first. A check that failed (an error, nothing came back) says nothing about ranking, so it
 * is not here: `failedChecks` counts them. Another keyword's checks are never mixed in.
 */
export function historyOf(rows: readonly SerpCheck[], query: string, own: string | null | undefined): HistoryCheck[] {
  const key = rosterKey(query);
  return rows
    .filter((r) => !r.error && rosterKey(r.keyword) === key)
    .map((r): HistoryCheck => {
      const items = r.items as unknown as RankedItem[];
      return {
        id: r.id,
        at: r.checkedAt,
        device: r.device === "mobile" ? "mobile" : "desktop",
        depth: normalizeSerpDepth(r.depth ?? LEGACY_SERP_DEPTH),
        place: r.locationName,
        position: own ? positionOf(items, own) : null,
        snippet: hasSnippet(r.items, own),
        row: r,
      };
    })
    .sort((a, b) => b.at - a.at);
}

/** How many of the keyword's checks failed (paid, nothing came back): said under the list, never drawn. */
export const failedChecks = (rows: readonly SerpCheck[], query: string): number => rows.filter((r) => r.error && rosterKey(r.keyword) === rosterKey(query)).length;

/** One device's checks, oldest first: the line is drawn from these, never from the mix of both. */
export const deviceChecks = (history: readonly HistoryCheck[], device: HistDevice): HistoryCheck[] => history.filter((h) => h.device === device).sort((a, b) => a.at - b.at);

/** The devices that have a check (a keyword on one device draws one line). */
export const devicesPresent = (history: readonly HistoryCheck[]): HistDevice[] => HIST_DEVICES.filter((d) => history.some((h) => h.device === d));

/** The checks from `start` (ms) on; null keeps them all. */
export const sinceStart = <T extends { at: number }>(items: readonly T[], start: number | null): T[] => (start == null ? [...items] : items.filter((i) => i.at >= start));

/**
 * The words for the bottom of the chart, where the "not found" checks sit: "Not in the top 20" when every one of them read the same depth,
 * "Not found" when they read different depths (the tooltip of each point says its own).
 */
export function notFoundLabel(history: readonly HistoryCheck[]): string | null {
  const lost = history.filter((h) => plotted(h) == null);
  if (!lost.length) return null;
  const depths = new Set(lost.map((h) => h.depth));
  return depths.size === 1 ? `Not in the top ${[...depths][0]}` : "Not found";
}

/** What a point says about itself: "#4", "Snippet", "Not in the top 20". */
export function positionWords(c: Pick<HistoryCheck, "position" | "snippet" | "depth">): string {
  if (c.position != null) return `#${c.position}`;
  if (c.snippet) return "Featured snippet";
  return `Not in the top ${c.depth}`;
}

/** The client's Google Maps position per stored map check (oldest first); a check that did not find it is left out, said in the legend. */
export function mapsPoints(checks: readonly { id: string; checkedAt: number; depth: number; items: readonly RankedItem[]; location: string }[], id: MapsIdentity): { id: string; at: number; position: number; place: string }[] {
  return checks
    .flatMap((c) => {
      const r = mapsPositionRead({ items: c.items, depth: c.depth, checkedAt: c.checkedAt }, id);
      return r?.position != null ? [{ id: c.id, at: c.checkedAt, position: r.position, place: c.location }] : [];
    })
    .sort((a, b) => a.at - b.at);
}

/**
 * The searches "Check again" runs for this keyword: its newest check on each device that is checked (the place and depth it was last run at),
 * never an old place the keyword no longer uses. Nothing for a device with no check yet: that is a first check, from Settings or SERP Explorer.
 */
export function currentSearches(rows: readonly SerpCheck[], query: string, devices?: readonly HistDevice[]): SerpCheck[] {
  const key = rosterKey(query);
  const mine = rows.filter((r) => !r.error && rosterKey(r.keyword) === key);
  const want = devices?.length && mine.some((r) => devices.includes(r.device === "mobile" ? "mobile" : "desktop")) ? devices : HIST_DEVICES;
  return want.flatMap((d) => {
    const newest = mine.filter((r) => (r.device === "mobile" ? "mobile" : "desktop") === d).sort((a, b) => b.checkedAt - a.checkedAt)[0];
    return newest ? [newest] : [];
  });
}

/**
 * The check before this one on the same search (keyword, place and device): what "moved since" compares with. Null when it was the first.
 */
export function previousCheck(history: readonly HistoryCheck[], c: HistoryCheck): HistoryCheck | null {
  return history.filter((h) => h.device === c.device && h.place.trim().toLowerCase() === c.place.trim().toLowerCase() && h.at < c.at).sort((a, b) => b.at - a.at)[0] ?? null;
}
