// Every read the Keyword page makes, once each, so the parts that need the same answer share it (the latest Google checks feed the header, the
// Google results, the competitors and What it takes). Each read has its own loading and error state (useRead); none of them spends.

import type { Project, TrackedKeyword } from "@/lib/db";
import { rosterKey } from "@/lib/rank/types";
import { projectDomain } from "@/lib/projectDomain";
import { checksSince, competitorPositions, latestChecks, latestFinderChecks, latestMapsChecks, type MarketCheck, type StoredCheck } from "@/lib/market/client";
import { aiKeywords, type AiKeywords } from "@/lib/ai/client";
import { gridScan, gridScans, type GridScanDetail, type GridScanRow } from "@/lib/grid/client";
import { confirmedHome } from "@/lib/serp/point";
import { useRead, type Read } from "./useRead";

export type PosPoints = Awaited<ReturnType<typeof competitorPositions>>;

export interface KeywordReads {
  /** The latest Google check per search (every keyword of the client): the page filters its own keyword. */
  checks: Read<MarketCheck[]>;
  /** The latest Google Maps checks (100 deep). */
  maps: Read<MarketCheck[]>;
  /** The latest Local Finder checks; none read while the client's switch is off. */
  finder: Read<MarketCheck[]>;
  /** This keyword's Google checks over the period: the client's and the chosen competitors' positions, per check. */
  points: Read<PosPoints>;
  /** This keyword's Google Maps checks over the period, results included. */
  mapsHistory: Read<StoredCheck[]>;
  /** AI Visibility → Keywords: the board (read whole, one call), the page picks its row. */
  ai: Read<AiKeywords>;
  /** This keyword's Map grid scans, newest first. */
  grid: Read<GridScanRow[]>;
}

export function useKeywordReads(project: Project, query: string, tracked: TrackedKeyword | null, days: number): KeywordReads {
  const id = project.id;
  const key = rosterKey(query);
  const own = projectDomain(project);
  const domains = [own, ...(tracked?.competitors ?? []).map((c) => c.domain)].filter(Boolean) as string[];
  return {
    checks: useRead(() => latestChecks(id), `checks|${id}`),
    maps: useRead(() => latestMapsChecks(id, 100), `maps|${id}`),
    finder: useRead(project.finderSchedule?.on ? () => latestFinderChecks(id, 100) : null, `finder|${id}|${project.finderSchedule?.on ? 1 : 0}`),
    points: useRead(domains.length ? () => competitorPositions(id, query, domains, days) : null, `points|${id}|${key}|${days}|${domains.join(",")}`),
    mapsHistory: useRead(() => checksSince(id, "maps", days, query, 100), `mapsHistory|${id}|${key}|${days}`),
    ai: useRead(() => aiKeywords(id), `ai|${id}`),
    grid: useRead(confirmedHome(project) ? () => gridScans(id, key).then((r) => r.scans) : null, `grid|${id}|${key}|${confirmedHome(project) ? 1 : 0}`),
  };
}

/** One grid scan in full (its points, businesses and the scan before), read when a scan is picked. */
export function useGridScan(projectId: string, scanId: string | null): Read<GridScanDetail> {
  return useRead(scanId ? () => gridScan(projectId, scanId).then(({ ok: _ok, ...d }) => d as GridScanDetail) : null, `scan|${projectId}|${scanId ?? ""}`);
}
