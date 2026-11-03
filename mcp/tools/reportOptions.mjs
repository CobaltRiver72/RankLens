// What a report can choose from, read from the stored checks and scans (free): the days each tracked search was checked with where the client stood, and the map grid
// scans with their dates and layouts. Used by the report service to list the options and to refuse a choice that does not exist.
import { market } from "./competitors.mjs";

const day = (ms) => new Date(ms).toISOString().slice(0, 10);

/** `{ rankings: RankOption[], grid: GridOption[] }` (src/lib/report/selection.ts `Available`); a part that can't be read is empty. */
export async function availableFor(p, month) {
  const id = encodeURIComponent(p.id);
  const [opts, scans] = await Promise.all([market(`report-options?client=${id}&month=${encodeURIComponent(month)}`).catch(() => null), market(`grid/scans?client=${id}&limit=1000`).catch(() => null)]);
  return {
    rankings: opts?.rankings ?? [],
    grid: (scans?.scans ?? []).map((s) => ({ id: s.id, keyword: s.keyword, day: day(s.finishedAt ?? s.startedAt), size: s.size, spacingMiles: s.spacingMiles, source: s.source ?? "manual", status: s.status, shareTop3: s.metrics?.shareTop3 ?? null, points: s.metrics?.points ?? 0 })),
  };
}
