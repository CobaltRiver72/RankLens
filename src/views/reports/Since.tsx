// Reports → Since we started: each client's locked starting point against today, on one page (docs/DATA-PLAN.md §6). The owner builds the draft, reads it,
// prints it or saves it as a PDF, and approves it: that locks it and gives a private link. NOTHING here sends a report to a client.

import * as React from "react";
import { Check, Copy, FileText, Loader2, Lock, Printer } from "lucide-react";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { FillView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PREPARED_KEY, baselineOf, baselineWrite, pageApprove, pageBuild, pageOne, pageShare, sinceOverview, type BaselineMeta, type PageKind, type SinceOverviewRow, type SinceRow, type StoredBaseline, type StoredPage } from "@/lib/reports/client";

const when = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
const longDay = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

type State = "no-date" | "no-baseline" | "ready" | "draft" | "approved";
const stateOf = (r: SinceOverviewRow, kind: PageKind): State => {
  const page = kind === "year" ? r.year : r.since;
  return page?.status === "approved" ? "approved" : page?.status === "draft" ? "draft" : r.baselineOn ? "ready" : r.startedOn ? "no-baseline" : "no-date";
};
const CHIP: Record<State, string> = {
  "no-date": "bg-muted text-muted-foreground",
  "no-baseline": "bg-muted text-muted-foreground",
  ready: "bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-100",
  draft: "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-100",
  approved: "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-100",
};

