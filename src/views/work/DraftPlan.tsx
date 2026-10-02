// ---------------------------------------------------------------------------
// "Draft next month" (roadmap §3.4; lib/work/plan.ts): proposes a month's Work
// Plan from the last 28 settled Search Console days against the 28 before, the
// open issues and the drop alerts, each item with the reason and the numbers.
// Nothing is written until the operator ticks what they want and presses Add:
// then they become ordinary planned items (with the reason in their notes).
// Reads on request; never writes on its own.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2 } from "lucide-react";
import { db } from "@/lib/db";
import { deriveBrandTerms, makeBrandMatcher } from "@/lib/engine/enrich";
import { rulesFor } from "@/lib/rules";
import { addDays, isoDay } from "@/lib/placement/results";
import { addWork, horizonMonths, monthLabel } from "@/lib/work/store";
import { draftPlan, type DraftItem, type PlanDraft, type QueryRow } from "@/lib/work/plan";
import { kindLabel } from "@/lib/work/types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

async function getRows<T>(path: string, params: Record<string, string>): Promise<T[]> {
  const res = await fetch(`${path}?${new URLSearchParams(params)}`, { cache: "no-store" });
  if (!res.ok) throw new Error(res.status === 409 ? "This client isn't connected to Search Console (connect it on Imports): only issues and the monthly report can be drafted." : `Search Console store: HTTP ${res.status}`);
  return ((await res.json()) as { rows?: T[] }).rows ?? [];
}

const PRIORITY_TONE: Record<string, string> = {
  high: "bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200",
  medium: "bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200",
  low: "bg-muted text-muted-foreground",
};

