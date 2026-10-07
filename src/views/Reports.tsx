// ---------------------------------------------------------------------------
// Reports — the monthly client report (roadmap §3.6; lib/report/monthly.ts): one
// per client, from the same numbers. Pick the month, open a client's report, and
// print it (or save it as a PDF from the print dialog). It is read on request:
// opening a report reads that client's Search Console history, nothing is
// written, and nothing is invented (a client without Search Console says so).
// ---------------------------------------------------------------------------

import { aiReport } from "@/lib/ai/client";
import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { FileText, Loader2, Printer } from "lucide-react";
import { db, type Project } from "@/lib/db";
import { clientSearchData } from "@/lib/gsc/clientSearchData";
import { isoDay } from "@/lib/placement/results";
import { gatherReport, type GscReaders } from "@/lib/report/gather";
import { readLocalInput } from "@/lib/report/local";
import { gridScans } from "@/lib/grid/client";
import { gbpCompare } from "@/lib/gbp/client";
import { listShots } from "@/lib/shots/client";
import { usableRange } from "@/lib/gsc/coverage";
import { liveStatus } from "@/lib/gsc/live";
import { measurable } from "@/lib/work/results";
import { readWorkResult } from "@/views/work/DidItWork";
import { pickForResults } from "@/lib/report/workGroups";
import { buildReport, isReportableWork, monthLabel, monthRange, prevMonth, renderReportHtml, type ClientReport, type ReportInput } from "@/lib/report/monthly";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { FillView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";

const PREPARED_KEY = "ranklens.report.preparedBy";

function readersFor(project: Project): GscReaders {
  const sc = clientSearchData(project);
  return { summary: (start, end) => sc.summary(start, end), pages: (start, end) => sc.pages(start, end), queries: (start, end) => sc.queries(start, end) };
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
  // Only the latest request may show: a slow earlier one must not overwrite a later click or a changed month.
  const request = React.useRef(0);

  const setPrepared = (v: string) => {
    setPreparedBy(v);
    try {
      localStorage.setItem(PREPARED_KEY, v);
    } catch {
      /* a convenience only */
    }
  };

  async function openReport(project: Project) {
    const mine = ++request.current;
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
      const today = isoDay(Date.now());
      const client = { id: project.id, name: project.name, ...(project.domain ? { domain: project.domain } : {}) };
      const tables = { workItem, linkPlanItem, prRelease, syndication, issue };
      // Numbers only inside the stored, synced, settled history (lib/gsc/coverage.ts), as in the MCP's report.
      const range = usableRange((await liveStatus(true)).byProject.get(project.id), today);
      // An early "did it work?" read for the month's first finished items, as the MCP's report gives.
      // What the AIs said in the month, from the server's AI tracker; nothing when it has no answers (or isn't on this server): then no section.
      const ai = await aiReport(project.id, month).then((r) => r.part, () => null);
      // Rankings (start of the month against the end) and notable changes in Google's results, from the market store.
      const reportData = await fetch(`/api/market/report-data?client=${encodeURIComponent(project.id)}&month=${encodeURIComponent(month)}`).then((r) => (r.ok ? r.json() : null), () => null);
      const rankings = (reportData?.rankings ?? null) as ReportInput["rankings"];
      const marketChanges = (reportData?.market ?? []) as NonNullable<ReportInput["market"]>;
      let workNotes: ReportInput["workNotes"];
      if (range.ok) {
        const monthEnd = monthRange(month).end;
        const picked = pickForResults(workItem, monthEnd, month, 10, (w) => measurable(w).ok && isReportableWork(w));
        if (picked.length) {
          const [annotations, updateRows] = await Promise.all([db.annotation.where("projectId").equals(project.id).toArray(), db.googleUpdate.toArray()]);
          workNotes = {};
          for (const w of picked) {
            try {
              const r = await readWorkResult(w, { range, today, annotations, workItems: workItem, updateRows });
              workNotes[w.id] = { verdict: r.verdict, note: r.note };
            } catch {
              /* an early read is optional; the report stands without it */
            }
          }
        }
      }
      // Where the shop shows on the map, its Business Profile, what AI assistants say, pictures of Google's results: whichever the server holds.
      const local = await readLocalInput({
        grid: () => gridScans(project.id),
        gbp: () => gbpCompare(project.id),
        shots: async () => ({ shots: await listShots(project.id) }),
      });
      let input;
      try {
        input = await gatherReport({ client, month, today, preparedBy: preparedBy.trim() || undefined, readers: readersFor(project), tables, workNotes, range, ai, local, rankings, market: marketChanges });
      } catch (e) {
        // The store is down: the rest of the report is still real.
        const gscNote = e instanceof Error && e.message === "not-connected" ? "This client isn't connected to Search Console (connect it on Imports), so the report has no traffic numbers." : `Search Console couldn't be read (${e instanceof Error ? e.message : String(e)}), so the report has no traffic numbers.`;
        input = await gatherReport({ client, month, today, preparedBy: preparedBy.trim() || undefined, readers: null, gscNote, tables, workNotes, ai, local, rankings, market: marketChanges });
      }
      const report = buildReport(input);
      if (mine === request.current) setOpen({ project, report, html: renderReportHtml(report) });
    } catch (e) {
      if (mine === request.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === request.current) setBusy(null);
    }
  }

  const sorted = [...(projects ?? [])].filter((p) => !p.trashedAt).sort((a, b) => a.name.localeCompare(b.name));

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
              <select id="rp-month" value={month} onChange={(e) => (request.current++, setBusy(null), setMonth(e.target.value), setOpen(null))} className="h-9 rounded-md border bg-background px-2 text-sm">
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
          <ul className="max-h-[45vh] min-h-[14rem] shrink-0 space-y-1 overflow-auto rounded-lg border bg-card p-2 xl:max-h-none xl:min-h-0" aria-label="Clients">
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