/** One screen for the two per-client pages built from frozen numbers: "Since we started" and "Year in review". */
export function SinceReports({ tabs, kind = "since" }: { tabs: React.ReactNode; kind?: PageKind }) {
  const [rows, setRows] = React.useState<SinceOverviewRow[] | null>(null);
  const [client, setClient] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [preparedBy, setPreparedBy] = React.useState(() => {
    try {
      return localStorage.getItem(PREPARED_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const refresh = React.useCallback(async () => {
    try {
      setRows((await sinceOverview()).clients);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);
  React.useEffect(() => void refresh(), [refresh]);
  const open = rows?.find((r) => r.client === client) ?? null;
  return (
    <FillView>
      <PageHeader
        title="Reports"
        subtitle={kind === "year" ? "A client's twelve monthly summaries as trends, the biggest wins and room for next year's plan. It says how many months it covers until a full year is stored. You approve it and send it yourself." : "Where a client started and where they are now, on one page. The starting point is locked from the start date in Client → Business. You read the draft, approve it, and send it yourself: nothing is sent for you."}
        actions={
          <div className="flex flex-col gap-1">
            <label htmlFor="sr-by" className="text-xs font-medium text-muted-foreground">
              Prepared by (optional)
            </label>
            <input
              id="sr-by"
              value={preparedBy}
              onChange={(e) => {
                setPreparedBy(e.target.value);
                try {
                  localStorage.setItem(PREPARED_KEY, e.target.value);
                } catch {
                  /* a convenience only */
                }
              }}
              placeholder="Your agency's name"
              className="h-9 w-48 rounded-md border bg-background px-2 text-sm"
            />
          </div>
        }
      />
      {tabs}
      {error && <div className="text-sm text-rose-600">{error}</div>}
      {!rows ? (
        error ? null : <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />
      ) : rows.length === 0 ? (
        <EmptyState icon={FileText} title="No clients yet" description="Add a client project first." />
      ) : (
        <div className="grid shrink-0 gap-4 xl:min-h-0 xl:flex-1 xl:shrink xl:grid-cols-[18rem_1fr]">
          <ul className="max-h-[45vh] shrink-0 space-y-1 overflow-auto rounded-lg border bg-card p-2 xl:max-h-none xl:min-h-0" aria-label="Clients">
            {rows.map((r) => {
              const st = stateOf(r, kind);
              return (
                <li key={r.client}>
                  <button type="button" onClick={() => setClient(r.client)} className={cn("flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-sm hover:bg-muted", client === r.client && "bg-muted font-medium")} aria-label={`Open the ${kind === "year" ? "Year in review" : "Since we started report"} for ${r.name}`}>
                    <span className="min-w-0">
                      <span className="block truncate">{r.name}</span>
                      {r.startedOn && <span className="block text-[11px] font-normal text-muted-foreground">since {longDay(r.startedOn)}{kind === "year" ? ` · ${r.summaries} month${r.summaries === 1 ? "" : "s"} stored` : ""}</span>}
                    </span>
                    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold", CHIP[st])}>{st === "approved" ? "Approved" : st === "draft" ? "Draft" : st === "ready" ? "Locked" : "None"}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex min-h-[24rem] min-w-0 flex-col gap-2">
            {open ? <SincePanel key={`${kind}|${open.client}`} kind={kind} row={open} preparedBy={preparedBy} onChanged={refresh} /> : <EmptyState icon={FileText} title="Pick a client" description="Open a client to see their starting point and the report." />}
          </div>
        </div>
      )}
    </FillView>
  );
}

function SincePanel({ kind, row, preparedBy, onChanged }: { kind: PageKind; row: SinceOverviewRow; preparedBy: string; onChanged: () => Promise<void> }) {
  const [base, setBase] = React.useState<{ startedOn: string | null; baseline: StoredBaseline | null; history: BaselineMeta[] } | undefined>(undefined);
  const [rep, setRep] = React.useState<StoredPage | null | undefined>(undefined);
  // Every page of this kind the client has, newest first: an earlier approved page can still have a live link.
  const [pages, setPages] = React.useState<SinceRow[]>([]);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [asking, setAsking] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const frame = React.useRef<HTMLIFrameElement>(null);
  const load = React.useCallback(async () => {
    try {
      const [b, r] = await Promise.all([baselineOf(row.client), pageOne(kind, row.client)]);
      setBase(b);
      setRep(r.report);
      setPages(r.history ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [row.client, kind]);
  React.useEffect(() => void load(), [load]);

  async function act(name: string, fn: () => Promise<unknown>) {
    setBusy(name);
    setError(null);
    try {
      await fn();
      setAsking(false);
      await load();
      await onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  }
  if (base === undefined || rep === undefined) return error ? <p className="text-sm text-rose-600">{error}</p> : <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label="Loading" />;

  if (!base.startedOn)
    return (
      <div className="space-y-2 rounded-lg border bg-card p-4 text-sm">
        <p>
          <strong>{row.name}</strong> has no start date yet. Set the day the SEO work began in <strong>Client → Business</strong>; RankLens then locks the starting point from that day.
        </p>
      </div>
    );
  const b = base.baseline;
  if (!b)
    return (
      <div className="space-y-3 rounded-lg border bg-card p-4 text-sm">
        <p>
          The start date is <strong>{longDay(base.startedOn)}</strong>. The starting point is written within a few minutes of saving the date; you can write it now.
        </p>
        <Button size="sm" disabled={!!busy} onClick={() => void act("baseline", () => baselineWrite(row.client))}>
          {busy === "baseline" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Write the starting point now
        </Button>
        {error && <p className="text-xs text-rose-600">{error}</p>}
      </div>
    );
  const dateChanged = b.startedOn !== base.startedOn;
  const s = b.snapshot;
  const parts: { label: string; text: string }[] = [
    { label: "Search Console", text: s.search ? `${s.search.clicks.toLocaleString()} clicks, ${s.search.impressions.toLocaleString()} impressions (${s.search.period.start} to ${s.search.period.end})` : "not available" },
    { label: "Rank checks", text: s.rankings ? `${s.rankings.tracked} keywords, ${s.rankings.googlePage1} on page 1 (from ${s.rankings.day})` : "not available" },
    { label: "Map scans", text: s.mapGrid ? `${s.mapGrid.scans.length} keyword${s.mapGrid.scans.length === 1 ? "" : "s"} (first scan ${s.mapGrid.day})` : "not available" },
    { label: "AI answers", text: s.ai ? `named in ${s.ai.named.hits} of ${s.ai.named.of} (round of ${s.ai.day})` : "not available" },
    { label: "Reviews", text: s.gbp ? `${s.gbp.reviews ?? "?"} reviews, rating ${s.gbp.rating ?? "?"} (${s.gbp.day})` : "not available" },
    { label: "Links", text: s.links ? `${s.links.referringDomains != null ? `${s.links.referringDomains} linking websites, ` : ""}${s.links.planLive} placed link${s.links.planLive === 1 ? "" : "s"} live` : "not available" },
  ];
  const approved = rep?.status === "approved";
  const link = rep?.share ? `${window.location.origin}${rep.share.path}` : null;
  return (
    <>
      <details className="rounded-lg border bg-card p-3 text-sm" open={!rep}>
        <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-medium">
          <Lock className="h-3.5 w-3.5" /> Starting point for {longDay(b.startedOn)}
          <span className="text-xs font-normal text-muted-foreground">locked {when(b.takenAt)}{base.history.some((h) => h.status === "replaced") ? ` · ${base.history.filter((h) => h.status === "replaced").length} earlier kept` : ""}</span>
        </summary>
        <div className="mt-2 space-y-2">
          <ul className="space-y-0.5 text-xs">
            {parts.map((p) => (
              <li key={p.label}>
                <span className="font-medium">{p.label}:</span> <span className={p.text === "not available" ? "text-muted-foreground" : ""}>{p.text}</span>
              </li>
            ))}
          </ul>
          {s.gaps.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
              {s.gaps.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          )}
          {dateChanged && <p className="text-xs text-amber-700 dark:text-amber-300">The start date is now {longDay(base.startedOn)}: a new starting point is written within a few minutes. This one is kept.</p>}
        </div>
      </details>
      {dateChanged && (
        <Button size="sm" variant="outline" className="w-fit" disabled={!!busy} onClick={() => void act("baseline", () => baselineWrite(row.client))}>
          {busy === "baseline" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Write the new starting point now
        </Button>
      )}
      {error && <p className="text-xs text-rose-600 [overflow-wrap:anywhere]">{error}</p>}
      {!rep ? (
        <div className="space-y-2 rounded-lg border bg-card p-4 text-sm">
          <p>{kind === "year" ? "No year in review has been built for " : "No \"Since we started\" report has been built for "}<strong>{row.name}</strong> yet. {kind === "year" ? `Build a draft from the ${row.summaries} monthly summar${row.summaries === 1 ? "y" : "ies"} stored.` : "Build a draft to see the starting point beside today's numbers."}</p>
          <Button size="sm" disabled={!!busy} onClick={() => void act("build", () => pageBuild(kind, row.client, preparedBy))}>
            {busy === "build" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Build the draft
          </Button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 text-xs text-muted-foreground">
              <span className={cn("mr-2 rounded-full px-2 py-0.5 text-[10px] font-semibold", CHIP[rep.status])}>{approved ? "Approved" : "Draft: needs your review"}</span>
              {approved ? (
                <span className="inline-flex items-center gap-1">
                  <Lock className="h-3 w-3" /> approved {rep.approvedAt ? when(rep.approvedAt) : ""}, numbers {kind === "year" ? `through ${rep.asOf}` : `as of ${longDay(rep.asOf)}`}: it stays exactly as it was
                </span>
              ) : (
                <span>
                  built {when(rep.builtAt)}, numbers {kind === "year" ? `through ${rep.asOf}` : `as of ${longDay(rep.asOf)}`}
                  {rep.builds > 1 ? ` (${rep.builds} times)` : ""}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act("build", () => pageBuild(kind, row.client, preparedBy))} title={approved ? "Starts a new draft with today's numbers. The approved report stays as it is." : "Read today's numbers again."}>
                {busy === "build" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                {approved ? "New draft with today's numbers" : "Rebuild draft"}
              </Button>
              <Button size="sm" variant="outline" onClick={() => frame.current?.contentWindow?.print()}>
                <Printer className="mr-1 h-4 w-4" /> Print / save as PDF
              </Button>
              {!approved && (
                <Button size="sm" disabled={!!busy} onClick={() => setAsking((a) => !a)}>
                  <Check className="mr-1 h-4 w-4" /> Approve
                </Button>
              )}
            </div>
          </div>
          {asking && !approved && (
            <div className="space-y-1.5 rounded-lg border bg-background p-3 text-sm">
              <p className="font-medium">Approve this report?</p>
              <p className="text-xs text-muted-foreground">It is locked for good: no rebuild, no edit. It gets a private link you can copy. RankLens never sends it to anyone: sending stays your action.</p>
              <div className="flex gap-2">
                <Button size="sm" disabled={!!busy} onClick={() => void act("approve", () => pageApprove(kind, row.client, rep.id))}>
                  {busy === "approve" && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Yes, approve and lock it
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
          {approved && (
            <div className="space-y-1.5 rounded-lg border bg-card p-3 text-xs">
              <p className="text-sm font-medium">Private link</p>
              {link ? (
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
                  <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void act("share-new", () => pageShare(kind, row.client, rep.id, "new"))} title="The old link stops working">
                    New link
                  </Button>
                  <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void act("share-off", () => pageShare(kind, row.client, rep.id, "revoke"))}>
                    Turn the link off
                  </Button>
                </div>
              ) : (
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void act("share-new", () => pageShare(kind, row.client, rep.id, "new"))}>
                  Make a private link
                </Button>
              )}
            </div>
          )}
          {pages.some((p) => p.id !== rep.id && p.hasShare) && (
            <div className="space-y-1.5 rounded-lg border bg-card p-3 text-xs">
              <p className="text-sm font-medium">Earlier reports with a private link</p>
              <p className="text-muted-foreground">These older approved reports can still be opened by anyone with their link.</p>
              <ul className="space-y-1">
                {pages
                  .filter((p) => p.id !== rep.id && p.hasShare)
                  .map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Numbers {kind === "year" ? `through ${p.asOf}` : `as of ${longDay(p.asOf)}`}, approved {p.approvedAt ? when(p.approvedAt) : ""}
                      </span>
                      <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void act(`share-off-${p.id}`, () => pageShare(kind, row.client, p.id, "revoke"))}>
                        {busy === `share-off-${p.id}` && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Turn the link off
                      </Button>
                    </li>
                  ))}
              </ul>
            </div>
          )}
          <iframe ref={frame} title={`${row.name}: ${kind === "year" ? "year in review" : "since we started"}`} srcDoc={rep.html} sandbox="allow-same-origin allow-modals" className="min-h-[30rem] w-full flex-1 rounded-lg border bg-white" />
        </>
      )}
    </>
  );
}
