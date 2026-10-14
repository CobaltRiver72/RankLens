import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Download, Loader2, RefreshCw } from "lucide-react";
import { db } from "@/lib/db";
import { fetchPageKeywords, type PageKeyword } from "@/lib/gsc/sync";
import { gscDaysAgo } from "@/lib/gsc/range";
import { downloadCsv } from "@/lib/export";
import { useDetail } from "@/store/detail";
import { useAppState } from "@/store/appState";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PositionBadge } from "@/components/PositionBadge";
import { fmtInt, fmtPct } from "@/lib/utils";
import { fmtRange } from "@/lib/ui/format";

/** How many keywords to list at first, and how many more "Show more" adds: the list is every keyword the page ranks for. */
const STEP = 25;

/** Pull every keyword a single page ranked for over a date range (every keyword, live from Search Console). */
export function PageKeywordsGsc({ page, siteUrl }: { page: string; siteUrl?: string }) {
  const { open } = useDetail();
  const { activeSnapshotId } = useAppState();
  const snapshot = useLiveQuery(() => (activeSnapshotId ? db.snapshot.get(activeSnapshotId) : undefined), [activeSnapshotId]);
  const [start, setStart] = React.useState(() => gscDaysAgo(92));
  const [end, setEnd] = React.useState(() => gscDaysAgo(2));
  const [rows, setRows] = React.useState<PageKeyword[] | null>(null);
  // The dates the shown rows were fetched for (the inputs can move on while the list stays).
  const [shownRange, setShownRange] = React.useState<{ start: string; end: string } | null>(null);
  const [limit, setLimit] = React.useState(STEP);
  const [loading, setLoading] = React.useState(false);
  const [count, setCount] = React.useState(0);
  const [error, setError] = React.useState("");

  // The drawer reuses this component when it moves from one page to another,
  // so the previous page's keywords stayed listed under the new page's title —
  // and a fetch still in flight for the old page landed there too. A new page
  // starts empty, and only the latest run may write its answer.
  const runId = React.useRef(0);
  React.useEffect(() => {
    runId.current += 1;
    setRows(null);
    setShownRange(null);
    setLimit(STEP);
    setError("");
    setCount(0);
    setLoading(false);
  }, [page, siteUrl]);

  if (!siteUrl) {
    return <Note tone="info">Connect Search Console on Imports to get the full keyword list for this page.</Note>;
  }

  async function run() {
    const mine = ++runId.current;
    const current = () => runId.current === mine;
    setLoading(true);
    setError("");
    setCount(0);
    try {
      const r = await fetchPageKeywords(siteUrl!, page, start, end, (n) => current() && setCount(n), {
        consolidated: !!snapshot?.urlsNormalized,
      });
      if (current()) {
        setRows(r);
        setShownRange({ start, end });
        setLimit(STEP);
      }
    } catch (e) {
      // The reason stays in the tooltip of the note; the sentence is for a shop owner.
      if (current()) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (current()) setLoading(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="From">
          <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label="To">
          <Input type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
        </Field>
      </div>
      <div className="flex gap-2">
        <Button className="flex-1" onClick={run} disabled={loading}>
          {loading ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
          {loading ? `Getting keywords… ${fmtInt(count)}` : "Get all keywords"}
        </Button>
        {rows && rows.length > 0 && (
          <Button
            size="icon"
            variant="outline"
            title="Export to CSV"
            aria-label="Export to CSV"
            onClick={() =>
              downloadCsv(
                `keywords-for-page`,
                [
                  { key: "query", label: "Keyword", value: (r: PageKeyword) => r.query },
                  { key: "clicks", label: "Clicks", value: (r) => r.clicks },
                  { key: "impressions", label: "Impressions", value: (r) => r.impressions },
                  { key: "ctr", label: "CTR", value: (r) => r.ctr },
                  { key: "position", label: "Position", value: (r) => r.position },
                ],
                rows,
              )
            }
          >
            <Download aria-hidden />
          </Button>
        )}
      </div>

      {error && (
        <Note tone="bad">
          <span title={error}>Google didn&rsquo;t answer. Try again in a minute.</span>
        </Note>
      )}

      {rows && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {fmtInt(rows.length)} keywords{shownRange ? `, ${fmtRange(shownRange.start, shownRange.end)}` : ""}. This is every keyword the page ranked for.
          </p>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No keywords came back for these dates.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {rows.slice(0, limit).map((r) => (
                <li key={r.query}>
                  <button
                    type="button"
                    onClick={() => open({ kind: "keyword", value: r.query })}
                    className="flex min-h-11 w-full items-center gap-3 px-3 text-left text-sm transition-colors hover:bg-accent"
                  >
                    <span className="min-w-0 flex-1 truncate" title={r.query}>
                      {r.query}
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{fmtInt(r.clicks)} clicks</span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{fmtPct(r.ctr)}</span>
                    <PositionBadge position={r.position} className="shrink-0" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {rows.length > limit && (
            <div className="flex justify-center">
              <Button variant="outline" size="sm" onClick={() => setLimit((n) => n + STEP)}>
                Show {fmtInt(Math.min(STEP, rows.length - limit))} more
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
