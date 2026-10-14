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
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { fmtDate, fmtRange } from "@/lib/ui/format";
import { ICON } from "@/lib/ui/sizes";
import { cn, fmtInt, fmtPos } from "@/lib/utils";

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

/** A change as a signed percent ("+40%") or signed places ("-2.1"): these are changes, not the shared percent and rank formats. */
const signedPct = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${v}%`);
const signedPos = (v: number | null) => (v === null ? "—" : `${v > 0 ? "+" : ""}${v}`);

/** A before → after cell: the two numbers on the first line, the change under it (right-aligned like the column). */
function Change({ now, change, tone }: { now: string; change: string; tone?: "good" | "bad" }) {
  return (
    <>
      <div>{now}</div>
      <div className={cn("text-[11px]", tone === "good" ? "text-good" : tone === "bad" ? "text-bad" : "text-muted-foreground")}>{change}</div>
    </>
  );
}

/** A short fixed grid (the guide allows a hand-written table for it): 44 px rows, two lines in a cell so it stays narrow on a phone. */
export function WindowsTable({ windows }: { windows: WindowResult[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full text-xs">
        <thead className="bg-muted/40 text-muted-foreground">
          <tr className="h-9">
            <th className="px-3 text-left font-medium">Window</th>
            <th className="px-3 text-right font-medium">Clicks</th>
            <th className="px-3 text-right font-medium">Impressions</th>
            <th className="px-3 text-right font-medium">Position</th>
          </tr>
        </thead>
        <tbody>
          {windows.map((w) => (
            <tr key={w.days} className="h-14 border-t">
              <td className="px-3">{w.days} days</td>
              {w.ready && w.after && w.change ? (
                <>
                  <td className="px-3 text-right tabular-nums">
                    <Change now={`${fmtInt(w.before.clicks)} → ${fmtInt(w.after.clicks)}`} change={signedPct(w.change.clicks)} tone={w.change.clicks !== null && w.change.clicks > 0 ? "good" : w.change.clicks !== null && w.change.clicks < 0 ? "bad" : undefined} />
                  </td>
                  <td className="px-3 text-right tabular-nums">
                    <Change now={`${fmtInt(w.before.impressions)} → ${fmtInt(w.after.impressions)}`} change={signedPct(w.change.impressions)} />
                  </td>
                  <td className="px-3 text-right tabular-nums">
                    <Change now={`${fmtPos(w.before.position)} → ${fmtPos(w.after.position)}`} change={signedPos(w.change.position)} tone={w.change.position !== null && w.change.position < 0 ? "good" : w.change.position !== null && w.change.position > 0 ? "bad" : undefined} />
                  </td>
                </>
              ) : (
                <td colSpan={3} className="px-3 text-right text-muted-foreground">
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
      <Section title="Results">
        <p className="text-xs text-muted-foreground">{RESULT_LABEL_TEXT["not-live"]} The live date is set the first time the link is marked live or verified.</p>
      </Section>
    );
  }

  const overlaps = annotations && workItems && updateRows ? overlapsFor({ item, start, end, googleUpdates: allGoogleUpdates(updateRows), annotations, workItems, pageKey, today }) : null;
  const label = data ? resultLabel(data.windows, overlaps) : null;

  return (
    <Section title="Results" actions={<span className="text-xs text-muted-foreground">Live since {fmtDate(liveAt)}</span>}>
      {error && <Note tone="bad">{error}</Note>}
      {!data && !error && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className={cn(ICON.inline, "animate-spin")} aria-hidden /> Reading the stored Search Console history…
        </div>
      )}
      {data && (
        <>
          {label && <Note tone={label === "indicative-not-proof" ? "warning" : "neutral"}>{RESULT_LABEL_TEXT[label]}</Note>}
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
          <div className="font-medium">Also in the window ({fmtRange(start, end)})</div>
          {!overlaps.googleUpdates.length && !overlaps.annotations.length && !overlaps.workDone.length && <div className="text-muted-foreground">Nothing else on record.</div>}
          <ul className="space-y-0.5">
            {overlaps.googleUpdates.map((u) => (
              <li key={u.id}>
                Google: <a className="text-primary underline-offset-4 hover:underline" href={u.sourceUrl} target="_blank" rel="noreferrer">{u.name}</a> ({fmtDate(u.date)}
                {u.endDate ? ` – ${fmtDate(u.endDate)}` : ", still rolling out"})
              </li>
            ))}
            {overlaps.annotations.map((a, i) => (
              <li key={`a${i}`}>
                {fmtDate(a.date)}: {a.label} <span className="text-muted-foreground">({a.kind})</span>
              </li>
            ))}
            {overlaps.workDone.map((w, i) => (
              <li key={`w${i}`}>
                {fmtDate(w.doneOn)}: work done — {w.title}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}
