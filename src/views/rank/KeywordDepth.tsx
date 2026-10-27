// ---------------------------------------------------------------------------
// How many Google results ONE keyword's tracked checks read, over the client's depth (SERP Tracker → keyword → Checks). A keyword the
// client is found for at #34 is tracked at 40 or 50 while the others stay at 20: DataForSEO bills per 10 results, so only the
// keywords that need it pay for it. More costs a second click with the monthly cost before → after; less, or the client's, saves at
// once. The MCP's set_keyword_depth does the same.
// ---------------------------------------------------------------------------

import * as React from "react";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { effectiveSchedule, monthlyCost } from "@/lib/rank/schedule";
import { normalizeSerpDepth } from "@/lib/serp/depth";
import { autoDepthOn, isManualDepth } from "@/lib/rank/adaptiveDepth";
import { depthNoteOf } from "@/lib/rank/depthAutoView";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { fmtDate, fmtMoney } from "@/lib/ui/format";
import type { SerpCheckRow } from "@/views/serp/columns";

/** The depths a keyword can be tracked at (DataForSEO reads any whole ten; these are the useful steps). */
export const KEYWORD_DEPTHS = [10, 20, 30, 40, 50, 100] as const;

export function KeywordDepth({ project, keyword, rows }: { project: Project; keyword: TrackedKeyword; rows: readonly SerpCheckRow[] }) {
  const clientDepth = normalizeSerpDepth(project.rankSchedule?.depth ?? 20);
  const now = keyword.depth ? normalizeSerpDepth(keyword.depth) : null;
  const autoNote = depthNoteOf(keyword.depthAuto);
  const manual = isManualDepth(keyword);
  const [ask, setAsk] = React.useState<number | null>(null);
  const costAt = (d: number | null) => monthlyCost(project, [{ ...keyword, depth: d ?? undefined }]).usd;
  const scheduled = !!effectiveSchedule(project, keyword);
  async function save(d: number | null) {
    setAsk(null);
    // A depth chosen here is the owner's: the note of an automatic change goes, so it is never changed automatically again.
    await db.trackedKeyword.update(keyword.id, { depth: d ?? undefined, depthAuto: undefined, updatedAt: Date.now() });
  }
  function choose(v: string) {
    const d = v ? Number(v) : null;
    if (scheduled && costAt(d) > costAt(now) + 1e-9) setAsk(d);
    else void save(d);
  }
  // The newest good check of this keyword that found the client deeper than the tracked checks read: say so, with the fix.
  const tracked = now ?? clientDepth;
  const deeper = [...rows]
    .filter((r) => !r.error && r.domainMatch.organicPosition != null)
    .sort((a, b) => b.checkedAt - a.checkedAt)[0];
  const foundAt = deeper?.domainMatch.organicPosition ?? null;
  const fits = foundAt != null && foundAt > tracked ? KEYWORD_DEPTHS.find((d) => d >= foundAt) ?? 100 : null;
  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <Select size="sm" value={now ?? ""} onChange={(e) => choose(e.target.value)} aria-label="How many Google results this keyword's checks read">
          <option value="">Same as the client (top {clientDepth})</option>
          {KEYWORD_DEPTHS.map((d) => (
            <option key={d} value={d}>
              Top {d}
            </option>
          ))}
        </Select>
        <p className="text-xs text-muted-foreground">{scheduled ? `about ${fmtMoney(costAt(now))} a month for this keyword` : "not checked on a schedule now"}</p>
        {autoNote && <p className="text-xs text-muted-foreground">{autoNote}. {autoDepthOn(project.rankSchedule) ? "It follows the ranking: choose a depth above to keep it fixed." : "Adjust depth automatically is off for this client."}</p>}
        {manual && autoDepthOn(project.rankSchedule) && <p className="text-xs text-muted-foreground">Set by hand: never changed automatically. Choose “Same as the client” to let it follow the ranking.</p>}
      </div>
      {ask != null && (
        <Note
          tone="warning"
          actions={
            <>
              <Button size="sm" onClick={() => void save(ask)}>
                Yes, read the top {ask} · about {fmtMoney(costAt(ask))} a month, was {fmtMoney(costAt(now))}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setAsk(null)}>
                Cancel
              </Button>
            </>
          }
        >
          DataForSEO bills per 10 results: reading the top {ask} costs more on every check of this keyword.
        </Note>
      )}
      {fits != null && ask == null && (
        <Note
          tone="info"
          actions={
            <Button size="sm" variant="outline" onClick={() => choose(String(fits))}>
              Track at top {fits}
            </Button>
          }
        >
          The check of {fmtDate(deeper!.checkedAt)} found you at #{foundAt}, but tracked checks read only the top {tracked}: they would say “Not in top {tracked}”.
        </Note>
      )}
    </div>
  );
}
