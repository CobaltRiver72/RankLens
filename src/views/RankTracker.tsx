// ---------------------------------------------------------------------------
// SERP Tracker (the view key stays "ranktracker"; it was "Rank Tracker") — where does each tracked keyword rank, and is it moving?
//
// Three tabs (docs/PROMPT-SERP-TRACKER-REDESIGN.md), the open one kept on reload (useScreenTab). "Keywords" is the daily screen
// (rank/TrackedPanel.tsx): three cards, one row per tracked keyword, a row opens the keyword's panel. "Compare dates" is the
// before/after comparison below, with the Search Console history it reads and a small control to pull more. "Tracking setup" is
// one form for every paid switch of the page, with the monthly total before → after (rank/TrackingSetup.tsx).
//
// The comparison is built around a PIVOT DATE (usually a relaunch) rather than around
// "last 28 days vs the 28 before that", because the question that gets disputed
// is always about a specific event: we changed the site on this date, and here
// is what happened to the rankings either side of it. Two equal windows sit on
// either side of the pivot so the comparison is symmetric by construction.
//
// The data comes from Search Console's ["date","query"] pair, which is free and
// retroactive — so a baseline nobody thought to record at the time can still be
// pulled today, as far back as Google still holds it (measured: 124-500 days,
// per property). That window rolls forward daily, which is why the backfill
// control is the first thing on the page rather than buried in Imports.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { LineChart, Loader2, Download, TriangleAlert, CalendarClock, Link2Off } from "lucide-react";
import { db, uid } from "@/lib/db";
import { useAppState, useScreenTab } from "@/store/appState";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PhoneCards } from "@/components/ui/phone-cards";
import { PositionBadge } from "@/components/PositionBadge";
import { SearchInput } from "@/components/ui/toolbar";
import { DataTable } from "@/components/DataTable";
import { FillView } from "@/components/ViewContainer";
import { Tabs } from "@/components/ui/tabs";
import { Note } from "@/components/ui/note";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate, fmtRange } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { backfillRange, coverageFor, probeRetentionFloor } from "@/lib/rank/backfill";
import {
  buildComparison,
  factsInWindow,
  windowBefore,
  windowDays,
  windowEndingAt,
  type KeywordCompare,
} from "@/lib/rank/series";
import { trackKeyword, untrackKeyword } from "@/lib/rank/roster";
import { rosterKey } from "@/lib/rank/types";
import { DayCount, DeltaNum, DeltaPos, TrackStar, rankColumns } from "./rank/columns";
import { TrackedPanel } from "./rank/TrackedPanel";
import { TrackingSetup } from "./rank/TrackingSetup";
import { useLiveGsc } from "@/lib/gsc/live";
import { fmtInt, fmtPos } from "@/lib/utils";
import { Tip } from "@/components/charts/BarTip";

const WINDOW_CHOICES = [7, 14, 28, 90] as const;
const BACKFILL_CHOICES = [
  { label: "90 days", days: 90 },
  { label: "180 days", days: 180 },
  { label: "365 days", days: 365 },
  { label: "Everything Google has", days: 0 },
] as const;

function iso(d: Date): string {
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}
function todayIso(): string {
  return iso(new Date());
}
function shiftDays(isoDate: string, n: number): string {
  const d = new Date(`${isoDate}T00:00:00`);
  d.setDate(d.getDate() + n);
  return iso(d);
}

/** Google's acknowledged logging error, published in their data-anomalies log.
 *  Impressions, CTR and average position were affected; clicks were not. A
 *  comparison window overlapping this needs to say so rather than let someone
 *  else discover it. */
const ANOMALY = { start: "2025-05-13", end: "2026-04-27" };
function overlapsAnomaly(w: { start: string; end: string }): boolean {
  return w.start <= ANOMALY.end && w.end >= ANOMALY.start;
}

