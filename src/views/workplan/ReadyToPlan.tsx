// "Ready to plan": everything RankLens could add to the plan, in one place. Draft-from-data proposals (the existing Draft panel),
// LinkMap's suggestions and page changes, and citations not yet queued. Each shows its reason, its source and date, and an
// "Add to plan" button; nothing is added before the click.

import * as React from "react";
import { ChevronDown, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Select } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { DecisionActions } from "@/components/DecisionActions";
import { DraftPlan } from "@/views/work/DraftPlan";
import { addDecisionToWorkPlan, dismissDecision, useDecisions } from "@/lib/linkmap/decisionsApp";
import { queueCitation } from "@/lib/backlinks/sources";
import { isCriticalPriority } from "@/lib/backlinks/sources";
import type { SourceGapRow } from "@/lib/backlinks/types";
import { categoryLabel } from "@/views/backlinks/SourceGapRow";
import { cn } from "@/lib/utils";
import { fmtDateTime } from "@/lib/ui/format";
import { horizonMonths, monthLabel, updateWork } from "@/lib/work/store";
import { workInputOf } from "@/lib/linkmap/decisions";
import { isLockedWorkKind } from "@/lib/onboarding/lock";
import { useTrackingLock } from "@/lib/onboarding/useOnboarding";

const SHOW_CITATIONS = 6;

function LinkmapList({ projectId, months }: { projectId: string; months: string[] }) {
  const { states, on, error } = useDecisions(projectId);
  const pending = states.filter((s) => s.state === "pending");
  const [month, setMonth] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState<string | null>(null);
  const [err, setErr] = React.useState<string | null>(null);
  // Tracking first: a suggestion that is site, Business Profile or link work waits until the client's tracking is ready (a technical fix does not).
  const tracking = useTrackingLock(projectId);
  const heldByTracking = (d: Parameters<typeof workInputOf>[0]) => {
    if (!tracking.locked) return false;
    try {
      return isLockedWorkKind(workInputOf(d).kind);
    } catch {
      return true;
    }
  };
  if (!pending.length && !error) return on === false ? null : <p className="text-sm text-muted-foreground">Nothing from LinkMap is waiting.</p>;
  return (
    <div className="space-y-2">
      {error && <Note tone="bad">{error}</Note>}
      {err && <Note tone="bad">{err}</Note>}
      <ul className="divide-y border-y">
        {pending.map(({ d }) => {
          const m = month[d.key] ?? months[0];
          return (
            <li key={d.key} className={cn("space-y-2 py-3 [overflow-wrap:anywhere]", d.stale && "opacity-80")}>
              <div className="text-sm font-medium">{d.what}</div>
              {d.why && <p className="text-sm text-muted-foreground">{d.why}</p>}
              <p className="text-xs text-muted-foreground">
                LinkMap · {fmtDateTime(d.scoredAt)}
                {d.ownerOnly ? " · owner only" : ""}
                {d.kind === "gbp" && d.keyword ? ` · keyword: ${d.keyword}` : ""}
                {d.kind === "page-change" && d.pageUrl ? ` · ${d.pageUrl}${d.keyword ? ` · keyword: ${d.keyword}` : ""}` : ""}
                {d.evidence.length && d.kind !== "gbp" ? ` · seen on ${d.evidence.slice(0, 2).join(", ")}` : ""}
              </p>
              {d.stale && <p className="text-xs text-warning">Out of date: score it again before acting on it.</p>}
              <div className="flex flex-wrap items-center gap-2">
                <Select size="sm" value={m} onChange={(e) => setMonth((s) => ({ ...s, [d.key]: e.target.value }))} aria-label={`Month for ${d.what}`}>
                  {months.map((x) => (
                    <option key={x} value={x}>
                      {monthLabel(x)}
                    </option>
                  ))}
                </Select>
                <Button
                  size="sm"
                  disabled={d.stale || busy === d.key || heldByTracking(d)}
                  title={heldByTracking(d) ? "Tracking isn't ready for this client yet (see the note above)." : undefined}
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
                <Button size="sm" variant="ghost" disabled={busy === d.key} onClick={() => void dismissDecision(d)}>
                  Dismiss
                </Button>
              </div>
              {d.apply.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-xs text-muted-foreground">Apply it to the planned link instead</summary>
                  <div className="pt-2">
                    <DecisionActions d={d} />
                  </div>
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
  // Tracking first: citations are link building.
  const tracking = useTrackingLock(projectId);
  const [busy, setBusy] = React.useState<string | null>(null);
  // The ones that matter most first: must-have and core sources.
  const sorted = React.useMemo(() => [...rows].sort((a, b) => Number(isCriticalPriority(b.entry.priority)) - Number(isCriticalPriority(a.entry.priority))), [rows]);
  if (!rows.length) return <p className="text-sm text-muted-foreground">Every source in the library is on the plan or already seen.</p>;
  const shown = all ? sorted : sorted.slice(0, SHOW_CITATIONS);
  return (
    <div className="space-y-2">
      <ul className="divide-y border-y">
        {shown.map((r) => (
          <li key={r.entry.domainKey} className="flex items-center gap-3 py-3">
            <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <div className="text-sm font-medium">{r.entry.name}</div>
              <p className="text-xs text-muted-foreground">
                {categoryLabel(r.entry.category)}
                {isCriticalPriority(r.entry.priority) ? " · must-have or core" : ""} · no link from it seen for this client
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="shrink-0"
              disabled={busy === r.entry.domainKey || tracking.locked}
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
        <Button size="sm" variant="ghost" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </Button>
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
  // Folded away until it is wanted: opened by its own button or by "Draft from data" in the header.
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    if (drafting) setOpen(true);
  }, [drafting]);
  const ref = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    if (drafting) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [drafting]);
  return (
    <section ref={ref} aria-label="Ready to plan" className={cn("min-w-0 space-y-3 rounded-xl border bg-card p-4 shadow-soft", className)}>
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles className="h-5 w-5 text-muted-foreground" aria-hidden />
        <h3 className="text-sm font-semibold">Ready to plan</h3>
        <Chip>{count}</Chip>
        <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? "Hide" : "Show"}
          <ChevronDown className={cn("transition-transform", open && "rotate-180")} aria-hidden />
        </Button>
      </div>
      {open && (
        <div className="space-y-6 border-t pt-3">
          <section className="space-y-3" aria-label="Draft from data">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold">From the data</h4>
              {!drafting && (
                <Button size="sm" variant="outline" onClick={onDraft}>
                  Draft from data
                </Button>
              )}
            </div>
            {drafting ? <DraftPlan projectId={projectId} onClose={onCloseDraft} /> : <p className="text-sm text-muted-foreground">Proposals from the last 28 days of Search Console, the open issues and the alerts, each with its reason.</p>}
          </section>
          <section className="space-y-3" aria-label="From LinkMap">
            <h4 className="text-sm font-semibold">From LinkMap · {lmCount}</h4>
            <LinkmapList projectId={projectId} months={months} />
          </section>
          <section className="space-y-3" aria-label="Citations not yet on the plan">
            <h4 className="text-sm font-semibold">Citations not on the plan · {missing.length}</h4>
            <Citations projectId={projectId} rows={missing} />
          </section>
        </div>
      )}
    </section>
  );
}
