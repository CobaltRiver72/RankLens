// ---------------------------------------------------------------------------
// Cannibalisation — keywords where two or more of this client's pages compete,
// so Google splits the impressions (and swaps the page it shows) instead of
// ranking one page well. By keyword, or by the pair of pages that keep meeting.
//
// The rules are lib/rank/cannibalisation.ts, shared with the MCP's
// cannibalisation_report. Reads the active range's keyword × page rows, which
// only the lifetime store has (a standard Search Console export has no
// keyword ↔ page link); nothing is stored except an Issue, when asked.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, ExternalLink, GitCompareArrows, Link2, ShieldAlert } from "lucide-react";
import { db, uid } from "@/lib/db";
import { rulesFor } from "@/lib/rules";
import { makeBrandMatcher } from "@/lib/engine/enrich";
import { makeExcluder } from "@/lib/exclude";
import { isRangeId, keywordHistory, rangeLabel, resolveRange, useLiveGsc, useRows } from "@/lib/gsc/live";
import { cannibalIssueKey, findCannibalisation, type CannibalKeyword, type CannibalSeverity, type PagePair } from "@/lib/rank/cannibalisation";
import { pageKey, summarizeTracked } from "@/lib/rank/trackedPositions";
import { buildIssue, issueId } from "@/lib/issues/model";
import { useAppState } from "@/store/appState";
import { useDetail } from "@/store/detail";
import { useOpenLinksToPage } from "@/views/backlinks/openLinksToPage";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { FillView } from "@/components/ViewContainer";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { cn, fmtInt } from "@/lib/utils";
import { Tip } from "@/components/charts/BarTip";

const FILTER_KEY = "cannibalisation";
const pathOf = (url: string) => url.replace(/^https?:\/\/[^/]+/i, "") || "/";
const pct = (n: number) => `${Math.round(n * 100)}%`;

const SEVERITY_TONE: Record<CannibalSeverity, string> = {
  high: "bg-rose-100 text-rose-900 dark:bg-rose-950/60 dark:text-rose-200",
  medium: "bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-200",
  low: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
};
const SEVERITY_LABEL: Record<CannibalSeverity, string> = { high: "High", medium: "Medium", low: "Low" };

function SeverityBadge({ s }: { s: CannibalSeverity }) {
  return <span className={cn("rounded px-1.5 py-px text-[11px] font-semibold", SEVERITY_TONE[s])}>{SEVERITY_LABEL[s]}</span>;
}

interface Saved {
  view?: "keywords" | "pairs";
  severity?: CannibalSeverity | "all";
  includeBranded?: boolean;
  includeProfile?: boolean;
}

