// Local → Map grid (docs/LOCAL-AND-AI-PLAN.md, phase L2): where the shop shows up on Google Maps, point by point, BrightLocal style.
//
// A scan asks Google Maps one keyword from every point of a square around the shop (7×7, a mile apart) and draws the rank at each
// point: green 1–3, yellow 4–10, orange 11–20, grey not found. Four numbers say how well the shop is doing overall; pick a
// competitor to see where THEY rank and where they beat you. A scan costs money (about $0.03 for 7×7), so it shows its cost
// first and asks a second click; nothing is scanned unless a person starts it or puts a keyword on a schedule (weekly, every 2 weeks
// or monthly: lib/grid/schedule.ts, the same setting as SERP Tracker → Tracking setup's "Map grid").

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { ColumnDef } from "@tanstack/react-table";
import { Loader2, MapPin, RefreshCw, SlidersHorizontal } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { EmptyState } from "@/components/EmptyState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Combobox } from "@/components/ui/combobox";
import { CheckRow, Field, Select } from "@/components/ui/field";
import type { ComboOption } from "@/lib/ui/comboFilter";
import { Note } from "@/components/ui/note";
import { InfoTip } from "@/components/ui/setting-row";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { Toolbar } from "@/components/ui/toolbar";
import { PinMap, type PinMarker } from "@/components/PinMap";
import { gridAside, gridBusinesses, gridDelete, gridKeywords, gridOverview, type GridBusiness, type GridOverviewRow, gridPlan, gridRunning, gridScan, gridScans, gridSeen, gridStart, type GridKeywordState, type GridRunning, type GridLeader, type GridPlan, type GridScanDetail, type GridScanRow } from "@/lib/grid/client";
import { gaveUpText, keywordOptions } from "@/lib/grid/keywordStatus";
import { NO_BUSINESSES_REASON, NO_BUSINESSES_TEXT, noResultsRetryText } from "@/lib/grid/noResults";
import { GRID_SIZES, ZOOM_CHOICES, gridSpanMiles, savedGrid, scanCost, spacingLabel, spacingOptions, zoomLabel, type GridConfig } from "@/lib/grid/geometry";
import { importLabel, scanLabel } from "@/lib/grid/import";
import { comparePicker } from "@/lib/grid/compare";
import { GRID_CADENCES, GRID_CADENCE_LABEL, gridCadenceOf, gridMonthlyCost, gridSchedule, hasOwnGrid, keywordGridOf, withClientGrid, withGridSchedule, withKeywordGrid, type GridCadence } from "@/lib/grid/schedule";
import { BAND_COLOR, clientMetrics as clientMetricsOf, deltaOf, metricsOver, rankIn, sameGrid, wideningText, type GridMetrics, type ScanPoint } from "@/lib/grid/metrics";
import { confirmedHome } from "@/lib/serp/point";
import { rosterKey } from "@/lib/rank/types";
import { cn } from "@/lib/utils";
import { footprintFor } from "@/lib/market/competitorMap";
import type { CompetitorMap } from "@/lib/market/types";
import { useCompetitorMap } from "@/lib/market/useCompetitorMap";
import { serviceLabel } from "@/views/market/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, MAP_H, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate, fmtMoney, fmtDateTime } from "@/lib/ui/format";
import { gridScanCost } from "@/lib/dataforseo/prices";
import { Tip } from "@/components/charts/BarTip";
import { shareText } from "@/lib/charts/chartMath";
import { whereFromShop } from "@/lib/grid/where";
import { Metric, gridMarkers } from "@/views/local/gridParts";
import { AsideBanner, AsideList, ScanMoreMenu, SetAsideButton, SetAsidePrompt } from "@/views/local/gridAside";
import { GridOverview } from "@/views/local/gridOverview";
import { ScanCompare, ScanTrend } from "@/views/local/gridCompare";
import { KeywordLink } from "@/views/keyword/KeywordLink";

/** A scan in a list: its date (and time, when the same day has more than one), then its settings. */
const scanWhen = (s: GridScanRow, all: readonly GridScanRow[]) =>
  all.some((o) => o.id !== s.id && fmtDate(o.startedAt) === fmtDate(s.startedAt)) ? fmtDateTime(s.startedAt) : fmtDate(s.startedAt);
/** The columns of an imported scan's competitor table: what the tool printed per competitor. */
function importedColumns(): ColumnDef<GridLeader, unknown>[] {
  const num = (id: string, header: string, label: string, get: (l: GridLeader) => number | null | undefined, show: (v: number) => string = String): ColumnDef<GridLeader, unknown> => ({
    id,
    header,
    size: COL_W.number,
    accessorFn: (l) => get(l) ?? -1,
    cell: ({ row }) => (get(row.original) != null ? show(get(row.original) as number) : "—"),
    meta: { label, align: "right", exportValue: (l: GridLeader) => get(l) ?? undefined } satisfies ColumnMetaRL,
  });
  return [
    {
      id: "name",
      header: "Business",
      size: COL_W.primary,
      accessorFn: (l) => l.name,
      cell: ({ row }) => {
        const l = row.original;
        const cats = [l.primaryCategory, ...(l.categories ?? [])].filter(Boolean) as string[];
        return (
          <div className="min-w-0">
            <div className="truncate font-medium" title={l.name}>
              {l.name}
            </div>
            {cats.length > 0 && (
              <div className="truncate text-xs text-muted-foreground" title={cats.join("\n")}>
                {cats.slice(0, 2).join(" · ")}
                {cats.length > 2 ? ` · +${cats.length - 2} more` : ""}
              </div>
            )}
          </div>
        );
      },
      meta: { label: "Business" } satisfies ColumnMetaRL,
    },
    num("avg", "Avg rank", "Average rank (as the tool printed it)", (l) => l.avgRank),
    num("reviews", "Reviews", "Reviews", (l) => l.reviews, (v) => v.toLocaleString("en-US")),
    num("rating", "Rating", "Rating", (l) => l.rating),
    num("links", "Links", "Links", (l) => l.links, (v) => v.toLocaleString("en-US")),
    num("authority", "Authority", "Authority", (l) => l.authority),
  ];
}
/** "Scanning… 34 of 81 points answered", a bar, the time it has run, and what to expect: Google Maps checks usually take 1–5 minutes, sometimes longer. */
function ScanProgress({ scan }: { scan: GridScanRow }) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const total = scan.progress?.total ?? scan.size * scan.size;
  const answered = scan.progress?.answered ?? 0;
  const failed = scan.progress?.failed ?? 0;
  const secs = Math.max(0, Math.round((now - scan.startedAt) / 1000));
  const elapsed = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
  const pct = total ? Math.min(100, Math.round((answered / total) * 100)) : 0;
  return (
    <Note tone="info">
      <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-medium">
          Scanning… {answered} of {total} points answered
        </span>
        <span className="tabular-nums text-xs">running for {elapsed}</span>
      </div>
      <Tip
        className="h-2 w-full overflow-hidden rounded-full bg-card"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={answered}
        label="Points answered"
        tip={{ title: "Scanning", rows: [{ label: "Points answered", value: shareText(answered, total, "point"), swatchClass: "bg-primary", strong: true }, ...(failed ? [{ label: "Couldn't be answered", value: String(failed) }] : [])], footer: `Running for ${elapsed}.` }}
      >
        <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${pct}%` }} />
      </Tip>
      {scan.widening?.state === "asking" && (
        <p className="flex items-start gap-1.5 text-xs font-medium">
          <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
          <span>{wideningText(scan.widening, scan.zoom)}</span>
        </p>
      )}
      <p className="text-xs">
        Google Maps checks usually take 1–5 minutes and sometimes longer. You can leave this page: the scan carries on, even if the server restarts. {failed ? `${failed} point${failed === 1 ? "" : "s"} couldn't be answered so far.` : ""}
      </p>
      </div>
    </Note>
  );
}