export function DraftPlan({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const work = useLiveQuery(() => db.workItem.where("projectId").equals(projectId).toArray(), [projectId]);
  const issues = useLiveQuery(() => db.issue.where("projectId").equals(projectId).toArray(), [projectId]);
  const months = React.useMemo(() => horizonMonths(3), []);
  const [month, setMonth] = React.useState(months[1] ?? months[0]);
  const [plan, setPlan] = React.useState<PlanDraft | null>(null);
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [added, setAdded] = React.useState<number | null>(null);
  const [showSkipped, setShowSkipped] = React.useState(false);

  async function read() {
    if (!project || !work || !issues) return;
    setLoading(true);
    setError(null);
    setAdded(null);
    try {
      const today = isoDay(Date.now());
      const end = addDays(today, -3);
      const start = addDays(end, -27);
      const prevEnd = addDays(start, -1);
      const prevStart = addDays(prevEnd, -27);
      const q = (s: string, e: string, extra: Record<string, string> = {}) => ({ client: projectId, start: s, end: e, ...extra });
      let pagesNow: { page: string; clicks: number; impressions: number; position: number }[] = [];
      let pagesPrev: typeof pagesNow = [];
      let queries: QueryRow[] = [];
      let alerts: { kind: string; severity?: string; title: string; detail?: string }[] = [];
      let note: string | null = null;
      try {
        pagesNow = await getRows("/api/gsc/pages", q(start, end, { limit: "500" }));
        pagesPrev = await getRows("/api/gsc/pages", q(prevStart, prevEnd, { limit: "500" }));
        const rules = rulesFor(project);
        const isBrand = makeBrandMatcher(rules.brandTerms.length ? rules.brandTerms : deriveBrandTerms(project.name, project.client));
        const raw = await getRows<{ query: string; clicks: number; impressions: number; position: number }>("/api/gsc/queries", q(start, end, { limit: "1000", order: "impressions" }));
        queries = raw.map((r) => ({ query: r.query, clicks: r.clicks, impressions: r.impressions, position: r.position, branded: isBrand(r.query) }));
        // Which page ranks for each keyword that could become a draft.
        for (const k of queries.filter((r) => !r.branded && r.impressions >= 100 && r.position <= 15).slice(0, 15)) {
          const qp = await getRows<{ page: string; clicks: number; impressions: number }>("/api/gsc/query-pages", q(start, end, { query: k.query }));
          const top = [...qp].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)[0];
          if (top) k.page = top.page;
        }
        const a = await fetch(`/api/gsc/alerts?client=${encodeURIComponent(projectId)}`, { cache: "no-store" });
        if (a.ok) alerts = ((await a.json()) as { alerts?: typeof alerts }).alerts ?? [];
      } catch (e) {
        note = e instanceof Error ? e.message : String(e);
      }
      const result = draftPlan({
        month,
        today,
        periodLabel: `${start} to ${end} vs the 28 days before (${prevStart} to ${prevEnd})`,
        pagesNow,
        pagesPrev,
        queriesNow: queries,
        issues: issues.map((i) => ({ id: i.id, title: i.title, severity: i.severity, status: i.status, url: i.url, category: i.category, linkedWorkItemIds: i.linkedWorkItemIds })),
        work,
        alerts,
      });
      if (note) result.notes.unshift(note);
      setPlan(result);
      setPicked(new Set(result.drafts.map((d) => d.dedupeKey)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  async function addPicked() {
    if (!plan) return;
    const chosen = plan.drafts.filter((d) => picked.has(d.dedupeKey));
    for (const d of chosen) {
      await addWork({ projectId, kind: d.kind, title: d.title, subjectValue: d.subjectValue, priority: d.priority, plannedFor: d.plannedFor, notes: d.reason, evidence: d.evidence, dedupeKey: d.dedupeKey });
    }
    setAdded(chosen.length);
    setPlan(null);
  }

  const toggle = (d: DraftItem) =>
    setPicked((s) => {
      const n = new Set(s);
      if (n.has(d.dedupeKey)) n.delete(d.dedupeKey);
      else n.add(d.dedupeKey);
      return n;
    });

  return (
    <section className="space-y-3 rounded-lg border bg-card p-4" aria-label="Draft a monthly plan">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">Draft a monthly plan</h2>
          <p className="text-xs text-muted-foreground">Proposals from the last 28 days of Search Console, the open issues and the alerts, each with its reason. Nothing is added until you tick it and press Add.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <label htmlFor="dp-month" className="text-xs font-medium text-muted-foreground">
              For
            </label>
            <select id="dp-month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm">
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
          </div>
          <Button onClick={() => void read()} disabled={loading || !project || !work || !issues}>
            {loading && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
            {plan ? "Draft again" : "Draft"}
          </Button>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
      {error && <div className="text-xs text-rose-600">{error}</div>}
      {added !== null && <div className="rounded-md bg-emerald-50 px-2.5 py-1.5 text-xs text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">Added {added} item{added === 1 ? "" : "s"} to {monthLabel(month)}. They are ordinary planned items now: edit, move or drop them.</div>}
      {plan && (
        <div className="space-y-3">
          {plan.notes.map((n, i) => (
            <p key={i} className="rounded-md bg-muted px-2.5 py-1.5 text-xs text-muted-foreground">
              {n}
            </p>
          ))}
          {plan.drafts.length > 0 && (
            <ul className="space-y-2">
              {plan.drafts.map((d) => (
                <li key={d.dedupeKey} className="rounded-md border bg-background p-2.5">
                  <label className="flex cursor-pointer items-start gap-2">
                    <input type="checkbox" className="mt-1 h-4 w-4" checked={picked.has(d.dedupeKey)} onChange={() => toggle(d)} aria-label={`Add: ${d.title}`} />
                    <span className="min-w-0 flex-1 space-y-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{d.title}</span>
                        <span className={cn("rounded px-1.5 py-0.5 text-[11px] font-medium", PRIORITY_TONE[d.priority])}>{d.priority}</span>
                        <span className="text-[11px] text-muted-foreground">{kindLabel(d.kind)}</span>
                      </span>
                      <span className="block text-xs text-muted-foreground">{d.reason}</span>
                      {d.subjectValue && <span className="block truncate text-[11px] text-muted-foreground">{d.subjectValue}</span>}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => void addPicked()} disabled={picked.size === 0}>
              Add {picked.size} to {monthLabel(month)}
            </Button>
            <span className="text-xs text-muted-foreground">
              Read {plan.read.pages} pages, {plan.read.queries} keywords, {plan.read.openIssues} open issues, {plan.read.alerts} alerts.
            </span>
            {plan.skipped.length > 0 && (
              <button type="button" className="text-xs text-muted-foreground underline-offset-4 hover:underline" onClick={() => setShowSkipped((v) => !v)}>
                {showSkipped ? "Hide" : "Show"} {plan.skipped.length} skipped
              </button>
            )}
          </div>
          {showSkipped && (
            <ul className="space-y-1 text-xs text-muted-foreground">
              {plan.skipped.map((s, i) => (
                <li key={i}>
                  <span className="font-medium text-foreground">{s.title}</span> — {s.why}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
