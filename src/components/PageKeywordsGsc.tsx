import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Download, RefreshCw, AlertCircle } from "lucide-react";
import { db } from "@/lib/db";
import { fetchPageKeywords, type PageKeyword } from "@/lib/gsc/sync";
import { gscDaysAgo } from "@/lib/gsc/range";
import { downloadCsv } from "@/lib/export";
import { useDetail } from "@/store/detail";
import { useAppState } from "@/store/appState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PositionBadge } from "@/components/PositionBadge";
import { fmtInt, fmtPct } from "@/lib/utils";

/** Pull every keyword a single page ranked for over a date range (uncapped, live from GSC). */
export function PageKeywordsGsc({ page, siteUrl }: { page: string; siteUrl?: string }) {
  const { open } = useDetail();
  const { activeSnapshotId } = useAppState();
  const snapshot = useLiveQuery(() => (activeSnapshotId ? db.snapshot.get(activeSnapshotId) : undefined), [activeSnapshotId]);
  const [start, setStart] = React.useState(() => gscDaysAgo(92));
  const [end, setEnd] = React.useState(() => gscDaysAgo(2));
  const [rows, setRows] = React.useState<PageKeyword[] | null>(null);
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
    setError("");
    setCount(0);
    setLoading(false);
  }, [page, siteUrl]);

  if (!siteUrl) {
    return (
      <p className="rounded-lg border border-dashed p-3 text-center text-xs text-muted-foreground">
        Connect a GSC property (Imports → Connect Google Search Console) to pull the full keyword list for this page.
      </p>
    );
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
      if (current()) setRows(r);
    } catch (e) {
      if (current()) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (current()) setLoading(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <Input type="date" value={start} onChange={(e) => setStart(e.target.value)} className="h-8 text-xs" />
        <Input type="date" value={end} onChange={(e) => setEnd(e.target.value)} className="h-8 text-xs" />
      </div>
      <div className="flex gap-2">
        <Button size="sm" className="flex-1" onClick={run} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          {loading ? `Fetching… ${count.toLocaleString()}` : "Fetch all keywords"}
        </Button>
        {rows && rows.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            title="Export to CSV"
            onClick={() =>
              downloadCsv(
                `keywords-for-page`,
                [
                  { key: "query", label: "Query", value: (r: PageKeyword) => r.query },
                  { key: "clicks", label: "Clicks", value: (r) => r.clicks },
                  { key: "impressions", label: "Impressions", value: (r) => r.impressions },
                  { key: "ctr", label: "CTR", value: (r) => r.ctr },
                  { key: "position", label: "Position", value: (r) => r.position },
                ],
                rows,
              )
            }
          >
            <Download className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>

      {error && (
        <div className="flex items-start gap-1.5 rounded-md border border-red-200 bg-red-50 p-2 text-xs text-red-800">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {error}
        </div>
      )}

      {rows && (
        <div>
          <div className="mb-1 text-xs text-muted-foreground">
            {fmtInt(rows.length)} keywords ({start} → {end}) — uncapped
          </div>
          <div className="max-h-72 space-y-0.5 overflow-auto rounded-lg border p-1 scrollbar-thin">
            {rows.length === 0 && <p className="p-3 text-center text-xs text-muted-foreground">No keywords returned.</p>}
            {rows.map((r) => (
              <button
                key={r.query}
                onClick={() => open({ kind: "keyword", value: r.query })}
                className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs transition-colors hover:bg-accent"
              >
                <span className="min-w-0 flex-1 truncate" title={r.query}>
                  {r.query}
                </span>
                <span className="shrink-0 text-muted-foreground">{fmtInt(r.clicks)} clk</span>
                <span className="shrink-0 text-muted-foreground">{fmtPct(r.ctr)}</span>
                <PositionBadge position={r.position} className="shrink-0" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