function ComparePanel({ projectId }: { projectId: string }) {
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  // The tracked panel reads the server's Search Console store; the all-keyword
  // comparison below reads this browser's own backfill. Said on screen, so a
  // panel full of positions above "No rank history yet" is not a contradiction.
  const { mode: liveMode } = useLiveGsc(projectId);
  const liveStore = liveMode === "live";
  const coverage = useLiveQuery(() => (projectId ? coverageFor(projectId) : undefined), [projectId]);
  const tracked = useLiveQuery(
    () => (projectId ? db.trackedKeyword.where("projectId").equals(projectId).toArray() : []),
    [projectId],
  );
  // The relaunch marker doubles as the default pivot, and lives in the existing
  // annotation table so the same date also renders on the performance chart.
  //
  // Tagged with the client it was read for: dexie-react-hooks hands back the
  // PREVIOUS result while a new query is in flight, so straight after a client
  // switch this still held the last client's launch, ready to be adopted.
  const launchTagged = useLiveQuery(
    async () =>
      projectId
        ? {
            projectId,
            launch: (await db.annotation.where("projectId").equals(projectId).toArray()).find(
              (a) => a.kind === "launch",
            ),
          }
        : undefined,
    [projectId],
  );
  const launch = launchTagged?.projectId === projectId ? launchTagged.launch : undefined;

  const wide = useMediaQuery(TABLE_MEDIA);
  const [cardSearch, setCardSearch] = React.useState("");
  const [pivot, setPivot] = React.useState("");
  const [windowLen, setWindowLen] = React.useState<number>(28);
  const [backfillDays, setBackfillDays] = React.useState<number>(365);
  // Which client the running backfill belongs to, with its progress and error
  // tagged the same way. This page outlives a client switch (the view boundary
  // is keyed by view, not by client), so untagged, the next client showed the
  // last one's progress — and its Stop button stopped the other client's run.
  const [busyFor, setBusyFor] = React.useState<string | null>(null);
  const [progress, setProgress] = React.useState<{ projectId: string; pct: number; msg: string } | null>(null);
  const [error, setError] = React.useState<{ projectId: string; msg: string } | null>(null);
  const stopRef = React.useRef(false);
  // Leaving the page (or switching client) stops a running pull instead of leaving it going unseen: its progress, its Stop
  // button and its "busy" flag all live in this component, and it holds back saving to the vault while it runs. What it
  // already stored is kept, and the next run carries on from there.
  React.useEffect(
    () => () => {
      stopRef.current = true;
    },
    [],
  );

  // The pivot belongs to one client as well. Reset during render, not in an
  // effect, so the adopt-effect below never sees the old client's date: left
  // in place, the new client was compared around the old client's relaunch,
  // and one click on "Save as relaunch date" wrote that date onto its record.
  const [pivotFor, setPivotFor] = React.useState(projectId);
  if (pivotFor !== projectId) {
    setPivotFor(projectId);
    setPivot("");
  }

  // Adopt the stored launch date once it loads, unless the operator has already
  // typed something — never stomp an in-progress edit.
  React.useEffect(() => {
    if (launch?.date && !pivot) setPivot(launch.date);
  }, [launch?.date, pivot]);

  const busy = busyFor !== null;
  const busyHere = busyFor === projectId;
  const progressHere = progress?.projectId === projectId ? progress : null;
  const errorHere = error?.projectId === projectId ? error.msg : null;

  const after = React.useMemo(() => {
    if (!pivot) return null;
    // The after-window ends at the newest day we actually hold, not today —
    // otherwise a project backfilled a week ago shows a window whose tail is
    // entirely empty and reads as a collapse in rankings.
    const end = coverage?.lastDate && coverage.lastDate < todayIso() ? coverage.lastDate : todayIso();
    const from = shiftDays(pivot, 0);
    const w = windowEndingAt(end, windowLen);
    // Never let the after-window reach back across the pivot.
    return { start: w.start < from ? from : w.start, end: w.end };
  }, [pivot, windowLen, coverage?.lastDate]);
  // The before-window is as long as the after-window really is. The after one is clipped at the pivot and at the newest stored
  // day, so with the pivot 10 days back a 28-day "before" was set against 10 days "after": "2,800 → 1,000" clicks, and every
  // keyword not seen in those 10 days counted as lost.
  const before = React.useMemo(() => {
    if (!pivot) return null;
    const afterLen = after ? windowDays(after) : 0;
    return windowBefore(pivot, afterLen > 0 ? Math.min(windowLen, afterLen) : windowLen);
  }, [pivot, windowLen, after]);

  const comparison = useLiveQuery(async () => {
    if (!projectId || !before || !after) return undefined;
    const [b, a] = await Promise.all([factsInWindow(projectId, before), factsInWindow(projectId, after)]);
    // The roster is applied below, outside this query. As a dependency here,
    // every star click re-read both windows from IndexedDB to flip one flag.
    return buildComparison(b, a, new Set(), before, after);
  }, [projectId, before?.start, before?.end, after?.start, after?.end]);

  const trackedKeys = React.useMemo(
    () => new Set((tracked ?? []).filter((t) => t.status === "active").map((t) => rosterKey(t.query))),
    [tracked],
  );
  const rows: KeywordCompare[] = React.useMemo(
    () => (comparison?.rows ?? []).map((r) => ({ ...r, tracked: trackedKeys.has(rosterKey(r.query)) })),
    [comparison, trackedKeys],
  );
  const cardQ = cardSearch.trim().toLowerCase();
  const cardRows = cardQ ? rows.filter((r) => r.query.toLowerCase().includes(cardQ)) : rows;
  // How many days the after-window really spans. It is clipped at the pivot,
  // and past the newest stored day it runs backwards to nothing.
  const afterDays = after ? windowDays(after) : 0;

  const onToggleTrack = React.useCallback(
    async (query: string, next: boolean) => {
      if (!projectId) return;
      // Through the shared writer: starring a keyword here must not erase the
      // tier or page a service set on it.
      if (next) await trackKeyword(projectId, query);
      else await untrackKeyword(projectId, query);
    },
    [projectId],
  );

  const runBackfill = React.useCallback(async () => {
    // project must be THIS client's record, not the previous one still held by
    // the live query mid-switch — that would pull one client's Search Console
    // property into another client's history.
    if (!projectId || project?.id !== projectId || !project.gscProperty) return;
    const pid = projectId;
    setBusyFor(pid);
    setError(null);
    stopRef.current = false;
    setProgress({ projectId: pid, pct: 0, msg: "Checking how far back Google goes…" });
    try {
      const siteUrl = project.gscProperty;
      let start: string;
      const floor = await probeRetentionFloor(siteUrl);
      if (backfillDays === 0) {
        if (!floor) throw new Error("Search Console returned no data for this property.");
        start = floor;
      } else {
        const wanted = shiftDays(todayIso(), -(backfillDays - 1));
        // Never ask for days Google has already dropped — it would silently
        // return nothing for them and look like missing history.
        start = floor && floor > wanted ? floor : wanted;
      }
      // Already stored back to the start of the window: only the newest days need pulling (the last few are still being
      // revised by Google, hence the overlap). Pulling the whole year again every time was minutes of requests for nothing.
      if (coverage?.firstDate && coverage.lastDate && coverage.firstDate <= start) {
        const from = shiftDays(coverage.lastDate, -3);
        if (from > start) start = from;
      }
      const res = await backfillRange({
        projectId: pid,
        siteUrl,
        startDate: start,
        endDate: todayIso(),
        onProgress: (pct, msg) => setProgress({ projectId: pid, pct, msg }),
        shouldStop: () => stopRef.current,
      });
      setProgress({
        projectId: pid,
        pct: 100,
        msg: res.stopped
          ? `Stopped — kept ${fmtInt(res.rowsWritten)} rows across ${res.daysCovered} days`
          : `Done — ${fmtInt(res.rowsWritten)} rows across ${res.daysCovered} days`,
      });
    } catch (e) {
      setError({ projectId: pid, msg: e instanceof Error ? e.message : String(e) });
      setProgress(null);
    } finally {
      setBusyFor(null);
    }
  }, [projectId, project?.id, project?.gscProperty, backfillDays, coverage?.firstDate, coverage?.lastDate]);

  const saveLaunch = React.useCallback(async () => {
    if (!projectId || !pivot) return;
    const existing = (await db.annotation.where("projectId").equals(projectId).toArray()).find(
      (a) => a.kind === "launch",
    );
    await db.annotation.put({
      id: existing?.id ?? uid(),
      projectId,
      date: pivot,
      label: existing?.label ?? "Relaunch",
      kind: "launch",
    });
  }, [projectId, pivot]);

  if (!project?.gscProperty) {
    return (
      <EmptyState
        icon={Link2Off}
        title="Search Console isn't connected for this client"
        description="Rank history comes from Search Console's date-by-keyword data. Connect a property in Imports and it can be backfilled as far back as Google still holds it."
      />
    );
  }

  const hasData = (coverage?.rows ?? 0) > 0;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* ---- History: what is stored, and a small control to pull more ---- */}
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="min-w-[14rem] flex-1">
            <div className="text-sm font-semibold">History stored here</div>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {hasData
                ? `${coverage?.days} days stored · ${fmtInt(coverage?.keywords)} keywords · ${fmtRange(coverage?.firstDate, coverage?.lastDate)}`
                : liveStore
                  ? "This browser's own copy is empty so far (the tracked keywords already have live data)."
                  : "None stored yet: pull it from Search Console (free)."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="rt-window" className="sr-only">
              Pull history for
            </label>
            <Select id="rt-window" size="sm" value={backfillDays} disabled={busy} onChange={(e) => setBackfillDays(Number(e.target.value))}>
              {BACKFILL_CHOICES.map((c) => (
                <option key={c.label} value={c.days}>
                  {c.label}
                </option>
              ))}
            </Select>
            <Button size="sm" variant="outline" onClick={() => void runBackfill()} disabled={busy}>
              {busyHere ? <Loader2 className="animate-spin" /> : <Download />}
              {busyHere ? "Pulling…" : hasData ? "Pull more" : "Pull history"}
            </Button>
            {busyHere && (
              <Button size="sm" variant="outline" onClick={() => (stopRef.current = true)}>
                Stop
              </Button>
            )}
          </div>
        </div>
        {busy && !busyHere && <p className="text-xs text-muted-foreground">A pull for another client is still running: this one can start when it finishes.</p>}
        {progressHere && (
          <div>
            <div className="mb-1 text-xs text-muted-foreground">{progressHere.msg}</div>
            <Tip
              role="progressbar"
              label={`Pulling the history: ${Math.round(progressHere.pct)}%`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progressHere.pct)}
              className="h-1.5 overflow-hidden rounded-full bg-muted"
              tip={{ title: "Pulling the history", rows: [{ label: "Done", value: `${Math.round(progressHere.pct)}%`, swatchClass: "bg-primary", strong: true, note: progressHere.msg }] }}
            >
              <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${progressHere.pct}%` }} />
            </Tip>
          </div>
        )}
        {errorHere && (
          <Note tone="bad">
            Search Console didn&apos;t give the history back, so nothing new was stored. Try again in a minute. <span className="text-xs">({errorHere})</span>
          </Note>
        )}
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">How the history works</summary>
          <p className="mt-1">
            Search Console keeps a rolling window: the oldest day available today is gone tomorrow. Oldest days are fetched first, so stopping early still banks the part that expires. Running it again corrects existing days rather than duplicating them. The comparison below uses this browser's own copy of the history; the Keywords tab reads the server's store.
          </p>
        </details>
      </Card>

      {!hasData ? (
        <EmptyState
          icon={Download}
          title={liveStore ? "No comparison history in this browser yet" : "No rank history yet"}
          description={
            liveStore
              ? "The Keywords tab is live. To compare every keyword either side of a date, pull the history once from Search Console above. It is free and reaches back as far as Google still holds data."
              : "Pull the history from Search Console above. This is free, and it reaches back as far as Google still holds data for this property."
          }
        />
      ) : (
        <>
          {/* ---- Pivot / comparison controls ---- */}
          <Card className="p-4">
            <div className="flex flex-wrap items-end gap-3">
              {/* Capped at the newest stored day, not today: Search Console runs
                  two or three days behind, and a pivot inside that gap left an
                  after-window with nothing in it — read as every keyword lost. */}
              <Field label="Compare either side of" htmlFor="rt-pivot">
                <Input
                  id="rt-pivot"
                  type="date"
                  value={pivot}
                  min={coverage?.firstDate ?? undefined}
                  max={coverage?.lastDate ?? todayIso()}
                  onChange={(e) => setPivot(e.target.value)}
                  className="sm:w-44"
                />
              </Field>
              <Field label="Window length" htmlFor="rt-len">
                <Select id="rt-len" value={windowLen} onChange={(e) => setWindowLen(Number(e.target.value))}>
                  {WINDOW_CHOICES.map((d) => (
                    <option key={d} value={d}>
                      {d} days
                    </option>
                  ))}
                </Select>
              </Field>
              {pivot && launch?.date !== pivot && (
                <Button variant="outline" onClick={() => void saveLaunch()}>
                  Save as relaunch date
                </Button>
              )}
              {before && after && (
                <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
                  <span>
                    Before <span className="font-medium tabular-nums text-foreground">{fmtRange(before.start, before.end)}</span>
                  </span>
                  <span>
                    After <span className="font-medium tabular-nums text-foreground">{fmtRange(after.start, after.end)}</span>
                  </span>
                </div>
              )}
            </div>
          </Card>

          {!pivot ? (
            <EmptyState
              icon={CalendarClock}
              title="Pick a date to compare around"
              description="Usually the day the site relaunched. Two equal windows are placed either side of it."
            />
          ) : afterDays === 0 ? (
            // Typed past the max, or the stored history ends before the pivot.
            // Nothing after it is not the same as everything lost after it.
            <EmptyState
              icon={CalendarClock}
              title="No stored days after this date yet"
              description={`The newest day held is ${coverage?.lastDate ? fmtDate(coverage.lastDate) : "unknown"}. Search Console runs two or three days behind — pick an earlier date, or update the history once more days are available.`}
            />
          ) : (
            <>
              {/* ---- Headline ---- */}
              {comparison && (
                <StatGrid cols={3}>
                  <StatCard
                    label="Keywords in both windows"
                    value={fmtInt(comparison.inBoth)}
                    meta={`${fmtInt(comparison.onlyAfter)} new, ${fmtInt(comparison.onlyBefore)} lost`}
                  />
                  <StatCard
                    label="Portfolio position, mix held fixed"
                    value={
                      comparison.mixAdjustedBefore !== null && comparison.mixAdjustedAfter !== null
                        ? `${fmtPos(comparison.mixAdjustedBefore)} → ${fmtPos(comparison.mixAdjustedAfter)}`
                        : "—"
                    }
                    meta="Same mix of searches in both halves"
                    title="Both halves weighted by before-period impressions, so a shift in traffic mix cannot explain the change"
                    tone={
                      comparison.mixAdjustedBefore !== null &&
                      comparison.mixAdjustedAfter !== null &&
                      comparison.mixAdjustedAfter < comparison.mixAdjustedBefore
                        ? "good"
                        : "neutral"
                    }
                  />
                  <StatCard
                    label="Clicks"
                    value={`${fmtInt(sumBy(rows, (r) => r.beforeClicks))} → ${fmtInt(sumBy(rows, (r) => r.afterClicks))}`}
                    meta="The most defensible number here"
                    title="Google's logging error did not affect clicks — the most defensible number here"
                    tone={sumBy(rows, (r) => r.afterClicks) > sumBy(rows, (r) => r.beforeClicks) ? "good" : "neutral"}
                  />
                </StatGrid>
              )}

              {(overlapsAnomaly(before!) || overlapsAnomaly(after!)) && (
                <Note tone="warning">
                  <TriangleAlert className="mr-2 inline h-4 w-4 align-text-bottom" aria-hidden />A window here overlaps {fmtRange(ANOMALY.start, ANOMALY.end)}, when Google&apos;s own logging error
                  affected impressions, CTR and <strong>average position</strong>. Clicks were not affected. Lead with clicks if you are showing this to a client,
                  and say the position figures sit in that window.
                </Note>
              )}

              {wide ? (
                <TableFrame rows={rows.length} density="compact">
                  <DataTable
                    data={rows}
                    columns={rankColumns(before ? windowDays(before) : windowLen, afterDays, (q, n) => void onToggleTrack(q, n))}
                    getRowId={(r) => r.query}
                    searchText={(r) => r.query}
                    searchPlaceholder="Filter keywords…"
                    exportName={`rank-${project.name}-${before!.start}-vs-${after!.start}`}
                    totalCount={rows.length}
                    density="compact"
                  />
                </TableFrame>
              ) : (
                <div className="space-y-2">
                  <SearchInput value={cardSearch} onChange={setCardSearch} placeholder="Filter keywords…" label="Filter keywords" className="sm:max-w-none" />
                  <PhoneCards
                    rows={cardRows}
                    getId={(r) => r.query}
                    title={(r) => (
                      <div className="flex min-w-0 items-center gap-1">
                        <TrackStar query={r.query} tracked={r.tracked} onToggle={(q, n) => void onToggleTrack(q, n)} />
                        <span className="min-w-0 truncate font-medium" title={r.query}>
                          {r.query}
                        </span>
                      </div>
                    )}
                    stats={(r) => [
                      {
                        label: "Before",
                        value: (
                          <span className="inline-flex items-center gap-2">
                            <PositionBadge position={r.beforePos} />
                            <DayCount n={r.beforeDays} of={before ? windowDays(before) : windowLen} />
                          </span>
                        ),
                      },
                      {
                        label: "After",
                        value: (
                          <span className="inline-flex items-center gap-2">
                            <PositionBadge position={r.afterPos} />
                            <DayCount n={r.afterDays} of={afterDays} />
                          </span>
                        ),
                      },
                      { label: "Position change", value: <DeltaPos value={r.deltaPos} /> },
                      { label: "Click change", value: <DeltaNum value={r.deltaClicks} /> },
                      { label: "Clicks", value: <span className="tabular-nums">{fmtInt(r.afterClicks)}</span> },
                    ]}
                    empty={cardSearch.trim() ? `No keyword matches “${cardSearch}”.` : "No keywords in these windows."}
                  />
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

function sumBy<T>(rows: T[], f: (r: T) => number): number {
  let n = 0;
  for (const r of rows) n += f(r);
  return n;
}

type Tab = "keywords" | "compare" | "setup";
const TABS: { id: Tab; label: string }[] = [
  { id: "keywords", label: "Keywords" },
  { id: "compare", label: "Compare dates" },
  { id: "setup", label: "Tracking setup" },
];

export function RankTracker() {
  const { projectId } = useAppState();
  const [tab, setTab] = useScreenTab<Tab>("keywords", TABS.map((t) => t.id));
  // The comparison and the setup stay mounted once opened (hidden when another tab is showing): a history pull in progress is not
  // stopped, and unsaved tracking settings are not lost, by a look at the keywords.
  const [opened, setOpened] = React.useState<Set<Tab>>(() => new Set([tab]));
  React.useEffect(() => {
    setOpened((o) => (o.has(tab) ? o : new Set([...o, tab])));
  }, [tab]);

  if (!projectId) {
    return (
      <FillView>
        <EmptyState icon={LineChart} title="No project selected" description="Pick a client from the sidebar to track its rankings." />
      </FillView>
    );
  }
  return (
    <FillView>
      <PageHeader title="SERP Tracker" subtitle="Where each keyword you track ranks on Google and Google Maps, and whether it is moving." />
      <Tabs label="SERP Tracker" tabs={TABS} value={tab} onChange={setTab} />
      <div hidden={tab !== "keywords"} className="min-w-0">
        <TrackedPanel projectId={projectId} onOpenSetup={() => setTab("setup")} onOpenCompare={() => setTab("compare")} />
      </div>
      {(tab === "compare" || opened.has("compare")) && (
        <div hidden={tab !== "compare"} className="min-w-0">
          <ComparePanel key={projectId} projectId={projectId} />
        </div>
      )}
      {(tab === "setup" || opened.has("setup")) && (
        <div hidden={tab !== "setup"} className="min-w-0">
          <TrackingSetup key={projectId} projectId={projectId} />
        </div>
      )}
    </FillView>
  );
}

export const RANK_TRACKER_ICON = LineChart;