/** The columns of "Who owns the map": the business (and, under it, what it competes in), then the three numbers. */
function leaderColumns(detail: GridScanDetail | null, map: CompetitorMap | null): ColumnDef<GridLeader, unknown>[] {
  const lines = (l: GridLeader) =>
    (footprintFor(map, { domain: l.domain ?? detail?.businesses[l.key]?.domain, cid: l.key, name: l.name })?.tags ?? []).map((t) => `${serviceLabel(t.service)} · ${t.text}`);
  return [
    {
      id: "name",
      header: "Business",
      size: COL_W.primary,
      accessorFn: (l) => l.name,
      cell: ({ row }) => {
        const all = lines(row.original);
        const sub = all.slice(0, 2).join(" · ") + (all.length > 2 ? ` · +${all.length - 2} more` : "");
        return (
          <div className="min-w-0">
            <div className="truncate font-medium" title={row.original.name}>
              {row.original.name}
            </div>
            {sub && (
              <div className="truncate text-xs text-muted-foreground" title={all.join("\n")}>
                {sub}
              </div>
            )}
          </div>
        );
      },
      meta: { label: "Business" } satisfies ColumnMetaRL,
    },
    {
      id: "top3",
      header: "Top 3",
      size: COL_W.number,
      accessorFn: (l) => l.shareTop3 ?? -1,
      cell: ({ row }) => (row.original.shareTop3 != null ? `${row.original.shareTop3}%` : "—"),
      meta: { label: "Share of the top 3", align: "right", exportValue: (l: GridLeader) => l.shareTop3 ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "found",
      header: "Found at",
      size: COL_W.number,
      accessorFn: (l) => l.foundAt ?? -1,
      cell: ({ row }) => (row.original.foundAt != null ? `${row.original.foundAt}%` : "—"),
      meta: { label: "Found at (share of points)", align: "right", exportValue: (l: GridLeader) => l.foundAt ?? undefined } satisfies ColumnMetaRL,
    },
    {
      id: "total",
      header: "Avg total rank",
      size: COL_W.status,
      accessorFn: (l) => l.avgTotalRank ?? 999,
      cell: ({ row }) => (row.original.avgTotalRank != null ? String(row.original.avgTotalRank) : "—"),
      meta: { label: "Average total rank", align: "right", exportValue: (l: GridLeader) => l.avgTotalRank ?? undefined } satisfies ColumnMetaRL,
    },
  ];
}

export function MapGrid() {
  const { projectId, setView, consumeNavPayload } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const tracked = useLiveQuery(() => (projectId ? db.trackedKeyword.where("projectId").equals(projectId).filter((k) => k.status === "active").toArray() : []), [projectId]);
  // Who each business is across services (docs/MARKET-PLAN-2.md §1): the same entity Market and Competitors use, with its chips.
  const { map: competitorMap } = useCompetitorMap(projectId);
  const [keyword, setKeyword] = React.useState("");
  const [scans, setScans] = React.useState<GridScanRow[] | null>(null);
  const [sel, setSel] = React.useState("");
  const [cmp, setCmp] = React.useState("");
  const [detail, setDetail] = React.useState<GridScanDetail | null>(null);
  const [cmpDetail, setCmpDetail] = React.useState<GridScanDetail | null>(null);
  const [view, setViewKey] = React.useState("you");
  const [picked, setPicked] = React.useState<string | null>(null);
  const [plan, setPlan] = React.useState<GridPlan | null>(null);
  const [confirm, setConfirm] = React.useState<null | GridCadence>(null);
  // "Make this the default": the client's default changes only after a second click (it moves every keyword without settings of its own).
  const [defaultAsk, setDefaultAsk] = React.useState(false);
  // The same for one keyword's own grid: a bigger one on a schedule asks first.
  const [ownAsk, setOwnAsk] = React.useState<{ grid: Partial<GridConfig> | null } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [tick, setTick] = React.useState(0);
  // Scans SET ASIDE (kept, never deleted) are left out of the picker, comparisons, trend and reports; "Show set aside" lists them.
  const [showAside, setShowAside] = React.useState(false);
  // The scan settings are one summary line; "Edit settings" opens the controls.
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [asideBusy, setAsideBusy] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const trendRef = React.useRef<HTMLDivElement | null>(null);
  const mapRef = React.useRef<HTMLDivElement | null>(null);
  // "All keywords": every keyword's newest scan at a glance (read again after a scan ends, a set-aside or a delete).
  const [overview, setOverview] = React.useState<GridOverviewRow[] | null>(null);
  const [overviewNoResults, setOverviewNoResults] = React.useState<NonNullable<Awaited<ReturnType<typeof gridOverview>>["noResults"]>>([]);
  const [overviewError, setOverviewError] = React.useState("");
  // "Show businesses": where each competitor is on the map (read when the switch is on).
  const [showBiz, setShowBiz] = React.useState(false);
  const [bizData, setBizData] = React.useState<{ home: { lat: number; lng: number } | null; businesses: GridBusiness[] } | null>(null);
  const [delBusy, setDelBusy] = React.useState(false);
  const [delError, setDelError] = React.useState("");
  const [detailFailed, setDetailFailed] = React.useState("");
  // Every scan running for this client, from ONE light read (the table's per-row "Scanning 23/81" bars). Looked at again every 5 s while any runs
  // (every 30 s otherwise, to notice one started elsewhere); when a keyword drops out of the list its scan has ended, so the table is read again.
  const [runningAll, setRunningAll] = React.useState<GridRunning[]>([]);
  const [runTick, setRunTick] = React.useState(0);
  const [doneTick, setDoneTick] = React.useState(0);
  const [markBusy, setMarkBusy] = React.useState(false);
  const prevRunning = React.useRef<Set<string>>(new Set());

  const home = project ? confirmedHome(project) : null;
  const cfg: GridConfig = savedGrid(project?.mapGrid);
  // The grid THIS keyword scans on: the client's, or its own (Scan settings → This keyword).
  const eff: GridConfig = keywordGridOf(project?.mapGrid, keyword);
  const ownNow = hasOwnGrid(project?.mapGrid, keyword);
  const ownGrids = project?.mapGrid?.keywordGrid;
  const scheduled = gridSchedule(project?.mapGrid);
  // Where every keyword stands (scheduled, scanned, BrightLocal only, never), for the keyword list. Read again when a scan ends.
  const [kwStates, setKwStates] = React.useState<GridKeywordState[]>([]);
  // The tracked keywords, plus every keyword with stored scans or imports (a retired keyword, or a client no longer worked for,
  // keeps its map history readable: NVS Customs, 2026-10-27, showed "No tracked keywords" over 60 stored scans).
  const kws = React.useMemo(() => {
    const active = [...(tracked ?? [])].sort((a, b) => (a.tier === "money" ? 0 : 1) - (b.tier === "money" ? 0 : 1) || a.query.localeCompare(b.query));
    const seen = new Set(active.map((k) => rosterKey(k.query)));
    const stored = kwStates
      .filter((s) => (s.scans > 0 || s.lastImportedAt || s.setAside) && !seen.has(rosterKey(s.keyword)))
      .map((s) => ({ query: s.keyword, tier: undefined as string | undefined }))
      .sort((a, b) => a.query.localeCompare(b.query));
    return [...active.map((k) => ({ query: k.query, tier: k.tier as string | undefined })), ...stored];
  }, [tracked, kwStates]);
  // Opened from a link that names a keyword (the Keyword page's "Open Map grid"): start on it.
  const wanted = React.useRef<string | null>(null);
  React.useEffect(() => {
    const p = consumeNavPayload();
    if (p?.search) wanted.current = p.search;
  }, [consumeNavPayload]);
  React.useEffect(() => {
    if (!kws.length) return;
    const w = wanted.current ? kws.find((k) => rosterKey(k.query) === rosterKey(wanted.current as string)) : null;
    if (w) {
      wanted.current = null;
      setKeyword(w.query);
      markSeen(w.query); // opened on purpose, from a link that names it
    } else if (!keyword) setKeyword(kws[0].query);
  }, [kws, keyword]);

  React.useEffect(() => {
    if (!projectId || !home) return;
    let alive = true;
    gridKeywords(projectId).then(
      (r) => alive && setKwStates(r.keywords),
      () => {},
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, !!home, (scans ?? []).filter((s) => s.status !== "running").length, doneTick]);
  const kwOptions = React.useMemo(
    () => keywordOptions(kws, kwStates, scheduled, (ms) => fmtDate(ms).replace(/ \d{4}$/, ""), undefined, (q) => (scheduled.some((x) => rosterKey(x.keyword) === rosterKey(q)) || hasOwnGrid(project?.mapGrid, q) ? (({ size, spacingMiles }) => `${size}×${size}, ${spacingMiles} mi`)(keywordGridOf(project?.mapGrid, q)) : null)).flatMap((g) => g.options.map((o): ComboOption => ({ value: o.query, label: o.query, detail: o.detail, group: g.label }))),
    [kws, kwStates, scheduled, project?.mapGrid],
  );

  // The scans of this keyword; while one runs, look again every few seconds.
  React.useEffect(() => {
    if (!projectId || !keyword || !home) return;
    let alive = true;
    gridScans(projectId, rosterKey(keyword), true).then(
      (r) => {
        if (!alive) return;
        setScans(r.scans);
        setError("");
      },
      (e) => alive && (setScans([]), setError(e instanceof Error ? e.message : String(e))),
    );
    return () => {
      alive = false;
    };
  }, [projectId, keyword, !!home, tick]);
  const runningScan = (scans ?? []).find((s) => s.status === "running");
  const running = !!runningScan;
  // The keyword's newest answer is "Google Maps lists no businesses" (the keyword list says so, with the day).
  const kwNoResults = keyword ? kwStates.find((x) => rosterKey(x.keyword) === rosterKey(keyword))?.noResults : undefined;
  React.useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setTick((n) => n + 1), 5000);
    return () => clearInterval(t);
  }, [running]);
  // All of the client's running scans, in one request.
  React.useEffect(() => {
    if (!projectId || !home) return;
    let alive = true;
    gridRunning(projectId).then(
      (r) => alive && setRunningAll(r.running),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [projectId, !!home, runTick]);
  React.useEffect(() => {
    setRunningAll([]);
    prevRunning.current = new Set();
  }, [projectId]);
  React.useEffect(() => {
    const now = new Set(runningAll.map((r) => r.keyword));
    if ([...prevRunning.current].some((k) => !now.has(k))) setDoneTick((n) => n + 1);
    prevRunning.current = now;
  }, [runningAll]);
  const anyRunning = runningAll.length > 0 || running;
  React.useEffect(() => {
    const t = setInterval(() => !document.hidden && setRunTick((n) => n + 1), anyRunning ? 5000 : 30000);
    return () => clearInterval(t);
  }, [anyRunning]);

  // Every finished scan (the set-aside ones too, for "Show set aside"), and the ones that count: comparisons, trend and the default picker use only those.
  const finishedAll = React.useMemo(() => (scans ?? []).filter((s) => s.status === "done" || s.status === "partial"), [scans]);
  const finished = React.useMemo(() => finishedAll.filter((s) => !s.setAside), [finishedAll]);
  const asideScans = React.useMemo(() => finishedAll.filter((s) => s.setAside), [finishedAll]);
  const pickable = showAside ? finishedAll : finished;
  // When the scan that was running finishes, show it (the newest).
  const wasRunning = React.useRef(false);
  React.useEffect(() => {
    if (wasRunning.current && !running && finished[0]) setSel(finished[0].id);
    wasRunning.current = running;
  }, [running, finished]);
  // What the shown scan can be compared with: OLDER scans of the same grid only (sameGrid). The others are listed in the picker as a different grid,
  // greyed, with why: the points are not the same places.
  const { comparable, different: differentGrid } = React.useMemo(() => comparePicker(finished, finished.find((s) => s.id === sel) ?? null), [finished, sel]);
  React.useEffect(() => {
    setSel((cur) => (cur && pickable.some((s) => s.id === cur) ? cur : pickable[0]?.id ?? ""));
  }, [pickable]);
  React.useEffect(() => {
    setCmp((cur) => (cur && comparable.some((s) => s.id === cur) ? cur : ""));
  }, [comparable]);
  // A running scan is shown as it fills in (each point is saved when its answer arrives); otherwise the chosen finished one.
  const shownId = runningScan?.id ?? sel;
  // The list's row of the scan on the map: it knows whether the scan is set aside right now (the loaded detail can be a moment old).
  const shownRow = finishedAll.find((x) => x.id === sel) ?? null;
  const refreshKey = runningScan ? tick : 0;
  const lastShown = React.useRef("");
  React.useEffect(() => {
    if (lastShown.current !== shownId) {
      setDetail(null);
      setPicked(null);
      setViewKey("you");
      lastShown.current = shownId;
    }
    if (!projectId || !shownId) return;
    let alive = true;
    setDetailFailed("");
    gridScan(projectId, shownId).then((d) => alive && setDetail(d), (e) => alive && (setDetailFailed(e instanceof Error ? e.message : String(e)), setError(e instanceof Error ? e.message : String(e))));
    return () => {
      alive = false;
    };
  }, [projectId, shownId, refreshKey]);
  React.useEffect(() => {
    setCmpDetail(null);
    if (!projectId || !cmp) return;
    let alive = true;
    gridScan(projectId, cmp).then((d) => alive && setCmpDetail(d), () => {});
    return () => {
      alive = false;
    };
  }, [projectId, cmp]);

  // All keywords: each keyword's newest scan. Read when the page opens and again after a scan ends, a set-aside or a delete (tick).
  React.useEffect(() => {
    if (!projectId || !home) return;
    let alive = true;
    gridOverview(projectId).then(
      (r) => alive && (setOverview(r.keywords), setOverviewNoResults(r.noResults ?? []), setOverviewError("")),
      (e) => alive && (setOverview((cur) => cur ?? []), setOverviewError(e instanceof Error ? e.message : String(e))),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, !!home, (scans ?? []).filter((s) => s.status !== "running").length, (scans ?? []).filter((s) => s.setAside).length, doneTick]);
  // Show businesses: where each competitor of the scan on the map is (a RankLens scan only: an import has no businesses per point).
  const bizScanId = showBiz && detail && !detail.scan.imported && detail.scan.status !== "running" ? detail.scan.id : "";
  React.useEffect(() => {
    setBizData(null);
    if (!projectId || !bizScanId) return;
    let alive = true;
    gridBusinesses(projectId, bizScanId).then((r) => alive && setBizData({ home: r.home, businesses: r.businesses }), () => {});
    return () => {
      alive = false;
    };
  }, [projectId, bizScanId]);

  // What a scan of this keyword would cost with this grid.
  React.useEffect(() => {
    setPlan(null);
    if (!projectId || !keyword || !home) return;
    let alive = true;
    gridPlan(projectId, [keyword], { size: eff.size, spacingMiles: eff.spacingMiles, zoom: eff.zoom }).then((p) => alive && setPlan(p), () => {});
    return () => {
      alive = false;
    };
  }, [projectId, keyword, !!home, eff.size, eff.spacingMiles, eff.zoom]);
  const cost = plan?.cost ?? scanCost(eff, 1);
  // The dots, the shop's own pin ("You") and, when asked, each competitor's location: rebuilt only when what they show changes (picking a dot must not redraw the map).
  const markers = React.useMemo<PinMarker[]>(() => {
    const dots = gridMarkers(detail, cmpDetail, view === "you" ? null : view, { size: eff.size, spacingMiles: eff.spacingMiles });
    const pins: PinMarker[] = [];
    const shop = bizData?.home ?? home;
    if (shop && dots.length) pins.push({ id: "you", lat: shop.lat, lng: shop.lng, kind: "you", caption: "You", label: "Your shop: the middle of the grid" });
    if (showBiz && bizData) {
      // Only the ones near the grid (within 1.7 half-widths of the shop): one far away would zoom the map out until the dots are specks.
      const reach = (((detail?.scan.size ?? eff.size) - 1) / 2) * (detail?.scan.spacingMiles ?? eff.spacingMiles) * 1.7;
      const miles = (b: GridBusiness) => (shop ? Math.hypot(((b.lat as number) - shop.lat) * 69.05, ((b.lng as number) - shop.lng) * 69.17 * Math.cos((shop.lat * Math.PI) / 180)) : 0);
      const ranked = bizData.businesses.filter((b) => !b.you && b.located && b.lat != null && b.lng != null && miles(b) <= Math.max(reach, 1));
      ranked.forEach((b, i) => {
        const on = view === b.key;
        const where = `${b.name} · average rank #${b.avgRank ?? "–"} · top 3 at ${b.shareTop3 ?? 0}% of the points${b.firstAt ? ` · #1 at ${b.firstAt}` : ""}`;
        pins.push({ id: `biz:${b.key}`, lat: b.lat as number, lng: b.lng as number, kind: "business", highlight: on, label: where, ...(on || i < 5 ? { caption: `${b.name} · #${b.avgRank ?? "–"}` } : {}) });
      });
    }
    return [...dots, ...pins];
  }, [detail, cmpDetail, view, eff.size, eff.spacingMiles, showBiz, bizData, home?.lat, home?.lng]);

  const wide = useMediaQuery(TABLE_MEDIA);
  const topLeaders = React.useMemo(() => (detail?.leaders ?? []).slice(0, detail?.scan.imported ? 12 : 8), [detail]);
  const leaderCols = React.useMemo(() => leaderColumns(detail, competitorMap), [detail, competitorMap]);
  const importedCols = React.useMemo(() => importedColumns(), []);

  /** This keyword's own grid (null: back to the client's). */
  async function saveOwn(grid: Partial<GridConfig> | null) {
    if (!project || !keyword) return;
    await db.project.update(project.id, { mapGrid: withKeywordGrid(project.mapGrid, keyword, grid), updatedAt: Date.now() });
  }
  /** One keyword's cadence (null: only scanned by hand), the others kept. */
  async function saveCadence(kw: string, cadence: GridCadence | null) {
    if (!project) return;
    const rest = scheduled.filter((x) => rosterKey(x.keyword) !== rosterKey(kw));
    await db.project.update(project.id, { mapGrid: withGridSchedule(project.mapGrid, cadence ? [...rest, { keyword: kw, cadence }] : rest), updatedAt: Date.now() });
  }
  async function scanNow() {
    if (!projectId) return;
    setBusy(true);
    setError("");
    try {
      await gridStart(projectId, [keyword], { size: eff.size, spacingMiles: eff.spacingMiles, zoom: eff.zoom });
      setTick((n) => n + 1);
      setRunTick((n) => n + 1);
    } catch (e) {
      setError(/pin first/i.test(String(e)) ? "The server hasn't received the confirmed pin yet: try again in a few seconds." : e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  /** Set a scan aside (kept, hidden) or bring it back; the list is read again after. */
  async function setAside(id: string, aside: boolean, reason?: string) {
    if (!projectId) return;
    setAsideBusy(true);
    setError("");
    try {
      await gridAside(projectId, id, aside, reason);
      setTick((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAsideBusy(false);
    }
  }

  /** The owner opened a keyword (picked it, or one of its scans): its "New" light goes out, here at once and on the server (so on every device). Only when it is lit: nothing is written otherwise. */
  function markSeen(q: string) {
    const k = rosterKey(q);
    const row = overview?.find((r) => r.keyword === k);
    if (!projectId || (overview && !row?.isNew)) return;
    setOverview((cur) => cur && cur.map((r) => (r.keyword === k ? { ...r, isNew: false } : r)));
    // The server's answer is the truth: the table is read again after it (a failed write lights the row again).
    gridSeen(projectId, [k]).then(
      () => setDoneTick((n) => n + 1),
      () => setDoneTick((n) => n + 1),
    );
  }
  /** "Mark all seen": every keyword's light goes out (a scan that finishes after this is New again). */
  function markAllSeen() {
    if (!projectId) return;
    setMarkBusy(true);
    setOverview((cur) => cur && cur.map((r) => (r.isNew ? { ...r, isNew: false } : r)));
    gridSeen(projectId).then(
      () => (setMarkBusy(false), setDoneTick((n) => n + 1)),
      () => (setMarkBusy(false), setDoneTick((n) => n + 1)),
    );
  }
  /** Pick a scan of the open keyword (the scan list, the trend, set-aside list): opening it counts as seeing the keyword's result. */
  function pickScan(id: string) {
    setSel(id);
    markSeen(keyword);
  }
  /** Pick a keyword (from the toolbar or the All keywords table): the page stays where it is; nothing is cleared when it is the one already open. */
  function pickKeyword(q: string) {
    markSeen(q); // also when it is the keyword already open: clicking its row is opening it
    if (rosterKey(q) === rosterKey(keyword)) return;
    setKeyword(q);
    setConfirm(null);
    setScans(null);
    setCmp("");
    setAsking(false);
    setDefaultAsk(false);
    setOwnAsk(null);
    setDetailFailed("");
  }
  /** Click a business in "Who owns the map": its dots, its pin and the points where it beats you are drawn, and the map is brought into view. */
  function showBusiness(key: string) {
    setViewKey(key);
    setPicked(null);
    mapRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  /** DELETE the scan on the map for good (typed DELETE in the dialog). Returns whether it was deleted. */
  async function deleteScan(id: string): Promise<boolean> {
    if (!projectId) return false;
    setDelBusy(true);
    setDelError("");
    try {
      await gridDelete(projectId, id, "DELETE");
      setSel("");
      setDetail(null);
      setTick((n) => n + 1);
      return true;
    } catch (e) {
      setDelError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setDelBusy(false);
    }
  }

  if (!projectId || !project) return <EmptyState icon={MapPin} title="Pick a client" description="The map grid is a client's own: pick one first." />;
  if (!home) {
    return (
      <EmptyState
        icon={MapPin}
        title="Confirm your shop's pin first"
        description="The grid is centered on your shop. Open Client → Location, check the pin is on the shop's door and confirm it; then come back to scan."
        action={<Button onClick={() => setView("client")}>Open Client → Location</Button>}
      />
    );
  }
  if (!kws.length) return <EmptyState icon={MapPin} title="No tracked keywords" description="Track a keyword in SERP Tracker first (or import a BrightLocal grid); a scan checks one keyword from every point." />;

  // An older scan is drawn with ITS size and spacing, not today's setting.
  const scanSize = detail?.scan.size ?? eff.size;
  const scanSpacing = detail?.scan.spacingMiles ?? eff.spacingMiles;
  const points = detail?.points ?? [];
  const nameOf = (key: string) => detail?.businesses[key]?.title ?? key;
  const leaders = detail?.leaders ?? [];
  // The client's own key in this scan (the business at its rank), so "Show" lists only the competitors.
  const ownKey = (() => {
    const p = points.find((x) => x.rank != null);
    return p ? p.top[(p.rank as number) - 1] ?? null : null;
  })();
  const showKey = view === "you" ? null : view;
  const rankOf = (p: ScanPoint) => (showKey ? rankIn(p.top, showKey) : p.rank);
  const showMetrics: GridMetrics | null = detail ? (showKey ? metricsOver(points, rankOf) : detail.metrics) : null;
  // The server's "previous scan" may be one laid out differently; its numbers are then not a change.
  const prevComparable = !!detail?.previous && sameGrid(detail.previous.scan, detail.scan);
  const prevMetrics: GridMetrics | null = detail?.previous && prevComparable ? (showKey ? metricsOver(detail.previous.points, (p) => rankIn(p.top, showKey)) : detail.previous.metrics) : null;
  // "Compare with" an earlier scan of the same grid: the cards, the arrows on the map and the words all measure against THAT scan (they used to say
  // "since the scan before" while the map showed the change since the one picked).
  const cmpOk = !!(cmpDetail && detail && sameGrid(cmpDetail.scan, detail.scan));
  const cmpMetrics: GridMetrics | null = cmpOk && cmpDetail ? (showKey ? metricsOver(cmpDetail.points, (p) => rankIn(p.top, showKey)) : clientMetricsOf(cmpDetail.points)) : null;
  const baseMetrics = cmpMetrics ?? prevMetrics;
  const d = showMetrics && baseMetrics ? deltaOf(baseMetrics, showMetrics) : null;
  const sinceWords = cmpOk && cmpDetail ? fmtDate(cmpDetail.scan.startedAt) : "the scan before";
  const changes = cmpOk ? true : null;

  // A scan imported from another tool: its own grid and a competitor table, no businesses per point.
  const imported = !!detail?.scan.imported;
  const pickedPoint = points.find((p) => `${p.row}:${p.col}` === picked) ?? null;
  const offset = (p: ScanPoint) => whereFromShop(p.row, p.col, scanSize, scanSpacing);
  const cadenceNow = gridCadenceOf(project.mapGrid, keyword);
  const monthlyAt = (c: GridCadence | null) => gridMonthlyCost(cfg, c ? [{ keyword, cadence: c }] : [], ownGrids).usd;
  /** What the schedule costs a month with this keyword's grid made the client's default (keywords with settings of their own keep them). */
  const monthlyWithDefault = () => {
    const g = withKeywordGrid(withClientGrid(project.mapGrid, { size: eff.size, spacingMiles: eff.spacingMiles, zoom: eff.zoom }), keyword, null);
    return gridMonthlyCost(savedGrid(g), scheduled, g.keywordGrid).usd;
  };
  /** What the schedule costs a month with this keyword's own grid changed (patch; null: the client's), the other keywords as they are. */
  const monthlyWithOwn = (patch: Partial<GridConfig> | null) => gridMonthlyCost(cfg, scheduled, withKeywordGrid(project.mapGrid, keyword, patch).keywordGrid).usd;
  /** Set this keyword's own grid; a bigger one for a keyword on a schedule asks first. */
  const changeOwn = (patch: Partial<GridConfig> | null) => {
    setConfirm(null);
    if (cadenceNow && monthlyWithOwn(patch) > gridMonthlyCost(cfg, scheduled, ownGrids).usd + 1e-9) setOwnAsk({ grid: patch });
    else void saveOwn(patch);
  };
  const newest = finished[0];

  return (
    <div className="space-y-6">
      <GridOverview rows={overview} loading={overview === null} error={overviewError} selected={rosterKey(keyword)} onPick={(k) => pickKeyword(k)} noResults={overviewNoResults} running={runningAll} onMarkAllSeen={markAllSeen} markBusy={markBusy} />

      {/* One toolbar: the keyword, the scan on the map, what to compare it with; on the right what to do with it, then Scan now. */}
      <Toolbar
        className="items-end"
        left={
          <>
            <Field label="Keyword">
              {/* Search box: type to find a keyword among all of them. Grouped by where each keyword stands, each saying how often and when it was last scanned. */}
              <Combobox
                value={keyword}
                onChange={(q) => pickKeyword(q)}
                options={kwOptions}
                placeholder="Search keywords…"
                emptyText="No keyword matches."
                className="w-[min(20rem,calc(100vw-2rem))]"
              />
            </Field>
            {/* Always beside the picker (not only once a scan is drawn): the picked keyword's own page is one click away. */}
            {keyword && (
              <div className="pb-2 text-xs">
                <KeywordLink query={keyword}>Keyword page</KeywordLink>
              </div>
            )}
            {pickable.length > 0 && (
              <Field label="Scan">
                <Select value={sel} onChange={(e) => pickScan(e.target.value)} className="w-[min(22rem,calc(100vw-2rem))]">
                  {pickable.map((s) => (
                    <option key={s.id} value={s.id}>
                      {scanWhen(s, pickable)}
                      {s.baseline ? " (baseline)" : ""}
                      {s.setAside ? " · set aside" : ""} · {scanLabel(s)}
                      {s.widening?.filled ? ` · ${s.widening.filled} widened` : ""} · {s.metrics?.shareTop3 ?? "–"}% in the top 3
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {pickable.length > 0 && (
              <Field label="Compare with">
                <Select value={cmp} onChange={(e) => setCmp(e.target.value)} disabled={comparable.length === 0} className="w-[min(18rem,calc(100vw-2rem))]" title={comparable.length === 0 ? "No earlier scan of this grid to compare with" : undefined}>
                  <option value="">{comparable.length === 0 ? "No earlier scan of this grid" : "Nothing"}</option>
                  {comparable.map((s) => (
                    <option key={s.id} value={s.id}>
                      {scanWhen(s, finished)}
                      {s.baseline ? " (baseline)" : ""} · {scanLabel(s)}
                    </option>
                  ))}
                  {differentGrid.length > 0 && (
                    <optgroup label="Different grid: compare the trend only">
                      {differentGrid.map(({ scan: s, why }) => (
                        <option key={s.id} value={s.id} disabled title={why}>
                          {scanWhen(s, finished)} · {scanLabel(s)}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </Select>
              </Field>
            )}
          </>
        }
        right={
          <>
            {asideScans.length > 0 && (
              <Button variant="ghost" aria-pressed={showAside} onClick={() => setShowAside((v) => !v)}>
                {showAside ? "Hide" : "Show"} set aside ({asideScans.length})
              </Button>
            )}
            {shownRow && !shownRow.setAside && shownRow.status !== "running" && <SetAsideButton onClick={() => setAsking(true)} />}
            {shownRow && shownRow.status !== "running" && <ScanMoreMenu scan={shownRow} busy={delBusy} error={delError} onDelete={() => deleteScan(shownRow.id)} />}
            {running ? (
              <Button disabled>
                <Loader2 className="animate-spin" aria-hidden /> Scanning…
              </Button>
            ) : (
              <ConfirmCost label={`Scan now · ${eff.size}×${eff.size}, ${eff.spacingMiles} mi`} cost={`about ${fmtMoney(cost.perKeywordUsd)}`} icon={<RefreshCw aria-hidden />} busy={busy} onConfirm={scanNow} />
            )}
          </>
        }
      />

      {/* A scheduled keyword whose scans gave up after two failed ones: nothing else on screen said so, and the schedule never retries it. */}
      {keyword && gaveUpText(kwStates.find((s) => rosterKey(s.keyword) === rosterKey(keyword))) && <Note tone="warning">{gaveUpText(kwStates.find((s) => rosterKey(s.keyword) === rosterKey(keyword)))}</Note>}

      {/* Google Maps lists no businesses for this keyword: a real answer, kept (never an error, never bought again for 90 days). */}
      {keyword && kwNoResults && pickable.length > 0 && !running && <Note tone="info">{kwNoResults.text} {kwNoResults.retryDue ? "The schedule tries it again on its next pass." : noResultsRetryText(kwNoResults.at)} The map below is the last scan that did find businesses.</Note>}

      {asking && shownRow && !shownRow.setAside && <SetAsidePrompt scan={shownRow} busy={asideBusy} onSetAside={(reason) => (void setAside(shownRow.id, true, reason), setAsking(false))} onCancel={() => setAsking(false)} />}

      {shownRow?.setAside && <AsideBanner scan={shownRow} busy={asideBusy} onBringBack={() => void setAside(shownRow.id, false)} />}

      {/* Scan settings: THIS keyword's grid (Grid, Apart and Zoom change only the keyword on screen, never the others: Kalraj, 2026-10-28, set
          7×7 · 1 mi to check "ppf" alone and every keyword then scanned at 7×7). The client's default, used by keywords without a grid of their
          own, changes only through its own button. The long cost paragraph sits behind the (i). */}
      <Card className="space-y-3 p-4" aria-label="Scan settings">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="min-w-0">
            <h3 className="flex items-center gap-1 text-sm font-semibold">
              Scan settings for “{keyword}”
              <InfoTip label="What a scan costs and how it works">
                <span className="block">
                  These settings are this keyword’s only: changing them never changes another keyword. Keywords you never set use the client’s default ({cfg.size}×{cfg.size} · {cfg.spacingMiles} mi · zoom {cfg.zoom}).
                </span>
                <span className="mt-1.5 block">
                  {eff.size * eff.size} points {spacingLabel(eff.spacingMiles)} apart cover {Math.round(gridSpanMiles(eff) * 100) / 100} × {Math.round(gridSpanMiles(eff) * 100) / 100} miles around your shop at zoom {eff.zoom} ({eff.size * eff.size} Google Maps checks at ${((cost.perKeywordUsd / cost.points) || 0).toFixed(4)}, {fmtMoney(cost.perKeywordUsd)} a scan, a few minutes). A scan only starts when you press the button
          {cadenceNow ? `, or ${GRID_CADENCE_LABEL[cadenceNow].toLowerCase()} for this keyword` : ""}. The zoom costs nothing; scans at a different zoom are not compared with each other. A point where Google lists fewer than 5 businesses is asked again a step wider (at most twice, down to zoom 10): {fmtMoney(gridScanCost(1, 20))} a point each time, added to that scan's cost (through the daily spend limit).
                </span>
              </InfoTip>
            </h3>
            <p className="text-xs text-muted-foreground">
              {eff.size}×{eff.size} · {eff.spacingMiles} mi apart · zoom {eff.zoom} · {ownNow ? "set for this keyword" : "the client’s default"} · {cadenceNow ? GRID_CADENCE_LABEL[cadenceNow].toLowerCase() : "scanned by hand only"} · {fmtMoney(cost.perKeywordUsd)} a scan
            </p>
          </div>
          <Button variant="outline" size="sm" aria-expanded={settingsOpen} onClick={() => setSettingsOpen((v) => !v)}>
            <SlidersHorizontal aria-hidden /> {settingsOpen ? "Hide settings" : "Edit settings"}
          </Button>
        </div>
        {settingsOpen && (
          <div className="space-y-3 border-t pt-3">
        <p className="text-xs text-muted-foreground">Only “{keyword}” changes. Every other keyword keeps its own settings.</p>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="Grid">
            <Select value={eff.size} className="w-full" onChange={(e) => changeOwn({ size: Number(e.target.value) as GridConfig["size"] })}>
              {GRID_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n} × {n}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Apart">
            <Select value={eff.spacingMiles} className="w-full" onChange={(e) => changeOwn({ spacingMiles: Number(e.target.value) })}>
              {[...new Map([...spacingOptions(), { miles: eff.spacingMiles, label: spacingLabel(eff.spacingMiles) }].map((o) => [o.miles, o])).values()].sort((a, b) => a.miles - b.miles).map((o) => (
                <option key={o.miles} value={o.miles}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          {/* How wide an area Google Maps answers for at each point. Too close (14) and Google lists only 1–3 businesses: thin
              answers. A town reads well at 12; a rural area, where shops are miles apart, needs 11 or 10. Free to change. */}
          <Field label="Zoom" help={ZOOM_CHOICES.find((c) => c.zoom === eff.zoom)?.help ?? "Set by a one-time scan or an older setting."}>
            <Select value={eff.zoom} className="w-full" onChange={(e) => changeOwn({ zoom: Number(e.target.value) })}>
              {[...ZOOM_CHOICES.map((c) => ({ zoom: c.zoom, label: c.label })), ...(ZOOM_CHOICES.some((c) => c.zoom === eff.zoom) ? [] : [{ zoom: eff.zoom, label: zoomLabel(eff.zoom) }])].map((o) => (
                <option key={o.zoom} value={o.zoom}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Scan this keyword on a schedule">
            <Select
              value={cadenceNow ?? ""}
              className="w-full"
              onChange={(e) => {
                const next = (e.target.value || null) as GridCadence | null;
                // More often costs more: it asks first. Less often, or off, saves at once.
                if (next && monthlyAt(next) > monthlyAt(cadenceNow) + 1e-9) setConfirm(next);
                else void saveCadence(keyword, next);
              }}
            >
              <option value="">Off (by hand only)</option>
              {GRID_CADENCES.map((c) => (
                <option key={c} value={c}>
                  {GRID_CADENCE_LABEL[c]} · about {fmtMoney(monthlyAt(c))} a month
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {/* The client's default: what keywords without settings of their own scan on. Changed only here, on purpose, never by the boxes above. */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-3 text-xs text-muted-foreground">
          <span>
            Client’s default (keywords you never set): {cfg.size}×{cfg.size} · {cfg.spacingMiles} mi · zoom {cfg.zoom}.
          </span>
          {ownNow && (
            <Button size="sm" variant="ghost" onClick={() => changeOwn(null)}>
              Use the default for “{keyword}”
            </Button>
          )}
          {(eff.size !== cfg.size || eff.spacingMiles !== cfg.spacingMiles || eff.zoom !== cfg.zoom) && (
            <Button size="sm" variant="outline" onClick={() => setDefaultAsk(true)}>
              Make {eff.size}×{eff.size} · {eff.spacingMiles} mi the default
            </Button>
          )}
        </div>
        {defaultAsk && (
          <Note
            tone="warning"
            actions={
              <>
                <Button
                  size="sm"
                  onClick={() => {
                    // The default takes this keyword's grid; this keyword then simply uses the default. Keywords with settings of their own keep them.
                    const g = withKeywordGrid(withClientGrid(project.mapGrid, { size: eff.size, spacingMiles: eff.spacingMiles, zoom: eff.zoom }), keyword, null);
                    void db.project.update(project.id, { mapGrid: g, updatedAt: Date.now() });
                    setDefaultAsk(false);
                  }}
                >
                  Yes, make it the default{scheduled.length ? ` · about ${fmtMoney(monthlyWithDefault())} a month, was ${fmtMoney(gridMonthlyCost(cfg, scheduled, ownGrids).usd)}` : ""}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setDefaultAsk(false)}>
                  Cancel
                </Button>
              </>
            }
          >
            Every keyword without settings of its own will scan at {eff.size}×{eff.size} · {eff.spacingMiles} mi · zoom {eff.zoom}
            {Object.keys(ownGrids ?? {}).filter((k) => k !== rosterKey(keyword)).length ? ` (${Object.keys(ownGrids ?? {}).filter((k) => k !== rosterKey(keyword)).length} with their own keep theirs)` : ""}.
          </Note>
        )}
        {ownAsk && (
          <Note
            tone="warning"
            actions={
              <>
                <Button size="sm" onClick={() => (void saveOwn(ownAsk.grid), setOwnAsk(null))}>
                  Yes, use it · about {fmtMoney(monthlyWithOwn(ownAsk.grid))} a month, was {fmtMoney(gridMonthlyCost(cfg, scheduled, ownGrids).usd)}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setOwnAsk(null)}>
                  Cancel
                </Button>
              </>
            }
          >
            “{keyword}” is scanned on a schedule: this grid costs more a scan.
          </Note>
        )}
        {/* The scan on the map may have been made with other settings: said plainly, never changed from here (a "Use these settings" button here
            copied the map's OLD scan into the settings and undid a 9×9 Kalraj had just picked, 2026-10-28). */}
        {detail && detail.scan.status !== "running" && (() => {
          const s = detail.scan;
          const sZoom = s.imported ? eff.zoom : s.zoom;
          if (s.size === eff.size && s.spacingMiles === eff.spacingMiles && sZoom === eff.zoom) return null;
          return (
            <Note tone="neutral">
              The scan on the map ({fmtDateTime(s.startedAt)}) was made at {scanLabel(s)}. “Scan now” will scan {eff.size}×{eff.size} · {eff.spacingMiles} mi · zoom {eff.zoom}.
            </Note>
          );
        })()}
        {confirm && (
          <Note
            tone="warning"
            actions={
              <>
                <Button size="sm" onClick={() => (void saveCadence(keyword, confirm), setConfirm(null))}>
                  Yes, switch it on · about {fmtMoney(monthlyAt(confirm))} a month, was {fmtMoney(monthlyAt(cadenceNow))}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>
                  Cancel
                </Button>
              </>
            }
          >
            Scan “{keyword}” {GRID_CADENCE_LABEL[confirm].toLowerCase()}?
          </Note>
        )}
          </div>
        )}
      </Card>

      {error && <Note tone="bad">That didn't work. {error}</Note>}
      {runningScan && <ScanProgress scan={runningScan} />}

      {scans === null ? (
        <TableFrame rows={0} loading>{null}</TableFrame>
      ) : !pickable.length && !runningScan ? (
        <EmptyState icon={MapPin} title={asideScans.length ? "Every scan is set aside" : kwNoResults ? NO_BUSINESSES_TEXT : "Not scanned yet"} description={asideScans.length ? `${asideScans.length} scan${asideScans.length === 1 ? " is" : "s are"} set aside (kept, never deleted). Press “Show set aside” above to see ${asideScans.length === 1 ? "it" : "them"} and bring ${asideScans.length === 1 ? "it" : "them"} back, or scan again.` : kwNoResults ? `${kwNoResults.text} ${kwNoResults.retryDue ? "The schedule tries it again on its next pass." : noResultsRetryText(kwNoResults.at)} “Scan now” asks again anyway.` : `A scan asks Google Maps for “${keyword}” from ${eff.size * eff.size} points around your shop and draws where you rank at each. It costs ${fmtMoney(cost.perKeywordUsd)} and takes a few minutes. Press “Scan now” above.`} />
      ) : !detail && detailFailed ? (
        <EmptyState icon={MapPin} title="This scan didn’t load" description={`${detailFailed} Pick another scan, or reload the page.`} />
      ) : !detail ? (
        <TableFrame rows={0} loading>{null}</TableFrame>
      ) : (
        <>
          {detail.scan.status === "running" && <Note tone="info">Showing the {detail.points.length} point{detail.points.length === 1 ? "" : "s"} answered so far. The numbers and the dots change as the rest come in.</Note>}
          {(() => {
            // Every point left out: a failed check, a thin answer (too few businesses to rank against, counted when the scan is read), or a point where
            // Google Maps listed no businesses at all (said as its own thing: it is an answer, not a failure).
            const out = detail.points.filter((p) => p.suspect);
            if (!out.length) return null;
            const empty = out.filter((p) => String(p.suspect) === NO_BUSINESSES_REASON).length;
            const thin = out.filter((p) => /thin answer/.test(String(p.suspect))).length;
            const bad = out.length - empty;
            return (
              <>
                {empty > 0 && (
                  <Note tone="info">
                    {NO_BUSINESSES_TEXT} at {empty} of {detail.points.length} points: Google Maps lists no businesses for this search from there, so there is nothing to rank against. Those points are greyed out and left out of the numbers.
                  </Note>
                )}
                {bad > 0 && (
                  <Note tone="warning">
                    {bad} of {detail.points.length} points had no usable answer{thin ? ` (${thin} of them a thin answer: Google listed too few businesses to rank against, even asked wider)` : ""}. Those points are marked “!” and left out of the numbers.
                    {thin > detail.points.length / 4 ? " Too many points are thin: try a wider Zoom in Scan settings (Wide area or Rural), then scan again." : ""}
                  </Note>
                )}
              </>
            );
          })()}
          {detail.scan.widening && detail.scan.widening.state !== "asking" && (
            <Note tone={detail.scan.widening.state === "stopped" ? "warning" : "info"}>
              <span className="font-medium">Asked again wider.</span> {wideningText(detail.scan.widening, detail.scan.zoom)}
              {detail.scan.widening.filled ? " Those points are marked with their zoom: point at one, or click it." : ""}
            </Note>
          )}
          <Section
            title="Your rank around the shop"
            description={`${showKey ? `${nameOf(showKey)}: where they rank, and where they beat you` : "Your rank at each point"} · scanned ${fmtDateTime(detail.scan.startedAt)} · ${scanLabel(detail.scan)}${changes ? ` · change since ${fmtDateTime(cmpDetail!.scan.startedAt)}` : ""}`}
            actions={
              <>
                {!imported && (
                  <div className="pb-2">
                    <CheckRow checked={showBiz} onChange={setShowBiz} label="Show businesses" />
                  </div>
                )}
                {!imported && (
                  <Field label="Show">
                    <Select value={view} onChange={(e) => (setViewKey(e.target.value), setPicked(null))} className="max-w-[14rem]">
                      <option value="you">You</option>
                      {leaders.filter((l) => l.key !== ownKey).slice(0, 12).map((l) => (
                        <option key={l.key} value={l.key}>
                          {l.name}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
              </>
            }
          >
            {imported && detail && (
              <Note tone="info">
                Imported from {importLabel(detail.scan).split(" · ")[0]}: {importLabel(detail.scan)}, scanned {fmtDateTime(detail.scan.startedAt)}. It is that tool’s grid, read once, so it never counts in a RankLens average or a change since the last scan.
                {detail.scan.printedAverageRank != null ? ` The tool printed an average map rank of ${detail.scan.printedAverageRank} (a point where you were not found counts as ${(detail.scan.depth ?? 20) + 1}: the same as “Average total rank” below).` : " The tool printed no average rank (you were not found on its grid)."}
              </Note>
            )}
            <StatGrid cols={4}>
              <Metric label="Average rank" value={showMetrics?.avgRank != null ? String(showMetrics.avgRank) : "—"} hint="where it was found (1 is best)" delta={d?.avgRank} since={sinceWords} good="lower" />
              <Metric label="Average total rank" value={showMetrics?.avgTotalRank != null ? String(showMetrics.avgTotalRank) : "—"} hint={`not found counts as ${(detail.scan.depth ?? 20) + 1}`} delta={d?.avgTotalRank} since={sinceWords} good="lower" />
              <Metric label="Share of top 3" value={showMetrics?.shareTop3 != null ? `${showMetrics.shareTop3}%` : "—"} hint="of the points, ranked 1–3" delta={d?.shareTop3} since={sinceWords} good="higher" unit=" pts" />
              <Metric label="Found at" value={showMetrics?.foundAt != null ? `${showMetrics.foundAt}%` : "—"} hint={`of the points, in the top ${detail.scan.depth ?? 20}`} delta={d?.foundAt} since={sinceWords} good="higher" unit=" pts" />
            </StatGrid>

            <div ref={mapRef} className="scroll-mt-4">
            <PinMap center={detail.scan.center} zoom={12} height={MAP_H.section} fitKey={`${detail.scan.id}|${showBiz && bizData ? "b" : ""}`} markers={markers} onPick={(id) => setPicked(id)} label={`Map grid for ${keyword}: your rank from each of ${points.length} points around the shop`} />
            </div>
            <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label="Colour key">
              {(
                [
                  [BAND_COLOR.top3, "1–3"],
                  [BAND_COLOR.top10, "4–10"],
                  [BAND_COLOR.top20, `11–${detail.scan.depth ?? 20}`],
                  [BAND_COLOR.none, `not in the top ${detail.scan.depth ?? 20}`],
                ] as const
              ).map(([c, t]) => (
                <li key={t} className="flex items-center gap-1">
                  <span className="inline-block h-3 w-3 rounded-full" style={{ background: c }} />
                  {t}
                </li>
              ))}
              <li className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded-full border-2 border-bad" />
                {showKey ? "they beat you here" : "the shop’s own point"}
              </li>
              <li className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded-full bg-bad" />
                <span className="font-medium text-foreground">You</span>: your shop’s pin
              </li>
              {showBiz && (
                <li className="flex items-center gap-1">
                  <span className="inline-block h-2.5 w-2.5 rotate-45 rounded-[2px] bg-foreground" />
                  a competitor’s location{bizData && bizData.businesses.some((b) => !b.you && !b.located) ? ` (${bizData.businesses.filter((b) => !b.you && !b.located).length} have no stored location)` : ""}
                </li>
              )}
            </ul>
            <Card className="min-h-12 p-4 text-sm" aria-live="polite">
              {pickedPoint ? (
                <>
                  <div className="text-xs text-muted-foreground">{offset(pickedPoint)}</div>
                  {pickedPoint.widenedZoom != null && !pickedPoint.suspect && <p className="text-xs text-muted-foreground">Asked again at zoom {pickedPoint.widenedZoom}: at zoom {detail.scan.zoom} Google listed too few businesses here.</p>}
                  {pickedPoint.suspect ? (
                    <p>{String(pickedPoint.suspect) === NO_BUSINESSES_REASON ? `${NO_BUSINESSES_TEXT}: Google Maps lists no businesses for this search from here. Left out of the numbers (there is nothing to rank against).` : `Left out of the numbers: ${pickedPoint.suspect}.`}</p>
                  ) : imported ? (
                    <p>{pickedPoint.rank == null ? `You were not found here (not in the top ${detail.scan.depth ?? 20}).` : `You were #${pickedPoint.rank} here.`} The tool did not give the other businesses at each point.</p>
                  ) : (
                    <>
                      <p className="text-xs font-medium">The top 10 from here</p>
                      <ol className="mt-1 space-y-0.5 text-sm">
                        {pickedPoint.top.slice(0, 10).map((k, i) =>
                          k ? (
                            <li key={`${k}-${i}`} className={cn("flex gap-2", pickedPoint.rank === i + 1 && "font-semibold text-good", showKey === k && "font-semibold")}>
                              <span className="w-7 shrink-0 tabular-nums text-muted-foreground">#{i + 1}</span>
                              <span className="min-w-0 [overflow-wrap:anywhere]">{pickedPoint.rank === i + 1 ? "you" : nameOf(k)}</span>
                            </li>
                          ) : null,
                        )}
                      </ol>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {pickedPoint.rank != null && pickedPoint.rank > 10 ? `You are #${pickedPoint.rank} here.` : pickedPoint.rank == null ? `You are not in the top ${detail.scan.depth ?? 20} here.` : ""}
                        {showKey && rankIn(pickedPoint.top, showKey) != null ? ` ${nameOf(showKey)} is #${rankIn(pickedPoint.top, showKey)}.` : ""}
                      </p>
                    </>
                  )}
                </>
              ) : (
                <p className="text-muted-foreground">Point at a dot for its rank, where it is and who is #1 there; tap or click it for the top 10 from that spot.</p>
              )}
            </Card>
          </Section>

          {imported ? (
            <Section title={`Competitors in ${importLabel(detail.scan).split(" · ")[0]}’s scan`} description="The tool’s own table for this keyword: each competitor’s average rank over its grid, and what it printed about them.">
              {wide ? (
                <TableFrame rows={topLeaders.length} density="twoLine" empty={{ icon: MapPin, title: "No competitors imported", description: "The tool’s competitor table was not imported with this scan." }}>
                  <DataTable<GridLeader> data={topLeaders} columns={importedCols} getRowId={(l) => l.key} searchText={(l) => l.name} searchPlaceholder="Search businesses…" exportName="ranklens-imported-grid-competitors" density="twoLine" />
                </TableFrame>
              ) : (
                <PhoneCards
                  rows={topLeaders}
                  getId={(l) => l.key}
                  title={(l) => <span className="block truncate font-medium">{l.name}</span>}
                  stats={(l) => [
                    { label: "Avg rank", value: l.avgRank != null ? String(l.avgRank) : "—" },
                    { label: "Reviews", value: l.reviews != null ? l.reviews.toLocaleString("en-US") : "—" },
                    { label: "Rating", value: l.rating != null ? String(l.rating) : "—" },
                  ]}
                />
              )}
            </Section>
          ) : (
          <Section title="Who owns the map" description={`Businesses by their share of the top 3 over the ${detail.metrics.points} points of this scan. Click one to see where they rank.`}>
            {wide ? (
              <TableFrame rows={topLeaders.length} density="twoLine" empty={{ icon: MapPin, title: "No businesses found", description: "No business showed up in the top 3 at any point." }}>
                <DataTable<GridLeader>
                  data={topLeaders}
                  columns={leaderCols}
                  getRowId={(l) => l.key}
                  searchText={(l) => l.name}
                  searchPlaceholder="Search businesses…"
                  exportName="ranklens-who-owns-the-map"
                  density="twoLine"
                  highlightRowId={showKey}
                  onRowClick={(l) => showBusiness(l.key)}
                />
              </TableFrame>
            ) : (
              <PhoneCards
                rows={topLeaders}
                getId={(l) => l.key}
                title={(l) => <span className="block truncate font-medium">{l.name}</span>}
                stats={(l) => [
                  { label: "Top 3", value: l.shareTop3 != null ? `${l.shareTop3}%` : "—" },
                  { label: "Found at", value: l.foundAt != null ? `${l.foundAt}%` : "—" },
                  { label: "Avg total rank", value: l.avgTotalRank != null ? String(l.avgTotalRank) : "—" },
                ]}
                onOpen={(l) => showBusiness(l.key)}
                openLabel="Show where they rank"
              />
            )}
          </Section>
          )}

          <ScanCompare projectId={projectId} scans={finished} onOpenTrend={() => trendRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })} />

          <div ref={trendRef} className="scroll-mt-4">
            <Section title="How it has moved" description="Every scan of this keyword. Click a dot to open that scan.">
              <Card className="space-y-3 p-4">
                <ScanTrend scans={finished} picked={sel} onPick={(id) => (pickScan(id), setPicked(null))} />
                <p className="text-xs text-muted-foreground">
                  {imported ? `Source: ${importLabel(detail.scan)}, ${points.length} points read, ${fmtDateTime(detail.scan.startedAt)}` : `Source: Google Maps checks from ${detail.scan.size * detail.scan.size} points, ${fmtDateTime(detail.scan.startedAt)}`}
                  {newest && newest.id !== detail.scan.id ? ` (the newest scan is ${fmtDateTime(newest.startedAt)})` : ""}. {imported ? "Imported: it cost nothing." : `Cost of this scan ${fmtMoney(detail.scan.costUsd)}${detail.scan.widening?.usd ? `, including ${fmtMoney(detail.scan.widening.usd)} asking thin points again wider` : ""}.`}
                </p>
              </Card>
            </Section>
          </div>

          {showAside && asideScans.length > 0 && <AsideList scans={asideScans} busy={asideBusy} onOpen={(id) => (pickScan(id), setPicked(null), window.scrollTo({ top: 0, behavior: "smooth" }))} onBringBack={(id) => void setAside(id, false)} />}
        </>
      )}
    </div>
  );
}
