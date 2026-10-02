// ---------------------------------------------------------------------------
// What one live link did (round 7 §4): the target page's clicks, impressions
// and position 28/56/90 days before vs after its live date, from the lifetime
// Search Console store, and — always beside it — the Google updates, other
// annotations and same-page work in that window (lib/placement/results.ts).
// "Indicative, not proof" when anything overlaps. Reads only.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2 } from "lucide-react";
import { db, type LinkPlanItem } from "@/lib/db";
import { allGoogleUpdates } from "@/lib/placement/googleUpdates";
import { RESULT_LABEL_TEXT, RESULT_WINDOWS, addDays, isoDay, overlapsFor, resultLabel, windowResult, type DayPoint, type WindowResult } from "@/lib/placement/results";
import { pageKey } from "@/lib/rank/trackedPositions";
import { cn } from "@/lib/utils";

/** The spellings Search Console may have stored a page under. */
export function pageVariants(u: string): string[] {
  const out = new Set([u]);
  try {
    const x = new URL(u);
    const alt = x.pathname.endsWith("/") ? x.pathname.slice(0, -1) || "/" : `${x.pathname}/`;
    for (const host of [x.host, x.host.startsWith("www.") ? x.host.slice(4) : `www.${x.host}`]) {
      for (const proto of ["https:", "http:"]) {
        out.add(`${proto}//${host}${x.pathname}`);
        out.add(`${proto}//${host}${alt}`);
      }
    }
  } catch {
    /* as given */
  }
  return [...out];
}

export async function series(projectId: string, start: string, end: string, filter: { page?: string; query?: string }): Promise<DayPoint[]> {
  const q = new URLSearchParams({ client: projectId, start, end, ...filter });
  const res = await fetch(`/api/gsc/series?${q}`);
  if (!res.ok) throw new Error(res.status === 409 ? "This client isn't connected to Search Console (connect it on Imports)." : `Search Console store: HTTP ${res.status}`);
  return ((await res.json()) as { rows?: DayPoint[] }).rows ?? [];
}

const fmtPct = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${v}%`);
const fmtPos = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${v}`);

