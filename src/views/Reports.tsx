// ---------------------------------------------------------------------------
// Reports: one monthly report per client, built BY THE SERVER on the 4th of each month as a DRAFT (docs/REPORTS-PLAN.md §3).
// The owner opens a draft, edits the headline or any line, and approves it: that locks it and gives a print / PDF and a private link.
// A draft can be rebuilt at any time; an approved report stays exactly as it was. NOTHING here sends a report to a client: a person
// prints it or copies its link.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, Copy, FileText, Loader2, Lock, Printer } from "lucide-react";
import { db } from "@/lib/db";
import { flushSync } from "@/lib/vault";
import { isoDay } from "@/lib/placement/results";
import { lineProblem } from "@/lib/report/evidence";
import { monthLabel, prevMonth } from "@/lib/report/monthly";
import { PREPARED_KEY, reportApprove, reportBuild, reportHeadline, reportList, reportOne, reportShare, type ReportListRow, type StoredReport } from "@/lib/reports/client";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { FillView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useScreenTab } from "@/store/appState";
import { tabsListClass, tabsTriggerClass } from "@/components/ui/segmented";
import { SinceReports } from "@/views/reports/Since";
import { PortfolioReport } from "@/views/reports/PortfolioReport";

const when = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

function lastMonths(n: number): string[] {
  const out: string[] = [];
  let m = isoDay(Date.now()).slice(0, 7);
  for (let i = 0; i < n; i++) {
    m = prevMonth(m);
    out.push(m);
  }
  return out;
}

const CHIP: Record<ReportListRow["status"], string> = {
  none: "bg-muted text-muted-foreground",
  draft: "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100",
  approved: "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-100",
};
const CHIP_TEXT: Record<ReportListRow["status"], string> = { none: "Not built yet", draft: "Draft: needs your review", approved: "Approved" };

type ReportView = "monthly" | "since" | "year" | "portfolio";
const VIEWS: { v: ReportView; label: string }[] = [
  { v: "monthly", label: "Monthly" },
  { v: "since", label: "Since we started" },
  { v: "year", label: "Year in review" },
  { v: "portfolio", label: "All clients" },
];

/** The Reports screen: the monthly reports, and the baseline-against-now report. */
export function Reports() {
  const [view, setView] = useScreenTab<ReportView>("monthly", VIEWS.map((x) => x.v));
  const tabs = (
    <div className={tabsListClass} role="tablist" aria-label="Kind of report">
      {VIEWS.map((x) => (
        <button key={x.v} type="button" role="tab" aria-selected={view === x.v} data-state={view === x.v ? "active" : "inactive"} onClick={() => setView(x.v)} className={tabsTriggerClass}>
          {x.label}
        </button>
      ))}
    </div>
  );
  if (view === "since" || view === "year") return <SinceReports key={view} kind={view} tabs={tabs} />;
  return view === "portfolio" ? <PortfolioReport tabs={tabs} /> : <MonthlyReports tabs={tabs} />;
}

