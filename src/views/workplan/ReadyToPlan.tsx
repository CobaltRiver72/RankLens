// "Ready to plan": everything RankLens could add to the plan, in one place. Draft-from-data proposals (the existing Draft panel),
// LinkMap's suggestions and page changes, and citations not yet queued. Each shows its reason, its source and date, and an
// "Add to plan" button; nothing is added before the click.

import * as React from "react";
import { ChevronDown, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DecisionActions } from "@/components/DecisionActions";
import { DraftPlan } from "@/views/work/DraftPlan";
import { addDecisionToWorkPlan, dismissDecision, useDecisions } from "@/lib/linkmap/decisionsApp";
import { queueCitation } from "@/lib/backlinks/sources";
import { isCriticalPriority } from "@/lib/backlinks/sources";
import type { SourceGapRow } from "@/lib/backlinks/types";
import { categoryLabel } from "@/views/backlinks/SourceGapRow";
import { cn } from "@/lib/utils";
import { horizonMonths, monthLabel, updateWork } from "@/lib/work/store";
import { shortDay } from "@/views/workplan/parts";

const ago = (ms: number) => shortDay(new Date(ms).toISOString().slice(0, 10), String(new Date().getFullYear()));
const SHOW_CITATIONS = 6;

function LinkmapList({ projectId, months }: { projectId: string; months: string[] }) {
  const { states, on, error } = useDecisions(projectId);
  const pending = states.filter((s) => s.state === "pending");
  const [month, setMonth] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState<string | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  if (!pending.length && !error) return on === false ? null : <p className="text-xs text-muted-foreground">Nothing from LinkMap is waiting.</p>;
  return (
    <div className="space-y-1.5">
      {error && <p className="text-xs text-rose-600">{error}</p>}
      {err && <p className="text-xs text-rose-600">{err}</p>}
      <ul className="space-y-1.5">
        {pending.map(({ d }) => {
          const m = month[d.key] ?? months[0];
          return (
            <li key={d.key} className={cn("rounded-md border bg-muted/30 p-2 text-xs [overflow-wrap:anywhere]", d.stale && "opacity-80")}>
              <div className="font-medium">{d.what}</div>
              {d.why && <p className="mt-0.5 text-muted-foreground">{d.why}</p>}
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                LinkMap · {ago(d.scoredAt)}
                {d.ownerOnly ? " · owner only" : ""}
                {d.kind === "gbp" && d.keyword ? ` · keyword: ${d.keyword}` : ""}
                {d.kind === "page-change" && d.pageUrl ? ` · ${d.pageUrl}${d.keyword ? ` · keyword: ${d.keyword}` : ""}` : ""}
                {d.evidence.length && d.kind !== "gbp" ? ` · seen on ${d.evidence.slice(0, 2).join(", ")}` : ""}
              </p>
              {d.stale && <p className="text-[11px] text-amber-700">Out of date: score it again before acting on it.</p>}
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <select value={m} onChange={(e) => setMonth((s) => ({ ...s, [d.key]: e.target.value }))} aria-label={`Month for ${d.what}`} className="h-7 rounded-md border bg-background px-1.5 text-[11px]">
                  {months.map((x) => (
                    <option key={x} value={x}>
                      {monthLabel(x)}
                    </option>
                  ))}
                </select>
                <Button
                  size="sm"
                  className="h-7 px-2 text-[11px]"
                  disabled={d.stale || busy === d.key}
                  onClick={async () => {
                    setBusy(d.key);
                    setErr(null);
                    try {
                      const r = await addDecisionToWorkPlan(d);
                      if (r.added) await updateWork(r.id, { plannedFor: m });
                    } catch (e) {
                      setErr(e instanceof Error ? e.message : String(e));
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  Add to plan
                </Button>
                <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]" disabled={busy === d.key} onClick={() => void dismissDecision(d)}>
                  Dismiss
                </Button>
              </div>
              {d.apply.length > 0 && (
                <details className="mt-1">
                  <summary className="cursor-pointer text-[11px] text-muted-foreground">Apply it to the planned link instead</summary>
                  <DecisionActions d={d} />
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Citations({ projectId, rows }: { projectId: string; rows: SourceGapRow[] }) {
  const [all, setAll] = React.useState(false);
  const [busy, setBusy] = React.useState<string | null>(null);
  // The ones that matter most first: must-have and core sources.
  const sorted = React.useMemo(() => [...rows].sort((a, b) => Number(isCriticalPriority(b.entry.priority)) - Number(isCriticalPriority(a.entry.priority))), [rows]);
  if (!rows.length) return <p className="text-xs text-muted-foreground">Every source in the library is on the plan or already seen.</p>;
  const shown = all ? sorted : sorted.slice(0, SHOW_CITATIONS);
  return (
    <div className="space-y-1.5">
      <ul className="space-y-1.5">
        {shown.map((r) => (
          <li key={r.entry.domainKey} className="flex items-start gap-2 rounded-md border bg-muted/30 p-2 text-xs">
            <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <div className="font-medium">{r.entry.name}</div>
              <p className="text-[11px] text-muted-foreground">
                {categoryLabel(r.entry.category)}
                {isCriticalPriority(r.entry.priority) ? " · must-have or core" : ""} · no link from it seen for this client · Source library
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="h-7 shrink-0 px-2 text-[11px]"
              disabled={busy === r.entry.domainKey}
              onClick={async () => {
                setBusy(r.entry.domainKey);
                try {
                  await queueCitation(projectId, r.entry);
                } finally {
                  setBusy(null);
                }
              }}
            >
              Add to plan
            </Button>
          </li>
        ))}
      </ul>
      {rows.length > SHOW_CITATIONS && (
        <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </div>
  );
}

export function ReadyToPlan({
  projectId,
  gapRows,
  drafting,
  onCloseDraft,
  onDraft,
  className,
}: {
  projectId: string;
  gapRows: SourceGapRow[];
  drafting: boolean;
  onCloseDraft: () => void;
  onDraft: () => void;
  className?: string;
}) {
  const months = React.useMemo(() => horizonMonths(3), []);
  const { states } = useDecisions(projectId);
  const lmCount = states.filter((s) => s.state === "pending").length;
  const missing = React.useMemo(() => gapRows.filter((r) => !r.present && !r.queued), [gapRows]);
  const count = lmCount + missing.length;
  // Wide screens keep it open beside the plan; narrower ones fold it above the plan, opened by the header button.
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    if (drafting) setOpen(true);
  }, [drafting]);
  const ref = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    if (drafting) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [drafting]);
  return (
    <aside ref={ref} aria-label="Ready to plan" className={cn("min-w-0 rounded-xl border bg-card shadow-soft", className)}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center gap-2 px-4 py-3 text-left 2xl:pointer-events-none">
        <Sparkles className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h3 className="text-sm font-semibold">Ready to plan</h3>
        <span className="rounded-full bg-muted px-2 py-px text-[11px] tabular-nums text-muted-foreground">{count}</span>
        <ChevronDown className={cn("ml-auto h-4 w-4 text-muted-foreground transition-transform 2xl:hidden", open && "rotate-180")} aria-hidden />
      </button>
      <div className={cn("space-y-4 px-4 pb-4", open ? "block" : "hidden", "2xl:block")}>
        <section className="space-y-2" aria-label="Draft from data">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">From the data</h4>
            {!drafting && (
              <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={onDraft}>
                Draft from data
              </Button>
            )}
          </div>
          {drafting ? <DraftPlan projectId={projectId} onClose={onCloseDraft} /> : <p className="text-xs text-muted-foreground">Proposals from the last 28 days of Search Console, the open issues and the alerts, each with its reason.</p>}
        </section>
        <section className="space-y-2" aria-label="From LinkMap">
          <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">From LinkMap · {lmCount}</h4>
          <LinkmapList projectId={projectId} months={months} />
        </section>
        <section className="space-y-2" aria-label="Citations not yet on the plan">
          <h4 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Citations not on the plan · {missing.length}</h4>
          <Citations projectId={projectId} rows={missing} />
        </section>
      </div>
    </aside>
  );
}