export function Cannibalisation() {
  const { projectId, activeSnapshotId, filters, setFilter, setView } = useAppState();
  const saved = (filters[FILTER_KEY] as Saved | undefined) ?? {};
  const save = (patch: Saved) => setFilter(FILTER_KEY, { ...saved, ...patch });
  const view = saved.view ?? "keywords";
  const severity = saved.severity ?? "all";
  const [pair, setPair] = React.useState<PagePair | null>(null);
  const [selected, setSelected] = React.useState<CannibalKeyword | null>(null);

  const live = useLiveGsc(projectId);
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const rows = useRows("queryPages", activeSnapshotId);
  // The page each keyword is meant to win: a tracked keyword's target, else a Game Plan item's.
  const targets = useLiveQuery(async () => {
    if (!projectId) return new Map<string, string>();
    const m = new Map<string, string>();
    for (const g of await db.gamePlanItem.where("projectId").equals(projectId).toArray())
      if (g.kind === "keyword" && g.targetPage && !g.archivedAt) m.set(g.value.trim().toLowerCase(), g.targetPage);
    for (const t of await db.trackedKeyword.where("projectId").equals(projectId).toArray())
      if (t.pageUrl && t.status === "active") m.set(t.query.trim().toLowerCase(), t.pageUrl);
    return m;
  }, [projectId]);

  const report = React.useMemo(() => {
    if (!rows || !targets || project === undefined) return null;
    const rules = rulesFor(project);
    const isBranded = makeBrandMatcher(rules.brandTerms);
    const ex = makeExcluder(project);
    return findCannibalisation(rows, {
      isBranded,
      includeBranded: !!saved.includeBranded,
      includeBusinessProfile: !!saved.includeProfile,
      isExcludedPage: ex.active ? ex.isExcluded : undefined,
      targetFor: (q) => targets.get(q.trim().toLowerCase()),
    });
  }, [rows, targets, project, saved.includeBranded, saved.includeProfile]);

  const shown = React.useMemo(() => {
    if (!report) return [];
    let list = severity === "all" ? report.keywords : report.keywords.filter((k) => k.severity === severity);
    if (pair) {
      const a = pageKey(pair.a);
      const b = pageKey(pair.b);
      list = list.filter((k) => k.pages.some((p) => pageKey(p.page) === a) && k.pages.some((p) => pageKey(p.page) === b));
    }
    return list;
  }, [report, severity, pair]);

  if (!projectId) {
    return (
      <FillView>
        <EmptyState icon={GitCompareArrows} title="No project selected" description="Pick a client from the sidebar." />
      </FillView>
    );
  }

  const header = (
    <PageHeader
      title="Cannibalisation"
      subtitle={`Keywords where two or more of this client's pages compete for the same search${
        activeSnapshotId && isRangeId(activeSnapshotId) ? `, over ${rangeLabel(activeSnapshotId).toLowerCase()}` : ""
      }. Google splits the impressions between them instead of ranking one page well.`}
    />
  );

  if (live.mode === "legacy" || (rows && rows.length === 0 && !isRangeId(activeSnapshotId))) {
    return (
      <FillView>
        {header}
        <EmptyState
          icon={GitCompareArrows}
          title="Needs Search Console's keyword × page data"
          description="A standard Search Console export has no link between keywords and pages. This report reads the lifetime store, which has it for the clients synced into it."
          action={<Button variant="outline" onClick={() => setView("client")}>Open the client settings</Button>}
        />
      </FillView>
    );
  }

  if (!report) {
    return (
      <FillView>
        {header}
        <p className="text-sm text-muted-foreground">Reading keyword × page rows…</p>
      </FillView>
    );
  }

  const t = report.totals;
  return (
    <FillView>
      {header}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Keywords checked" value={fmtInt(t.keywordsChecked)} hint={`At least 20 impressions in the range${t.brandedSkipped && !saved.includeBranded ? `; ${t.brandedSkipped} branded left out` : ""}`} />
        <Stat label="Cannibalised" value={fmtInt(t.cannibalised)} hint="Two or more pages each with 10%+ of the impressions, in the top 30" />
        <Stat label="High / medium / low" value={`${t.bySeverity.high} / ${t.bySeverity.medium} / ${t.bySeverity.low}`} />
        <Stat label="Impressions split off" value={fmtInt(t.splitImpressions)} hint="Impressions that went to a competing page other than the leading one" />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          size="default"
          label="Group"
          value={view}
          onChange={(v) => save({ view: v })}
          options={[
            { value: "keywords", label: "By keyword" },
            { value: "pairs", label: `Page pairs (${report.pairs.length})` },
          ]}
        />
        {view === "keywords" && (
          <Segmented
            size="sm"
            label="Severity"
            value={severity}
            onChange={(v) => save({ severity: v })}
            options={[
              { value: "all", label: "All" },
              { value: "high", label: `High (${t.bySeverity.high})` },
              { value: "medium", label: `Medium (${t.bySeverity.medium})` },
              { value: "low", label: `Low (${t.bySeverity.low})` },
            ]}
          />
        )}
        <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-sm text-muted-foreground" title="A brand search reaching several pages is normal, so branded keywords are left out by default.">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={!!saved.includeBranded} onChange={(e) => save({ includeBranded: e.target.checked })} />
          Include branded
        </label>
        <label
          className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-sm text-muted-foreground"
          title="The Business Profile's website link (tagged ?utm_source=GBP etc.) is the map-pack listing, not an organic page: showing in both is not cannibalisation, so it is left out by default."
        >
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={!!saved.includeProfile} onChange={(e) => save({ includeProfile: e.target.checked })} />
          Count the Business Profile link
        </label>
      </div>

      {pair && view === "keywords" && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-sm">
          <span className="min-w-0 [overflow-wrap:anywhere]">
            Keywords where <b>{pathOf(pair.a)}</b> and <b>{pathOf(pair.b)}</b> compete
          </span>
          <Button size="sm" variant="ghost" onClick={() => setPair(null)}>
            Show all
          </Button>
        </div>
      )}

      <div className="min-h-[18rem] flex-1">
        {t.cannibalised === 0 ? (
          <EmptyState icon={Check} title="No cannibalisation found" description="No keyword in this range has two of this client's pages each taking a real share of its impressions." />
        ) : view === "keywords" ? (
          <DataTable<CannibalKeyword>
            data={shown}
            columns={KEYWORD_COLUMNS}
            getRowId={(k) => k.query}
            searchText={(k) => `${k.query} ${k.pages.map((p) => p.page).join(" ")}`}
            searchPlaceholder="Search keywords or pages…"
            exportName="ranklens-cannibalisation"
            totalCount={report.keywords.length}
            rowHeight={62}
            onRowClick={setSelected}
          />
        ) : (
          <DataTable<PagePair>
            data={report.pairs}
            columns={PAIR_COLUMNS}
            getRowId={(p) => `${p.a} ${p.b}`}
            searchText={(p) => `${p.a} ${p.b} ${p.topKeywords.join(" ")}`}
            searchPlaceholder="Search pages or keywords…"
            exportName="ranklens-cannibalisation-pairs"
            rowHeight={48}
            onRowClick={(p) => {
              setPair(p);
              save({ view: "keywords", severity: "all" });
            }}
          />
        )}
      </div>

      <KeywordSheet
        projectId={projectId}
        row={selected}
        client={live.client}
        range={activeSnapshotId && isRangeId(activeSnapshotId) ? resolveRange(activeSnapshotId) : null}
        onClose={() => setSelected(null)}
      />
    </FillView>
  );
}

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="rounded-lg border bg-card p-3" title={hint}>
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}