function MonthlyReports({ tabs }: { tabs: React.ReactNode }) {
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
  const [rows, setRows] = React.useState<ReportListRow[] | null>(null);
  const [auto, setAuto] = React.useState<{ last: { built: number; failed: number } | null; lastError: string | null } | null>(null);
  const [client, setClient] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const request = React.useRef(0);

  const setPrepared = (v: string) => {
    setPreparedBy(v);
    try {
      localStorage.setItem(PREPARED_KEY, v);
    } catch {
      /* a convenience only */
    }
  };
  const refresh = React.useCallback(async () => {
    const mine = ++request.current;
    try {
      const r = await reportList(month);
      if (mine === request.current) {
        setRows(r.reports);
        setAuto(r.auto);
        setError(null);
      }
    } catch (e) {
      if (mine === request.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, [month]);
  React.useEffect(() => {
    setRows(null);
    setClient(null);
    void refresh();
  }, [refresh]);
  const open = rows?.find((r) => r.client === client) ?? null;

  const drafts = rows?.filter((r) => r.status === "draft").length ?? 0;
  const missing = rows?.filter((r) => r.status === "none").length ?? 0;
  return (
    <FillView>
      <PageHeader
        title="Reports"
        subtitle="Reports build themselves as drafts on the 4th of each month. You review one, edit what you like, and approve it. Nothing is ever sent to a client for you."
        actions={
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="rp-month" className="text-xs font-medium text-muted-foreground">
                Month
              </label>
              <select id="rp-month" value={month} onChange={(e) => setMonth(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm">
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
      {tabs}
      {error && <div className="text-sm text-rose-600">{error}</div>}
      {!projects || !rows ? (
        error ? null : <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />
      ) : rows.length === 0 ? (
        <EmptyState icon={FileText} title="No clients yet" description="Add a client project first." />
      ) : (
        <div className="grid shrink-0 gap-4 xl:min-h-0 xl:flex-1 xl:shrink xl:grid-cols-[18rem_1fr]">
          <div className="flex flex-col gap-2 xl:min-h-0">
            <p className="text-xs text-muted-foreground">
              {monthLabel(month)}: {drafts} ready for review{missing ? `, ${missing} not built yet` : ""}.{auto?.last ? ` The last automatic pass built ${auto.last.built}${auto.last.failed ? ` and could not build ${auto.last.failed}` : ""}.` : ""}
            </p>
            <ul className="max-h-[45vh] shrink-0 space-y-1 overflow-auto rounded-lg border bg-card p-2 xl:max-h-none xl:min-h-0" aria-label="Clients">
              {rows.map((r) => (
                <li key={r.client}>
                  <button
                    type="button"
                    onClick={() => setClient(r.client)}
                    className={cn("flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-muted", client === r.client && "bg-muted font-medium")}
                    aria-label={`Open the ${monthLabel(month)} report for ${r.name}`}
                  >
                    <span className="min-w-0 truncate">{r.name}</span>
                    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold", CHIP[r.status])}>{r.status === "approved" ? "Approved" : r.status === "draft" ? "Draft" : "None"}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex min-h-[24rem] min-w-0 flex-col gap-2">
            {open ? <ReportPanel key={`${open.client}|${month}`} row={open} month={month} preparedBy={preparedBy} onChanged={refresh} /> : <EmptyState icon={FileText} title="Pick a client" description={`Open a client to read their ${monthLabel(month)} report.`} />}
          </div>
        </div>
      )}
    </FillView>
  );
}

function ReportPanel({ row, month, preparedBy, onChanged }: { row: ReportListRow; month: string; preparedBy: string; onChanged: () => Promise<void> }) {
  const [rep, setRep] = React.useState<StoredReport | null | undefined>(undefined);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [asking, setAsking] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  // Edits still in the editor (headline or a work line): Approve would lock the page without them, so it waits until they are saved or undone.
  const [unsaved, setUnsaved] = React.useState(false);
  const frame = React.useRef<HTMLIFrameElement>(null);
  React.useEffect(() => {
    let live = true;
    reportOne(row.client, month).then(
      (r) => live && setRep(r.report),
      (e) => live && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      live = false;
    };
  }, [row.client, month]);

  async function act(name: string, fn: () => Promise<{ report: StoredReport }>) {
    setBusy(name);
    setError(null);
    try {
      setRep((await fn()).report);
      setAsking(false);
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  if (rep === undefined) return error ? <p className="text-sm text-rose-600">{error}</p> : <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />;
  if (rep === null)
    return (
      <div className="space-y-3 rounded-lg border bg-card p-4">
        <p className="text-sm">
          No {monthLabel(month)} report for <strong>{row.name}</strong> has been built yet. It is built by itself on the 4th of the month; you can build the draft now.
        </p>
        <Button size="sm" disabled={!!busy} onClick={() => void act("build", () => reportBuild(row.client, month, preparedBy))}>
          {busy === "build" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Build the draft
        </Button>
        {error && <p className="text-xs text-rose-600">{error}</p>}
      </div>
    );
  const approved = rep.status === "approved";
  const link = rep.share ? `${window.location.origin}${rep.share.path}` : null;
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">
            {row.name} · {monthLabel(month)}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-semibold", CHIP[rep.status])}>{CHIP_TEXT[rep.status]}</span>
            {approved ? (
              <span className="inline-flex items-center gap-1">
                <Lock className="h-3 w-3" /> approved {rep.approvedAt ? when(rep.approvedAt) : ""}: it stays exactly as it was
              </span>
            ) : (
              <span>
                built {when(rep.builtAt)}
                {rep.builds > 1 ? ` (${rep.builds} times)` : ""}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {!approved && (
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act("build", () => reportBuild(row.client, month, preparedBy))} title="Read today's numbers again. Your headline edits stay.">
              {busy === "build" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Rebuild draft
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => frame.current?.contentWindow?.print()}>
            <Printer className="mr-1 h-4 w-4" /> Print / save as PDF
          </Button>
          {!approved && (
            <Button size="sm" disabled={!!busy || unsaved} onClick={() => setAsking((a) => !a)} title={unsaved ? "Save or undo your edits first: approving locks the page as it is now" : undefined}>
              <Check className="mr-1 h-4 w-4" /> Approve
            </Button>
          )}
        </div>
      </div>
      {unsaved && !approved && <p className="text-xs text-amber-700 dark:text-amber-300">You have edits that aren't saved. Save or undo them before you approve: approving locks the page as it is now.</p>}
      {asking && !approved && !unsaved && (
        <div className="space-y-1.5 rounded-lg border bg-background p-3 text-sm">
          <p className="font-medium">Approve this report?</p>
          <p className="text-xs text-muted-foreground">It is locked for good: no rebuild, no edit. It gets a private link you can copy. RankLens never sends it to anyone: sending stays your action.</p>
          <div className="flex gap-2">
            <Button size="sm" disabled={!!busy} onClick={() => void act("approve", () => reportApprove(row.client, month))}>
              {busy === "approve" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Yes, approve and lock it
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {error && <p className="text-xs text-rose-600 [overflow-wrap:anywhere]">{error}</p>}
      {approved && (
        <div className="space-y-1.5 rounded-lg border bg-card p-3 text-xs">
          <p className="font-medium text-sm">Private link</p>
          {link ? (
            <>
              <p className="text-muted-foreground">Anyone with this address can read this report, without signing in. Send it yourself, to the person it is for.</p>
              <div className="flex flex-wrap items-center gap-2">
                <input readOnly value={link} aria-label="Private link" className="h-8 w-full min-w-0 rounded-md border bg-background px-2 font-mono text-[11px] sm:w-auto sm:flex-1" onFocus={(e) => e.currentTarget.select()} />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard?.writeText(link).then(() => setCopied(true));
                    setTimeout(() => setCopied(false), 2000);
                  }}
                >
                  <Copy className="mr-1 h-3.5 w-3.5" /> {copied ? "Copied" : "Copy"}
                </Button>
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void act("share-new", () => reportShare(row.client, month, "new"))} title="The old link stops working">
                  New link
                </Button>
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void act("share-off", () => reportShare(row.client, month, "revoke"))}>
                  Turn the link off
                </Button>
              </div>
            </>
          ) : (
            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act("share-new", () => reportShare(row.client, month, "new"))}>
              Make a private link
            </Button>
          )}
        </div>
      )}
      {!approved && rep.report && <Editor rep={rep} locked={!!busy} onUnsaved={setUnsaved} onSaved={(r) => (setRep(r), void onChanged())} onRebuild={() => void act("build", () => reportBuild(row.client, month, preparedBy))} />}
      <iframe ref={frame} title={`${row.name} — ${monthLabel(month)}`} srcDoc={rep.html} sandbox="allow-same-origin allow-modals" className="min-h-[30rem] w-full flex-1 rounded-lg border bg-white" />
    </>
  );
}

/** The headline and the work lines of a draft: edit either; every text passes the hard rules before it is saved. */
function Editor({ rep, locked, onUnsaved, onSaved, onRebuild }: { rep: StoredReport; locked: boolean; onUnsaved: (v: boolean) => void; onSaved: (r: StoredReport) => void; onRebuild: () => void }) {
  const report = rep.report!;
  const [lines, setLines] = React.useState<string[]>(report.headline);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const [workEdits, setWorkEdits] = React.useState<Record<string, string>>({});
  React.useEffect(() => setLines(report.headline), [report.headline]);
  const problems = lines.map((l) => (l.trim() ? lineProblem(l) : null));
  const dirty = JSON.stringify(lines) !== JSON.stringify(report.headline);
  const workDirty = workLinesDirty(report, workEdits);
  React.useEffect(() => onUnsaved(dirty || workDirty), [dirty, workDirty, onUnsaved]);
  async function save(next: string[]) {
    setBusy(true);
    setErr(null);
    try {
      onSaved((await reportHeadline(rep.client, rep.month, next)).report);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const workLines = report.workGroups.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label })));
  async function saveWork(id: string) {
    const text = (workEdits[id] ?? "").trim();
    // An emptied line goes back to the standard wording.
    const bad = text ? lineProblem(text) : null;
    if (bad) return setErr(bad);
    await db.workItem.update(id, { clientLine: text, updatedAt: Date.now() });
    setWorkEdits((w) => {
      const { [id]: _gone, ...rest } = w;
      return rest;
    });
    // The server builds from its own copy: send this change there first, or the rebuild reads the old line.
    if (!(await flushSync())) return setErr("Saved on this device, but it hasn't reached the server yet. Rebuild the draft once it has (a few seconds).");
    onRebuild();
  }
  return (
    <details className="rounded-lg border bg-card p-3 text-sm" open={false}>
      <summary className="cursor-pointer text-sm font-medium">Edit the headline and the lines the client reads</summary>
      <div className="mt-3 space-y-3">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Headline (up to 5 lines)</p>
          {lines.map((l, i) => (
            <div key={i} className="space-y-0.5">
              <div className="flex gap-1.5">
                <input value={l} onChange={(e) => setLines((ls) => ls.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Headline line ${i + 1}`} className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm" />
                <Button size="sm" variant="ghost" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} aria-label={`Remove headline line ${i + 1}`}>
                  Remove
                </Button>
              </div>
              {problems[i] && <p className="text-[11px] text-rose-600">{problems[i]}</p>}
            </div>
          ))}
          <div className="flex flex-wrap gap-1.5">
            {lines.length < 5 && (
              <Button size="sm" variant="outline" onClick={() => setLines((ls) => [...ls, ""])}>
                Add a line
              </Button>
            )}
            <Button size="sm" disabled={busy || locked || !dirty || problems.some(Boolean) || lines.every((l) => !l.trim())} onClick={() => void save(lines.map((l) => l.trim()).filter(Boolean))}>
              Save headline
            </Button>
            {(dirty || workDirty) && (
              <Button size="sm" variant="ghost" onClick={() => (setLines(report.headline), setWorkEdits({}))}>
                Undo my edits
              </Button>
            )}
            {rep.headlineEdited && (
              <Button size="sm" variant="ghost" disabled={busy || locked} onClick={() => void save([])}>
                Back to the built headline
              </Button>
            )}
          </div>
        </div>
        {workLines.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Work lines. A change here is saved on the work item itself, then the draft is rebuilt.</p>
            {workLines.map((w) => {
              const text = workEdits[w.id] ?? w.line;
              const bad = workEdits[w.id] !== undefined && text.trim() ? lineProblem(text) : null;
              return (
                <div key={w.id} className="space-y-0.5">
                  <div className="flex gap-1.5">
                    <input value={text} onChange={(e) => setWorkEdits((x) => ({ ...x, [w.id]: e.target.value }))} aria-label={`Line for ${w.group}, ${w.doneOn}`} className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm" />
                    {workEdits[w.id] !== undefined && workEdits[w.id] !== w.line && (
                      <Button size="sm" disabled={!!bad || locked} onClick={() => void saveWork(w.id)}>
                        Save
                      </Button>
                    )}
                  </div>
                  {bad && <p className="text-[11px] text-rose-600">{bad}</p>}
                </div>
              );
            })}
          </div>
        )}
        {err && <p className="text-xs text-rose-600 [overflow-wrap:anywhere]">{err}</p>}
        <p className="text-[11px] text-muted-foreground">The agency's name and the word "disavow" are refused in any line.</p>
      </div>
    </details>
  );
}

/** True when a work line in the editor differs from what the report shows. */
function workLinesDirty(report: NonNullable<StoredReport["report"]>, edits: Record<string, string>): boolean {
  const shown = new Map(report.workGroups.flatMap((g) => g.items.map((i) => [i.id, i.line] as const)));
  return Object.entries(edits).some(([id, text]) => shown.has(id) && shown.get(id) !== text);
}
