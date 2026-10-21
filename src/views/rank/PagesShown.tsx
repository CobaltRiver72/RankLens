// ---------------------------------------------------------------------------
// Which page Google shows for a tracked keyword (Search Console), in the keyword's sheet: what the SERP Tracker's "Wrong page · 16/21
// days" and "11 URL swaps" chips count (2026-10-16: "It says wrong page and 11 URL swaps, how I can see that?").
// - Every page that showed for the keyword over the range: impressions, clicks, average position, the target marked.
// - The swaps: each day the top page changed, from → to, newest first.
// Read from the same summary the table's chips are (lib/rank/trackedPositions.ts), so the numbers always match.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Chip } from "@/components/ui/chip";
import { Button } from "@/components/ui/button";
import { fmtInt, fmtPos } from "@/lib/utils";
import { fmtDate } from "@/lib/ui/format";
import { pageKey, type TrackedSummary } from "@/lib/rank/trackedPositions";

const pathOf = (url: string) => url.replace(/^https?:\/\/[^/]+/i, "") || "/";
const SWAPS_SHOWN = 8;

export function PagesShown({ s, target, range }: { s: TrackedSummary | null; target?: string | null; range: { start: string; end: string } }) {
  const [allSwaps, setAllSwaps] = React.useState(false);
  if (!s || !s.days) return <p className="text-xs text-muted-foreground">No Search Console data for this keyword from {fmtDate(range.start)} to {fmtDate(range.end)}.</p>;
  // Days with numbers but no page rows (the page read failed, or this client has no per-page data): nothing to say about which page led.
  if (!s.byUrl.length) return <p className="text-xs text-muted-foreground">Search Console has no page-by-page detail for this keyword from {fmtDate(range.start)} to {fmtDate(range.end)}, so which page Google shows can't be told.</p>;
  const swaps = [...s.urlSwaps].reverse();
  const shown = allSwaps ? swaps : swaps.slice(0, SWAPS_SHOWN);
  return (
    <div className="space-y-4">
      <p className="text-xs text-muted-foreground">
        Search Console, {fmtDate(range.start)} → {fmtDate(range.end)}.{" "}
        {target
          ? s.cannibalization
            ? s.targetPosition == null
              ? `The target page (${pathOf(target)}) did not show for this keyword at all.`
              : `Another page than the target was Google's top page on ${s.daysOffTarget} of the ${s.daysWithPages} days with pages.`
            : `The target page (${pathOf(target)}) was the top page every day.`
          : "No target page set for this keyword."}
        {s.targetRanksNow ? " The target is the top page over the last 7 days." : ""}
      </p>

      <ul className="divide-y rounded-lg border text-sm">
        <li className="flex items-center gap-3 px-3 py-1.5 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1">Page</span>
          <span className="w-16 shrink-0 text-right">Impr.</span>
          <span className="w-12 shrink-0 text-right">Clicks</span>
          <span className="w-12 shrink-0 text-right">Pos.</span>
        </li>
        {s.byUrl.map((u) => (
          <li key={u.page} className="flex min-h-10 items-center gap-3 px-3 py-1.5">
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <span className="truncate" title={u.page}>
                {pathOf(u.page)}
              </span>
              {u.isTarget && <Chip variant="good">target</Chip>}
            </span>
            <span className="w-16 shrink-0 text-right tabular-nums">{fmtInt(u.impressions)}</span>
            <span className="w-12 shrink-0 text-right tabular-nums">{fmtInt(u.clicks)}</span>
            <span className="w-12 shrink-0 text-right tabular-nums">{fmtPos(u.position)}</span>
          </li>
        ))}
      </ul>

      <div>
        <p className="mb-1.5 text-xs font-medium">
          {swaps.length ? `${swaps.length} URL swap${swaps.length === 1 ? "" : "s"}: days Google's top page changed` : "No URL swaps: the same page led every day."}
        </p>
        {swaps.length > 0 && (
          <ul className="divide-y rounded-lg border text-xs">
            {shown.map((w) => (
              <li key={w.date + w.to} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5">
                <span className="w-20 shrink-0 tabular-nums text-muted-foreground">{fmtDate(w.date)}</span>
                <span className="min-w-0 truncate" title={w.from}>
                  {pathOf(w.from)}
                </span>
                <span aria-hidden>→</span>
                <span className="min-w-0 truncate font-medium" title={w.to}>
                  {pathOf(w.to)}
                </span>
                {target && pageKey(w.to) === pageKey(target) && <Chip variant="good">target</Chip>}
              </li>
            ))}
          </ul>
        )}
        {swaps.length > SWAPS_SHOWN && (
          <Button variant="link" size="sm" className="px-0" onClick={() => setAllSwaps((v) => !v)}>
            {allSwaps ? "Show fewer" : `Show all ${swaps.length}`}
          </Button>
        )}
      </div>
    </div>
  );
}
