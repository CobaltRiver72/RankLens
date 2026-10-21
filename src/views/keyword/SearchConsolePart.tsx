// Search Console for this keyword: clicks, impressions, CTR and average position for the report period and the period before, and the pages
// that show for it (impressions, clicks, position each: the keyword drawer's list). Read from the stored days / the selected snapshot, the same
// rows the Search Console keywords screen and its drawer read, so the numbers match them.

import { PositionBadge } from "@/components/PositionBadge";
import { Card } from "@/components/ui/card";
import { Section } from "@/components/ui/section";
import { Button } from "@/components/ui/button";
import * as React from "react";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { Chip } from "@/components/ui/chip";
import { Reading } from "@/views/ai/parts";
import type { QueryRow } from "@/lib/db";
import { isRangeId, rangeLabel } from "@/lib/gsc/live";
import { resolveCompareId, useProjectSnapshots, useQueryRows, useRelatedPages } from "@/lib/useData";
import { rosterKey } from "@/lib/rank/types";
import { fmtInt, fmtPct } from "@/lib/utils";
import { useAppState } from "@/store/appState";
import { useDetail } from "@/store/detail";
import type { Period } from "./period";

const sign = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmtInt(Math.abs(n))}`;

/** How a number moved against the period before, in words ("+12 on the period before (30)"); the hint when there is nothing to compare. */
function vs(now: number, before: number | undefined, unit = ""): string {
  if (before == null) return "no period before to compare";
  const d = now - before;
  return d === 0 ? `no change on the period before (${fmtInt(before)}${unit})` : `${sign(d)}${unit} on the period before (${fmtInt(before)})`;
}

/** The first row of a one-keyword read, undefined while it loads, null when the period has none. */
const one = (rows: QueryRow[] | undefined): QueryRow | null | undefined => (rows === undefined ? undefined : (rows[0] ?? null));

/** Search Console's rows for one keyword over the active period and the period before: read once by the page, drawn here and summarised in its header. */
export function useKeywordSc(projectId: string, query: string) {
  const { activeSnapshotId, compareSnapshotId } = useAppState();
  const snapshots = useProjectSnapshots(projectId);
  const compareId = resolveCompareId(snapshots, activeSnapshotId, compareSnapshotId);
  const key = rosterKey(query);
  const cur = one(useQueryRows(activeSnapshotId, { query: key }));
  const prev = one(useQueryRows(compareId, { query: key }));
  const related = useRelatedPages(activeSnapshotId, key);
  const labelOf = (id: string | null) => (id == null ? "" : isRangeId(id) ? rangeLabel(id) : (snapshots.find((s) => s.id === id)?.label ?? ""));
  return { activeSnapshotId, compareId, cur, prev, related, labelOf };
}
export type KeywordSc = ReturnType<typeof useKeywordSc>;

export function SearchConsolePart({ sc, period }: { sc: KeywordSc; period: Period | null }) {
  const { open } = useDetail();
  const { activeSnapshotId, compareId, cur, prev, related, labelOf } = sc;
  const [allPages, setAllPages] = React.useState(false);
  const pages = allPages ? related.items : related.items.slice(0, 5);
  const description = activeSnapshotId && period ? `${labelOf(activeSnapshotId) || period.label}${compareId ? `, against ${labelOf(compareId)}` : ""}` : "The selected period";
  const empty = !activeSnapshotId
    ? { text: "No period selected: pick one in the top bar, or connect Search Console on Imports." }
    : cur === null
      ? { text: "Nothing in this period: Google did not show the client for it, or it is spelled differently there. Try a longer period in the top bar." }
      : null;
  return (
    <div id="kw-gsc" className="scroll-mt-16">
      {cur === undefined && activeSnapshotId ? (
        <Card className="p-4">
          <Section title="Search Console" description={description}>
            <Reading what="Search Console" />
          </Section>
        </Card>
      ) : empty ? (
        <Card className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
          <h2 className="text-base font-semibold tracking-tight">Search Console</h2>
          <span className="min-w-0 flex-1 text-sm text-muted-foreground">{empty.text}</span>
        </Card>
      ) : (
        <Card className="min-w-0 p-4">
          <Section title="Search Console" description={description}>
            <StatGrid cols={4}>
              <StatCard label="Clicks" value={fmtInt(cur!.clicks)} meta={vs(cur!.clicks, prev?.clicks)} />
              <StatCard label="Impressions" value={fmtInt(cur!.impressions)} meta={vs(cur!.impressions, prev?.impressions)} />
              <StatCard label="CTR" value={fmtPct(cur!.ctr)} meta={prev ? `${fmtPct(prev.ctr)} in the period before` : "no period before to compare"} />
              <StatCard label="Average position" value={<PositionBadge position={cur!.position} />} meta={prev ? `${prev.position.toFixed(1)} in the period before (lower is higher on Google)` : "no period before to compare"} />
            </StatGrid>
            {compareId && prev === null && <p className="text-xs text-muted-foreground">Search Console showed nothing for this keyword in the period before.</p>}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold">Pages that show for it</h3>
                <Chip variant="neutral">{related.real ? "From Search Console" : "Guessed"}</Chip>
              </div>
              {related.items.length === 0 ? (
                <p className="text-xs text-muted-foreground">No page found for this keyword in the period. A Search Console file export does not link keywords to pages; sync Search Console on Imports to get exact matches.</p>
              ) : (
                <ul className="divide-y rounded-lg border">
                  {pages.map((it) => (
                    <li key={it.value}>
                      <button type="button" onClick={() => open({ kind: "page", value: it.value })} className="flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm transition-colors hover:bg-accent">
                        <span className="min-w-0 flex-1 truncate" title={it.value}>
                          {it.value.replace(/^https?:\/\/[^/]+/, "") || "/"}
                        </span>
                        <span className="shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                          {fmtInt(it.impressions)} impr. · {fmtInt(it.clicks)} {it.clicks === 1 ? "click" : "clicks"}
                        </span>
                        <PositionBadge position={it.position} className="shrink-0" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {related.items.length > 5 && (
                <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setAllPages((v) => !v)}>
                  {allPages ? "Show the top 5 pages" : `Show all ${related.items.length} pages`}
                </Button>
              )}
              {!related.real && related.items.length > 0 && <p className="text-xs text-muted-foreground">Guessed from how alike the words are, not read from Search Console.</p>}
            </div>
            <p className="text-xs text-muted-foreground">Search Console keeps devices and countries for the whole site, not per keyword, so they are not split out here.</p>
          </Section>
        </Card>
      )}
    </div>
  );
}