/** One keyword: the split, the target, how often Google swapped pages, and the actions. */
function KeywordSheet({
  projectId,
  row,
  client,
  range,
  onClose,
}: {
  projectId: string;
  row: CannibalKeyword | null;
  client: ReturnType<typeof useLiveGsc>["client"];
  range: { start: string; end: string } | null;
  onClose: () => void;
}) {
  const { open } = useDetail();
  const openLinksToPage = useOpenLinksToPage();
  const [swaps, setSwaps] = React.useState<{ n: number; days: number } | null | undefined>(undefined);
  const issueKey = row ? issueId(projectId, cannibalIssueKey(row.query), uid) : null;
  const existing = useLiveQuery(() => (issueKey ? db.issue.get(issueKey) : undefined), [issueKey]);
  const [recording, setRecording] = React.useState(false);

  // How often the top page changed day to day: the clearest sign two pages trade places.
  React.useEffect(() => {
    setSwaps(undefined);
    if (!row || !client || !range) return setSwaps(null);
    let live = true;
    keywordHistory(client, row.query, range.start, range.end)
      .then((h) => {
        if (!live) return;
        const s = summarizeTracked(h.series, h.days, row.target);
        setSwaps({ n: s.urlSwaps.length, days: s.daysWithPages });
      })
      .catch(() => live && setSwaps(null));
    return () => {
      live = false;
    };
  }, [row, client, range?.start, range?.end]); // eslint-disable-line react-hooks/exhaustive-deps

  async function record() {
    if (!row || !issueKey) return;
    setRecording(true);
    try {
      if (await db.issue.get(issueKey)) return;
      const lead = row.pages[0];
      const issue = buildIssue(
        {
          projectId,
          title: `Cannibalisation: "${row.query}" split across ${row.pages.length} pages`,
          category: "duplication",
          severity: row.severity === "high" ? "high" : row.severity === "medium" ? "medium" : "low",
          url: lead.page,
          subject: row.query,
          sourceTool: "gsc",
          dedupeKey: cannibalIssueKey(row.query),
          evidence: `${row.reason} ${row.pages.map((p) => `${pathOf(p.page)} ${pct(p.share)} at #${p.position.toFixed(1)}`).join("; ")}${range ? ` (${range.start} → ${range.end})` : ""}.`,
          createdBy: "operator",
        },
        { now: Date.now(), today: new Date().toISOString().slice(0, 10), random: uid },
      );
      await db.issue.put(issue);
    } finally {
      setRecording(false);
    }
  }

  return (
    <Sheet open={!!row} onOpenChange={(o) => !o && onClose()}>
      <SheetContent width="max-w-xl">
        {row && (
          <div className="flex h-full min-h-0 flex-col">
            <div className="border-b p-5 pr-12">
              <div className="flex items-center gap-2">
                <SeverityBadge s={row.severity} />
                <span className="text-xs text-muted-foreground">
                  {fmtInt(row.impressions)} impressions · {fmtInt(row.clicks)} clicks
                </span>
              </div>
              <h2 className="mt-1 text-lg font-semibold [overflow-wrap:anywhere]">{row.query}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{row.reason}</p>
            </div>
            <div className="min-h-0 flex-1 space-y-4 overflow-auto p-5 scrollbar-thin">
              <div>
                <h3 className="text-sm font-semibold">Competing pages</h3>
                <ul className="mt-2 space-y-2">
                  {row.pages.map((p) => (
                    <li key={p.key} className="rounded-lg border p-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <a href={p.page} target="_blank" rel="noreferrer" className="min-w-0 text-sm font-medium [overflow-wrap:anywhere] hover:underline">
                          {pathOf(p.page)} <ExternalLink className="inline h-3 w-3" />
                        </a>
                        {p.isTarget && <span className="shrink-0 rounded bg-emerald-100 px-1.5 text-[11px] font-semibold text-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-200">Target</span>}
                      </div>
                      <Tip
                        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted"
                        label={`${pathOf(p.page)}: ${pct(p.share)} of the impressions`}
                        tip={{
                          title: pathOf(p.page),
                          rows: [
                            { label: "Share of impressions", value: pct(p.share), swatchClass: "bg-primary", strong: true },
                            { label: "Avg. position", value: `#${p.position.toFixed(1)}` },
                            { label: "Clicks", value: fmtInt(p.clicks) },
                          ],
                          footer: p.isTarget ? "The target page." : undefined,
                        }}
                      >
                        <div className="h-full bg-primary" style={{ width: pct(p.share) }} />
                      </Tip>
                      <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="tabular-nums">
                          {pct(p.share)} of impressions · #{p.position.toFixed(1)} · {fmtInt(p.clicks)} clicks
                        </span>
                        <button type="button" className="inline-flex items-center gap-1 text-primary hover:underline" onClick={() => openLinksToPage(p.page)}>
                          <Link2 className="h-3 w-3" /> Backlinks
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
                {row.mapPackShare ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    The Business Profile link also showed for this keyword ({pct(row.mapPackShare)} of impressions): the map pack, not counted as competing.
                  </p>
                ) : null}
                {row.minorPages > 0 && <p className="mt-1 text-xs text-muted-foreground">{row.minorPages} more page{row.minorPages === 1 ? "" : "s"} had a few impressions.</p>}
              </div>

              <div className="rounded-lg border p-3 text-sm">
                {row.target ? (
                  <p>
                    Target page: <b className="[overflow-wrap:anywhere]">{pathOf(row.target)}</b> —{" "}
                    {row.targetLeads ? <span className="text-emerald-700 dark:text-emerald-400">it leads.</span> : <span className="text-rose-700 dark:text-rose-400">it is not the page winning.</span>}
                  </p>
                ) : (
                  <p className="text-muted-foreground">No target page set for this keyword. Set one in the SERP Tracker or the Game Plan and this report says whether it is the page winning.</p>
                )}
                <p className="mt-1 text-muted-foreground">
                  {swaps === undefined
                    ? "Reading the daily top page…"
                    : swaps === null
                      ? "Day-by-day history needs the lifetime store."
                      : swaps.n === 0
                        ? `The same page led on every one of ${swaps.days} days.`
                        : `The top page changed ${swaps.n} time${swaps.n === 1 ? "" : "s"} over ${swaps.days} days.`}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t p-4">
              {existing ? (
                <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                  <ShieldAlert className="h-4 w-4" /> Recorded in Issues ({existing.status})
                </span>
              ) : (
                <Button onClick={() => void record()} disabled={recording}>
                  <ShieldAlert className="h-4 w-4" /> Record as an issue
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => {
                  open({ kind: "keyword", value: row.query });
                  onClose();
                }}
              >
                Keyword detail
              </Button>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

const meta = (m: ColumnMetaRL) => m;

const KEYWORD_COLUMNS: ColumnDef<CannibalKeyword, unknown>[] = [
  { id: "query", header: "Keyword", accessorFn: (k) => k.query, size: 240, cell: ({ row }) => <span className="font-medium [overflow-wrap:anywhere]">{row.original.query}</span>, meta: meta({ label: "Keyword" }) },
  { id: "severity", header: "Severity", accessorFn: (k) => ({ high: 0, medium: 1, low: 2 })[k.severity], size: 90, cell: ({ row }) => <SeverityBadge s={row.original.severity} />, meta: meta({ label: "Severity", exportValue: (k: CannibalKeyword) => k.severity }) },
  { id: "impressions", header: "Impr.", accessorFn: (k) => k.impressions, size: 80, cell: ({ getValue }) => fmtInt(getValue() as number), meta: meta({ label: "Impressions", align: "right" }) },
  { id: "clicks", header: "Clicks", accessorFn: (k) => k.clicks, size: 70, cell: ({ getValue }) => fmtInt(getValue() as number), meta: meta({ label: "Clicks", align: "right" }) },
  {
    id: "pages",
    header: "Competing pages",
    accessorFn: (k) => k.pages.map((p) => pathOf(p.page)).join(" · "),
    size: 360,
    cell: ({ row }) => (
      <div className="min-w-0 text-xs leading-4">
        {row.original.pages.slice(0, row.original.pages.length > 3 ? 2 : 3).map((p) => (
          <div key={p.key} className="flex items-center gap-2">
            <span className="w-9 shrink-0 text-right tabular-nums text-muted-foreground">{pct(p.share)}</span>
            <span className={cn("truncate", p.isTarget && "font-semibold text-emerald-700 dark:text-emerald-400")} title={p.page}>
              {pathOf(p.page)}
            </span>
            <span className="shrink-0 tabular-nums text-muted-foreground">#{p.position.toFixed(1)}</span>
          </div>
        ))}
        {row.original.pages.length > 3 && <div className="pl-11 text-muted-foreground">+{row.original.pages.length - 2} more</div>}
      </div>
    ),
    meta: meta({ label: "Competing pages" }),
  },
  { id: "split", header: "Split off", accessorFn: (k) => k.splitImpressions, size: 90, cell: ({ getValue }) => fmtInt(getValue() as number), meta: meta({ label: "Impressions split off", align: "right" }) },
  {
    id: "target",
    header: "Target",
    accessorFn: (k) => (k.target ? (k.targetLeads ? "leads" : "not leading") : ""),
    size: 110,
    cell: ({ row }) =>
      row.original.target ? (
        row.original.targetLeads ? <span className="text-xs text-emerald-700 dark:text-emerald-400">Leads</span> : <span className="text-xs font-medium text-rose-700 dark:text-rose-400">Not leading</span>
      ) : (
        <span className="text-xs text-muted-foreground">—</span>
      ),
    meta: meta({ label: "Target page" }),
  },
];

const PAIR_COLUMNS: ColumnDef<PagePair, unknown>[] = [
  {
    id: "pages",
    header: "Pages",
    accessorFn: (p) => `${p.a} ${p.b}`,
    size: 380,
    cell: ({ row }) => (
      <div className="min-w-0 text-xs">
        <div className="truncate font-medium" title={row.original.a}>{pathOf(row.original.a)}</div>
        <div className="truncate font-medium" title={row.original.b}>{pathOf(row.original.b)}</div>
      </div>
    ),
    meta: meta({ label: "Pages" }),
  },
  { id: "keywords", header: "Shared keywords", accessorFn: (p) => p.keywords, size: 120, cell: ({ getValue }) => fmtInt(getValue() as number), meta: meta({ label: "Shared keywords", align: "right" }) },
  { id: "impressions", header: "Impr.", accessorFn: (p) => p.impressions, size: 90, cell: ({ getValue }) => fmtInt(getValue() as number), meta: meta({ label: "Impressions", align: "right" }) },
  { id: "top", header: "Biggest shared keywords", accessorFn: (p) => p.topKeywords.join(", "), size: 320, cell: ({ row }) => <span className="line-clamp-2 text-xs">{row.original.topKeywords.join(", ")}</span>, meta: meta({ label: "Biggest shared keywords" }) },
];