export function WindowsTable({ windows }: { windows: WindowResult[] }) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-xs">
        <thead className="bg-muted/40 text-muted-foreground">
          <tr>
            <th className="px-2 py-1.5 text-left font-medium">Window</th>
            <th className="px-2 py-1.5 text-right font-medium">Clicks</th>
            <th className="px-2 py-1.5 text-right font-medium">Impressions</th>
            <th className="px-2 py-1.5 text-right font-medium">Position</th>
          </tr>
        </thead>
        <tbody>
          {windows.map((w) => (
            <tr key={w.days} className="border-t">
              <td className="px-2 py-1.5">{w.days} days</td>
              {w.ready && w.after && w.change ? (
                <>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {w.before.clicks} → {w.after.clicks} <span className={cn(w.change.clicks !== null && w.change.clicks > 0 && "text-emerald-600", w.change.clicks !== null && w.change.clicks < 0 && "text-rose-600")}>({fmtPct(w.change.clicks)})</span>
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {w.before.impressions} → {w.after.impressions} ({fmtPct(w.change.impressions)})
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {w.before.position ?? "—"} → {w.after.position ?? "—"} <span className={cn(w.change.position !== null && w.change.position < 0 && "text-emerald-600", w.change.position !== null && w.change.position > 0 && "text-rose-600")}>({fmtPos(w.change.position)})</span>
                  </td>
                </>
              ) : (
                <td colSpan={3} className="px-2 py-1.5 text-right text-muted-foreground">
                  Too soon — not settled in Search Console yet
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function LinkResults({ item }: { item: LinkPlanItem }) {
  const annotations = useLiveQuery(() => db.annotation.where("projectId").equals(item.projectId).toArray(), [item.projectId]);
  const workItems = useLiveQuery(() => db.workItem.where("projectId").equals(item.projectId).toArray(), [item.projectId]);
  const updateRows = useLiveQuery(() => db.googleUpdate.toArray(), []);
  const tracked = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(item.projectId).toArray(), [item.projectId]);
  const [data, setData] = React.useState<{ page: string | null; windows: WindowResult[]; keywords: { query: string; windows: WindowResult[] }[] } | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const liveAt = item.liveAt;
  const today = isoDay(Date.now());
  const widest = Math.max(...RESULT_WINDOWS);
  const start = liveAt ? addDays(liveAt, -widest) : "";
  const end = liveAt ? (addDays(liveAt, widest) < today ? addDays(liveAt, widest) : today) : "";
  const kwKey = (tracked ?? [])
    .filter((k) => k.status === "active" && k.pageUrl && pageKey(k.pageUrl) === pageKey(item.targetPage))
    .slice(0, 5)
    .map((k) => k.query)
    .join("|");

  React.useEffect(() => {
    if (!liveAt) return;
    let cancelled = false;
    setError(null);
    (async () => {
      let rows: DayPoint[] = [];
      let found: string | null = null;
      for (const v of pageVariants(item.targetPage)) {
        rows = await series(item.projectId, start, end, { page: v });
        if (rows.length) {
          found = v;
          break;
        }
      }
      const keywords = [];
      for (const query of kwKey ? kwKey.split("|") : []) {
        const s = await series(item.projectId, start, end, { query });
        keywords.push({ query, windows: RESULT_WINDOWS.map((d) => windowResult(s, liveAt, d, today)) });
      }
      if (!cancelled) setData({ page: found, windows: RESULT_WINDOWS.map((d) => windowResult(rows, liveAt, d, today)), keywords });
    })().catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [item.projectId, item.targetPage, liveAt, start, end, today, kwKey]);

  if (!liveAt) {
    return (
      <section className="space-y-1">
        <h3 className="text-sm font-semibold">Results</h3>
        <p className="text-xs text-muted-foreground">{RESULT_LABEL_TEXT["not-live"]} The live date is set the first time the link is marked live or verified.</p>
      </section>
    );
  }

  const overlaps = annotations && workItems && updateRows ? overlapsFor({ item, start, end, googleUpdates: allGoogleUpdates(updateRows), annotations, workItems, pageKey, today }) : null;
  const label = data ? resultLabel(data.windows, overlaps) : null;

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">Results</h3>
        <span className="text-xs text-muted-foreground">Live since {liveAt}</span>
      </div>
      {error && <div className="text-xs text-rose-600">{error}</div>}
      {!data && !error && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" /> Reading the stored Search Console history…
        </div>
      )}
      {data && (
        <>
          {label && <div className={cn("rounded-md px-2.5 py-1.5 text-xs", label === "indicative-not-proof" ? "bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" : "bg-muted text-muted-foreground")}>{RESULT_LABEL_TEXT[label]}</div>}
          <div className="text-xs text-muted-foreground">{data.page ? <>Target page as Search Console stores it: {data.page}</> : "No stored Search Console rows for this page in the window."}</div>
          <WindowsTable windows={data.windows} />
          {data.keywords.map((k) => (
            <div key={k.query} className="space-y-1">
              <div className="text-xs font-medium">“{k.query}”</div>
              <WindowsTable windows={k.windows} />
            </div>
          ))}
        </>
      )}
      {overlaps && (
        <div className="space-y-1 text-xs">
          <div className="font-medium">Also in the window ({start} to {end})</div>
          {!overlaps.googleUpdates.length && !overlaps.annotations.length && !overlaps.workDone.length && <div className="text-muted-foreground">Nothing else on record.</div>}
          <ul className="space-y-0.5">
            {overlaps.googleUpdates.map((u) => (
              <li key={u.id}>
                Google: <a className="text-primary underline-offset-4 hover:underline" href={u.sourceUrl} target="_blank" rel="noreferrer">{u.name}</a> ({u.date}
                {u.endDate ? ` → ${u.endDate}` : ", still rolling out"})
              </li>
            ))}
            {overlaps.annotations.map((a, i) => (
              <li key={`a${i}`}>
                {a.date}: {a.label} <span className="text-muted-foreground">({a.kind})</span>
              </li>
            ))}
            {overlaps.workDone.map((w, i) => (
              <li key={`w${i}`}>
                {w.doneOn}: work done — {w.title}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
