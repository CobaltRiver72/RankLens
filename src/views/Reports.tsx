// ---------------------------------------------------------------------------
// Reports — the monthly client report (roadmap §3.6; lib/report/monthly.ts): one
// per client, from the same numbers. Pick the month, open a client's report, and
// print it (or save it as a PDF from the print dialog). It is read on request:
// opening a report reads that client's Search Console history, nothing is
// written, and nothing is invented (a client without Search Console says so).
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { FileText, Loader2, Printer } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { deriveBrandTerms, makeBrandMatcher } from "@/lib/engine/enrich";
import { rulesFor } from "@/lib/rules";
import { isoDay } from "@/lib/placement/results";
import { gatherReport, type GscReaders } from "@/lib/report/gather";
import { buildReport, monthLabel, prevMonth, renderReportHtml, type ClientReport } from "@/lib/report/monthly";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { FillView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";

const PREPARED_KEY = "ranklens.report.preparedBy";

function readersFor(projectId: string, isBrand: (q: string) => boolean): GscReaders {
  const get = async <T,>(path: string, params: Record<string, string>): Promise<T> => {
    const res = await fetch(`${path}?${new URLSearchParams({ client: projectId, ...params })}`, { cache: "no-store" });
    if (!res.ok) throw new Error(res.status === 409 ? "not-connected" : `Search Console store: HTTP ${res.status}`);
    return (await res.json()) as T;
  };
  return {
    summary: async (start, end) => (await get<{ summary: { clicks: number; impressions: number; ctr: number; position: number | null } }>("/api/gsc/summary", { start, end })).summary,
    pages: async (start, end) => (await get<{ rows: { page: string; clicks: number; impressions: number; position: number }[] }>("/api/gsc/pages", { start, end, limit: "500" })).rows,
    queries: async (start, end) => (await get<{ rows: { query: string; clicks: number; impressions: number; position: number }[] }>("/api/gsc/queries", { start, end, limit: "1000" })).rows.map((r) => ({ ...r, branded: isBrand(r.query) })),
  };
}

function lastMonths(n: number): string[] {
  const out: string[] = [];
  let m = isoDay(Date.now()).slice(0, 7);
  for (let i = 0; i < n; i++) {
    m = prevMonth(m);
    out.push(m);
  }
  return out;
}

export function Reports() {
  const projects = useLiveQuery(() => db.project.toArray(), []);
  const months = React.useMemo(() => lastMonths(12), []);
  const [month, setMonth] = React.useState(months[0]);
  const [preparedBy, setPreparedBy] = React.useState(() => {
    try {
      return localStorage.getItem(PREPARED_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const [open, setOpen] = React.useState<{ project: Project; report: ClientReport; html: string } | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const frame = React.useRef<HTMLIFrameElement>(null);

  const setPrepared = (v: string) => {
    setPreparedBy(v);
    try {
      localStorage.setItem(PREPARED_KEY, v);
    } catch {
      /* a convenience only */
    }
  };

  async function openReport(project: Project) {
    setBusy(project.id);
    setError(null);
    try {
      const [workItem, linkPlanItem, prRelease, syndication, issue] = await Promise.all([
        db.workItem.where("projectId").equals(project.id).toArray(),
        db.linkPlanItem.where("projectId").equals(project.id).toArray(),
        db.prRelease.where("projectId").equals(project.id).toArray(),
        db.syndication.where("projectId").equals(project.id).toArray(),
        db.issue.where("projectId").equals(project.id).toArray(),
      ]);
      const rules = rulesFor(project);
      const isBrand = makeBrandMatcher(rules.brandTerms.length ? rules.brandTerms : deriveBrandTerms(project.name, project.client));
      let readers: GscReaders | null = readersFor(project.id, isBrand);
      let gscNote: string | undefined;
      let input;
      try {
        input = await gatherReport({ client: { id: project.id, name: project.name }, month, today: isoDay(Date.now()), preparedBy: preparedBy.trim() || undefined, readers, tables: { workItem, linkPlanItem, prRelease, syndication, issue } });
      } catch (e) {
        // Not connected (or the store is down): the rest of the report is still real.
        readers = null;
        gscNote = e instanceof Error && e.message === "not-connected" ? "This client isn't connected to Search Console (connect it on Imports), so the report has no traffic numbers." : `Search Console couldn't be read (${e instanceof Error ? e.message : String(e)}), so the report has no traffic numbers.`;
        input = await gatherReport({ client: { id: project.id, name: project.name }, month, today: isoDay(Date.now()), preparedBy: preparedBy.trim() || undefined, readers, gscNote, tables: { workItem, linkPlanItem, prRelease, syndication, issue } });
      }
      const report = buildReport(input);
      setOpen({ project, report, html: renderReportHtml(report) });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }

  const sorted = [...(projects ?? [])].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <FillView>
      <PageHeader
        title="Reports"
        subtitle="One monthly report per client, from the same numbers. Open one, then print it or save it as a PDF."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="rp-month" className="text-xs font-medium text-muted-foreground">
                Month
              </label>
              <select id="rp-month" value={month} onChange={(e) => (setMonth(e.target.value), setOpen(null))} className="h-9 rounded-md border bg-background px-2 text-sm">
                {months.map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="rp-by" className="text-xs font-medium text-muted-foreground">
                Prepared by (optional)
              </label>
              <input id="rp-by" value={preparedBy} onChange={(e) => setPrepared(e.target.value)} placeholder="Your agency's name" className="h-9 w-48 rounded-md border bg-background px-2 text-sm" />
            </div>
          </div>
        }
      />
      {error && <div className="text-sm text-rose-600">{error}</div>}
      {!projects ? null : sorted.length === 0 ? (
        <EmptyState icon={FileText} title="No clients yet" description="Add a client project first." />
      ) : (
        <div className="grid min-h-0 flex-1 gap-4 xl:grid-cols-[16rem_1fr]">
          <ul className="max-h-[40vh] space-y-1 overflow-auto rounded-lg border bg-card p-2 xl:max-h-none" aria-label="Clients">
            {sorted.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => void openReport(p)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-muted ${open?.project.id === p.id ? "bg-muted font-medium" : ""}`}
                  aria-label={`Open the ${monthLabel(month)} report for ${p.name}`}
                >
                  <span className="min-w-0 truncate">{p.name}</span>
                  {busy === p.id ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> : <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
                </button>
              </li>
            ))}
          </ul>
          <div className="flex min-h-[24rem] min-w-0 flex-col gap-2">
            {open ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{open.report.client.name}</div>
                    <div className="text-xs text-muted-foreground">{monthLabel(month)} · {open.report.headline[0]}</div>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => frame.current?.contentWindow?.print()}>
                    <Printer className="mr-1 h-4 w-4" /> Print / save as PDF
                  </Button>
                </div>
                <iframe ref={frame} title={`${open.report.client.name} — ${monthLabel(month)}`} srcDoc={open.html} sandbox="allow-same-origin allow-modals" className="min-h-[30rem] w-full flex-1 rounded-lg border bg-white" />
              </>
            ) : (
              <EmptyState icon={FileText} title="Pick a client" description={`Open a client to read their ${monthLabel(month)} report.`} />
            )}
          </div>
        </div>
      )}
    </FillView>
  );
}
