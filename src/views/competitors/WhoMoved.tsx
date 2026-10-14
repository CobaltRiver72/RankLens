// The "Who moved when" tab: one row per competitor, one column per date, the position in each cell, our row on top.
// Organic and map pack separately; one keyword or each keyword's best position. Read from the stored checks.

import * as React from "react";
import { Loader2 } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { checksSince, type StoredCheck } from "@/lib/market/client";
import { projectDomain } from "@/lib/projectDomain";
import { buildTimeline } from "@/lib/serp/timeline";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";

const RANGES = [14, 30, 90] as const;

function cellClass(v: number | null, prev: number | null | undefined, first: boolean) {
  if (first || v === prev) return "";
  if (v != null && (prev == null || v < prev)) return "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-100";
  return "bg-rose-100 text-rose-900 dark:bg-rose-500/20 dark:text-rose-100";
}

export function WhoMoved({ project }: { project: Project }) {
  const [kind, setKind] = React.useState<"organic" | "maps">("organic");
  const [days, setDays] = React.useState<number>(30);
  const [keyword, setKeyword] = React.useState("");
  const [checks, setChecks] = React.useState<StoredCheck[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const own = projectDomain(project);

  React.useEffect(() => {
    let live = true;
    setChecks(null);
    setError(null);
    checksSince(project.id, kind, days).then(
      (c) => live && setChecks(c),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [project.id, kind, days]);

  const keywords = React.useMemo(() => [...new Set((checks ?? []).map((c) => c.keyword))].sort(), [checks]);
  React.useEffect(() => {
    if (keyword && checks && !keywords.includes(keyword)) setKeyword("");
  }, [keyword, keywords, checks]);
  const chosen = React.useMemo(() => project.competitorDomains ?? [], [project.competitorDomains]);
  const tl = React.useMemo(() => (checks ? buildTimeline(checks, { kind, ownDomain: own, ownNames: [project.name], keyword: keyword || null, chosen }) : null), [checks, kind, own, project.name, keyword, chosen]);
  void db;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Segmented<"organic" | "maps"> value={kind} onChange={setKind} options={[{ value: "organic", label: "Organic" }, { value: "maps", label: "Google Maps" }]} size="sm" label="Organic or map pack" />
        <Segmented<string> value={String(days)} onChange={(v) => setDays(Number(v))} options={RANGES.map((r) => ({ value: String(r), label: `${r} days` }))} size="sm" label="How far back" />
        <select value={keyword} onChange={(e) => setKeyword(e.target.value)} className="h-8 max-w-[16rem] rounded-md border bg-background px-2" aria-label="Keyword">
          <option value="">All keywords (each one's best position)</option>
          {keywords.map((k) => (
            <option key={k} value={k}>
              {k.length > 40 ? `${k.slice(0, 40)}…` : k}
            </option>
          ))}
        </select>
      </div>
      {error ? (
        <p className="text-sm text-rose-600">{error}</p>
      ) : !tl ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Reading the stored checks…</p>
      ) : tl.dates.length === 0 ? (
        <p className="text-sm text-muted-foreground">{kind === "maps" ? "No Google Maps checks stored yet: switch on “Google Maps rank” in SERP Tracker → Tracking setup." : "No checks stored in this period."}</p>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto rounded-xl border bg-card shadow-soft scrollbar-thin">
          <table className="w-max min-w-full text-xs">
            <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
              <tr>
                <th className="sticky left-0 z-20 min-w-[11rem] max-w-[16rem] bg-muted px-2 py-1.5 text-left font-medium">{kind === "maps" ? "Business" : "Site"} (top 10)</th>
                {tl.dates.map((d) => (
                  <th key={d} className="whitespace-nowrap px-2 py-1.5 text-right font-medium" title={d}>
                    {new Date(`${d}T12:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" })}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tl.rows.map((r) => (
                <tr key={r.key} className={cn("border-t", r.own && "bg-emerald-50/60 font-semibold dark:bg-emerald-500/10")}>
                  <th className="sticky left-0 z-10 max-w-[16rem] truncate bg-card px-2 py-1 text-left font-normal" title={r.name}>
                    <span className={cn(r.own && "font-semibold")}>{r.own ? "You" : r.name}</span>
                    {r.chosen && <span className="ml-1 text-[10px] text-muted-foreground">chosen</span>}
                  </th>
                  {r.cells.map((v, i) => (
                    <td key={tl.dates[i]} className={cn("px-2 py-1 text-right tabular-nums", cellClass(v, r.cells[i - 1], i === 0))}>
                      {v == null ? <span className="text-muted-foreground">·</span> : `#${v}`}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Green: moved up or came in that day; red: moved down or dropped out. A dot is outside the top 10. One check per day (the latest).</p>
    </div>
  );
}
