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
import { Loader2, MapPin, RefreshCw } from "lucide-react";
import { db } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { EmptyState } from "@/components/EmptyState";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Combobox } from "@/components/ui/combobox";
import { Field, Select } from "@/components/ui/field";
import type { ComboOption } from "@/lib/ui/comboFilter";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { Toolbar } from "@/components/ui/toolbar";
import { PinMap, type PinMarker } from "@/components/PinMap";
import { gridKeywords, gridPlan, gridScan, gridScans, gridStart, type GridKeywordState, type GridLeader, type GridPlan, type GridScanDetail, type GridScanRow } from "@/lib/grid/client";
import { keywordOptions } from "@/lib/grid/keywordStatus";
import { GRID_SIZES, ZOOM_CHOICES, gridSpanMiles, savedGrid, scanCost, spacingLabel, spacingOptions, zoomLabel, type GridConfig } from "@/lib/grid/geometry";
import { importLabel, scanLabel } from "@/lib/grid/import";
import { GRID_CADENCES, GRID_CADENCE_LABEL, gridCadenceOf, gridMonthlyCost, gridSchedule, hasOwnGrid, keywordGridOf, withClientGrid, withGridSchedule, withKeywordGrid, type GridCadence } from "@/lib/grid/schedule";
import { BAND_COLOR, deltaOf, metricsOver, rankIn, sameGrid, wideningText, type GridMetrics, type ScanPoint } from "@/lib/grid/metrics";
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
import { ChartTooltipBox, FloatingTooltip } from "@/components/charts/ChartTooltip";
import { useChartPointer } from "@/components/charts/useChartPointer";
import { dateWords, nearestIndex, shareText, toViewX } from "@/lib/charts/chartMath";
import { whereFromShop } from "@/lib/grid/where";
import { Metric, gridMarkers } from "@/views/local/gridParts";
import { KeywordLink } from "@/views/keyword/KeywordLink";

/** A scan's name in lists: an imported one carries its tool, size and spacing ("BrightLocal · 9×9 · 2 mi"). */
const scanTag = (s: Pick<GridScanRow, "source" | "size" | "spacingMiles" | "imported">) => (s.imported ? importLabel(s) : null);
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
function Trend({ scans, metric, onPick, picked }: { scans: GridScanRow[]; metric: "shareTop3" | "avgTotalRank"; onPick?: (id: string) => void; picked?: string }) {
  // Interactive (docs/PROMPT-INTERACTIVE-CHARTS.md): hover, tap or the arrow keys give a scan's date and its number; a click (Enter, or a
  // second tap) shows that scan on the map.
  const pts = scans.filter((s) => s.metrics && (s.metrics[metric] != null)).slice().reverse();
  const vals = pts.map((s) => s.metrics![metric] as number);
  const xs = vals.map((_, i) => 8 + (i / Math.max(1, vals.length - 1)) * 284);
  const ptr = useChartPointer<SVGSVGElement>({
    count: pts.length,
    pick: (cx, _cy, el) => {
      const b = el.getBoundingClientRect();
      return nearestIndex(xs, toViewX(cx, b.left, b.width, 300));
    },
    onActivate: onPick ? (i) => onPick(pts[i].id) : undefined,
  });
  if (pts.length < 2) return <p className="text-xs text-muted-foreground">The trend shows from the second scan.</p>;
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || 1;
  const xy = vals.map((v, i) => [xs[i], metric === "shareTop3" ? 42 - ((v - lo) / span) * 34 : 8 + ((v - lo) / span) * 34]);
  // RankLens's own scans are one line; scans imported from another tool (another grid) are their own, dashed and hollow: never one line across both.
  const lines = [false, true].map((imp) => xy.filter((_, i) => !!pts[i].imported === imp).map(([x, y]) => `${x},${y}`).join(" ")).map((p, i) => ({ imp: i === 1, p }));
  const name = metric === "shareTop3" ? "Share of the top 3" : "Average total rank";
  const a = ptr.active;
  const anchor = (() => {
    if (a == null || !ptr.ref.current) return null;
    const b = ptr.ref.current.getBoundingClientRect();
    return { x: b.left + (xy[a][0] / 300) * b.width, y: b.top + (xy[a][1] / 50) * b.height };
  })();
  return (
    <figure>
      <svg
        ref={ptr.ref}
        tabIndex={0}
        {...ptr.handlers}
        viewBox="0 0 300 50"
        className="h-14 w-full max-w-sm touch-pan-y rounded outline-none focus-visible:ring-2 focus-visible:ring-ring"
        style={{ cursor: onPick ? "pointer" : undefined }}
        role="img"
        aria-label={`${name} over ${pts.length} scans, from ${vals[0]} to ${vals[vals.length - 1]}. Use the arrow keys to read each scan.`}
      >
        {a != null && <line x1={xy[a][0]} x2={xy[a][0]} y1={2} y2={48} stroke="currentColor" strokeOpacity="0.35" strokeDasharray="3 3" />}
        {lines.map((l) => l.p.includes(" ") && <polyline key={String(l.imp)} fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray={l.imp ? "4 3" : undefined} className={l.imp ? "text-muted-foreground" : "text-primary"} points={l.p} />)}
        {xy.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={a === i || pts[i].id === picked ? 4.5 : 3} className={pts[i].imported ? "fill-card stroke-muted-foreground" : "fill-primary"} strokeWidth={pts[i].imported ? 1.5 : 0} />
        ))}
      </svg>
      {a != null && (
        <FloatingTooltip anchor={anchor}>
          <ChartTooltipBox
            title={dateWords(pts[a].startedAt)}
            rows={[{ label: name, value: metric === "shareTop3" ? `${vals[a]}% of points` : String(vals[a]), swatchClass: pts[a].imported ? "bg-muted-foreground" : "bg-primary", strong: true, note: scanTag(pts[a]) ?? (pts[a].baseline ? "the baseline scan" : undefined) }]}
            footer={onPick ? (pts[a].id === picked ? "This scan is on the map." : "Click, Enter or tap again to show it on the map.") : undefined}
          />
        </FloatingTooltip>
      )}
      <figcaption className="text-xs text-muted-foreground">
        {name}, {fmtDate(pts[0].startedAt)} to {fmtDate(pts[pts.length - 1].startedAt)}
        {pts.some((x) => x.imported) ? ". Dashed, hollow dots are scans imported from another tool: a different grid, so a different line." : ""}
      </figcaption>
    </figure>
  );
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
  // A bigger grid raises the cost of every scheduled scan: it asks first (a size change while no keyword is on a schedule saves at once).
  const [sizeAsk, setSizeAsk] = React.useState<GridConfig["size"] | null>(null);
  // The same for one keyword's own grid: a bigger one on a schedule asks first.
  const [ownAsk, setOwnAsk] = React.useState<{ grid: Partial<GridConfig> | null } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [tick, setTick] = React.useState(0);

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
      .filter((s) => (s.scans > 0 || s.lastImportedAt) && !seen.has(rosterKey(s.keyword)))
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
  }, [projectId, !!home, (scans ?? []).filter((s) => s.status !== "running").length]);
  const kwOptions = React.useMemo(
    () => keywordOptions(kws, kwStates, scheduled, (ms) => fmtDate(ms).replace(/ \d{4}$/, ""), undefined, (q) => (scheduled.some((x) => rosterKey(x.keyword) === rosterKey(q)) || hasOwnGrid(project?.mapGrid, q) ? (({ size, spacingMiles }) => `${size}×${size}, ${spacingMiles} mi`)(keywordGridOf(project?.mapGrid, q)) : null)).flatMap((g) => g.options.map((o): ComboOption => ({ value: o.query, label: o.query, detail: o.detail, group: g.label }))),
    [kws, kwStates, scheduled, project?.mapGrid],
  );

  // The scans of this keyword; while one runs, look again every few seconds.
  React.useEffect(() => {
    if (!projectId || !keyword || !home) return;
    let alive = true;
    gridScans(projectId, rosterKey(keyword)).then(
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
  React.useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setTick((n) => n + 1), 5000);
    return () => clearInterval(t);
  }, [running]);

  const finished = React.useMemo(() => (scans ?? []).filter((s) => s.status === "done" || s.status === "partial"), [scans]);
  // When the scan that was running finishes, show it (the newest).
  const wasRunning = React.useRef(false);
  React.useEffect(() => {
    if (wasRunning.current && !running && finished[0]) setSel(finished[0].id);
    wasRunning.current = running;
  }, [running, finished]);
  // What the shown scan can be compared with: OLDER scans of the same grid only (sameGrid). Any scan used to be offered, so a newer
  // one flipped every arrow, and a different size or spacing matched points that are not the same place.
  const comparable = React.useMemo(() => {
    const shown = finished.find((s) => s.id === sel);
    return shown ? finished.filter((s) => s.id !== shown.id && s.startedAt < shown.startedAt && sameGrid(s, shown)) : [];
  }, [finished, sel]);
  React.useEffect(() => {
    setSel((cur) => (cur && finished.some((s) => s.id === cur) ? cur : finished[0]?.id ?? ""));
  }, [finished]);
  React.useEffect(() => {
    setCmp((cur) => (cur && comparable.some((s) => s.id === cur) ? cur : ""));
  }, [comparable]);
  // A running scan is shown as it fills in (each point is saved when its answer arrives); otherwise the chosen finished one.
  const shownId = runningScan?.id ?? sel;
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
    gridScan(projectId, shownId).then((d) => alive && setDetail(d), (e) => alive && setError(e instanceof Error ? e.message : String(e)));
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
  // The dots, rebuilt only when what they show changes (picking one must not redraw the map).
  const markers = React.useMemo<PinMarker[]>(() => gridMarkers(detail, cmpDetail, view === "you" ? null : view, { size: eff.size, spacingMiles: eff.spacingMiles }), [detail, cmpDetail, view, eff.size, eff.spacingMiles]);

  const wide = useMediaQuery(TABLE_MEDIA);
  const topLeaders = React.useMemo(() => (detail?.leaders ?? []).slice(0, detail?.scan.imported ? 12 : 8), [detail]);
  const leaderCols = React.useMemo(() => leaderColumns(detail, competitorMap), [detail, competitorMap]);
  const importedCols = React.useMemo(() => importedColumns(), []);

  /** The client's grid. A keyword with a grid of its own keeps it: it is made whole first (withClientGrid). */
  async function saveGrid(patch: Partial<GridConfig>) {
    if (!project) return;
    await db.project.update(project.id, { mapGrid: withClientGrid(project.mapGrid, patch), updatedAt: Date.now() });
  }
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
    } catch (e) {
      setError(/pin first/i.test(String(e)) ? "The server hasn't received the confirmed pin yet: try again in a few seconds." : e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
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
  const d = showMetrics && prevMetrics ? deltaOf(prevMetrics, showMetrics) : null;
  const changes = cmpDetail && detail && !showKey && sameGrid(cmpDetail.scan, detail.scan) ? true : null;

  // A scan imported from another tool: its own grid and a competitor table, no businesses per point.
  const imported = !!detail?.scan.imported;
  const pickedPoint = points.find((p) => `${p.row}:${p.col}` === picked) ?? null;
  const offset = (p: ScanPoint) => whereFromShop(p.row, p.col, scanSize, scanSpacing);
  const cadenceNow = gridCadenceOf(project.mapGrid, keyword);
  const monthlyAt = (c: GridCadence | null) => gridMonthlyCost(cfg, c ? [{ keyword, cadence: c }] : [], ownGrids).usd;
  /** What the schedule costs a month with the client's size changed: keywords with a grid of their own keep it. */
  const monthlyWithClientSize = (size: GridConfig["size"]) => {
    const g = withClientGrid(project.mapGrid, { size });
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
      <Toolbar
        className="items-end"
        left={
          <>
            <Field label="Keyword">
              {/* Search box: type to find a keyword among all of them. Grouped by where each keyword stands, each saying how often and when it was last scanned. */}
              <Combobox
                value={keyword}
                onChange={(q) => (setKeyword(q), setConfirm(null), setScans(null))}
                options={kwOptions}
                placeholder="Search keywords…"
                emptyText="No keyword matches."
                className="w-[min(24rem,calc(100vw-2rem))]"
              />
            </Field>
            <div className="pb-2 text-xs">
              <KeywordLink query={keyword}>Keyword page</KeywordLink>
            </div>
            {finished.length > 0 && (
              <Field label="Scan">
                <Select value={sel} onChange={(e) => setSel(e.target.value)}>
                  {finished.map((s) => (
                    <option key={s.id} value={s.id}>
                      {scanWhen(s, finished)}
                      {s.baseline ? " (baseline)" : ""} · {scanLabel(s)}
                      {s.widening?.filled ? ` · ${s.widening.filled} widened` : ""} · {s.metrics?.shareTop3 ?? "–"}% in the top 3
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {comparable.length > 0 && (
              <Field label="Compare with">
                <Select value={cmp} onChange={(e) => setCmp(e.target.value)}>
                  <option value="">Nothing</option>
                  {comparable.map((s) => (
                    <option key={s.id} value={s.id}>
                      {scanWhen(s, finished)}
                      {s.baseline ? " (baseline)" : ""} · {scanLabel(s)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </>
        }
        right={
          running ? (
            <Button disabled>
              <Loader2 className="animate-spin" aria-hidden /> Scanning…
            </Button>
          ) : (
            <ConfirmCost label="Scan now" cost={`about ${fmtMoney(cost.perKeywordUsd)}`} icon={<RefreshCw aria-hidden />} busy={busy} onConfirm={scanNow} />
          )
        }
      />

      <Card className="space-y-3 p-4" aria-label="Scan settings">
        <h3 className="text-sm font-semibold">Scan settings</h3>
        <p className="-mt-1 text-xs text-muted-foreground">Grid, Apart and Zoom are the client's grid: every keyword without a grid of its own scans on it. Changing them never changes a keyword that has its own.</p>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="Grid">
            <Select
              value={cfg.size}
              className="w-full"
              onChange={(e) => {
                const next = Number(e.target.value) as GridConfig["size"];
                setConfirm(null);
                if (scheduled.length > 0 && monthlyWithClientSize(next) > gridMonthlyCost(cfg, scheduled, ownGrids).usd + 1e-9) setSizeAsk(next);
                else void saveGrid({ size: next });
              }}
            >
              {GRID_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n} × {n}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Apart">
            <Select value={cfg.spacingMiles} className="w-full" onChange={(e) => (void saveGrid({ spacingMiles: Number(e.target.value) }), setConfirm(null))}>
              {[...new Map([...spacingOptions(), { miles: cfg.spacingMiles, label: spacingLabel(cfg.spacingMiles) }].map((o) => [o.miles, o])).values()].sort((a, b) => a.miles - b.miles).map((o) => (
                <option key={o.miles} value={o.miles}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          {/* How wide an area Google Maps answers for at each point. Too close (14) and Google lists only 1–3 businesses: thin
              answers. A town reads well at 12; a rural area, where shops are miles apart, needs 11 or 10. Free to change. */}
          <Field label="Zoom" help={ZOOM_CHOICES.find((c) => c.zoom === cfg.zoom)?.help ?? "Set by a one-time scan or an older setting."}>
            <Select value={cfg.zoom} className="w-full" onChange={(e) => (void saveGrid({ zoom: Number(e.target.value) }), setConfirm(null))}>
              {[...ZOOM_CHOICES.map((c) => ({ zoom: c.zoom, label: c.label })), ...(ZOOM_CHOICES.some((c) => c.zoom === cfg.zoom) ? [] : [{ zoom: cfg.zoom, label: zoomLabel(cfg.zoom) }])].map((o) => (
                <option key={o.zoom} value={o.zoom}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {/* This keyword: how often it is scanned, and whether it uses the client's grid or its own (a keyword that keeps a size while the client's changes, or a service that earned a wider one). */}
        <div className="grid gap-3 border-t pt-3 sm:grid-cols-2 xl:grid-cols-4">
          <Field label="This keyword’s grid" help={ownNow ? "Its own: the client's grid can change without moving it." : "The client's grid."}>
            <Select value={ownNow ? "own" : "client"} className="w-full" onChange={(e) => changeOwn(e.target.value === "own" ? {} : null)}>
              <option value="client">Use the client’s grid</option>
              <option value="own">Its own grid</option>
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
        {ownNow && (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Field label="Its grid">
              <Select value={eff.size} className="w-full" onChange={(e) => changeOwn({ size: Number(e.target.value) as GridConfig["size"] })}>
                {GRID_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n} × {n}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Its spacing">
              <Select value={eff.spacingMiles} className="w-full" onChange={(e) => changeOwn({ spacingMiles: Number(e.target.value) })}>
                {[...new Map([...spacingOptions(), { miles: eff.spacingMiles, label: spacingLabel(eff.spacingMiles) }].map((o) => [o.miles, o])).values()].sort((a, b) => a.miles - b.miles).map((o) => (
                  <option key={o.miles} value={o.miles}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Its zoom" help={ZOOM_CHOICES.find((c) => c.zoom === eff.zoom)?.help}>
              <Select value={eff.zoom} className="w-full" onChange={(e) => changeOwn({ zoom: Number(e.target.value) })}>
                {[...ZOOM_CHOICES.map((c) => ({ zoom: c.zoom, label: c.label })), ...(ZOOM_CHOICES.some((c) => c.zoom === eff.zoom) ? [] : [{ zoom: eff.zoom, label: zoomLabel(eff.zoom) }])].map((o) => (
                  <option key={o.zoom} value={o.zoom}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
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
        {/* The settings above are the client's, for the next scan; the scan on the map may have been made with others. Said, never
            changed on its own: "Use these settings" copies them (free; a bigger grid on a schedule still asks first). */}
        {detail && detail.scan.status !== "running" && (() => {
          const s = detail.scan;
          const sZoom = s.imported ? eff.zoom : s.zoom;
          if (s.size === eff.size && s.spacingMiles === eff.spacingMiles && sZoom === eff.zoom) return null;
          const bigger = scheduled.length > 0 && scanCost({ ...cfg, size: s.size as GridConfig["size"] }, 1).perKeywordUsd > scanCost(cfg, 1).perKeywordUsd;
          return (
            <Note
              tone="neutral"
              actions={
                <Button size="sm" variant="outline" onClick={() => {
                    // A keyword with a grid of its own takes them as its own (the client's grid stays).
                    if (ownNow) return changeOwn({ size: s.size as GridConfig["size"], spacingMiles: s.spacingMiles, ...(s.imported ? {} : { zoom: s.zoom }) });
                    // One write (each save reads the saved grid, so two would undo each other). A bigger grid on a schedule still asks first.
                    const rest = { spacingMiles: s.spacingMiles, ...(s.imported ? {} : { zoom: s.zoom }) };
                    if (bigger) {
                      void saveGrid(rest);
                      setSizeAsk(s.size as GridConfig["size"]);
                    } else void saveGrid({ ...rest, size: s.size as GridConfig["size"] });
                  }}
                >
                  Use these settings
                </Button>
              }
            >
              The scan on the map ({fmtDateTime(s.startedAt)}) was made at {scanLabel(s)}. “Scan now” uses {ownNow ? "this keyword’s own grid" : "the settings above"}: {eff.size}×{eff.size} · {eff.spacingMiles} mi · zoom {eff.zoom}.
            </Note>
          );
        })()}
        {/* A bigger grid or a more frequent schedule raises the monthly cost: the Select above is the first click, this is the second. */}
        {sizeAsk && (
          <Note
            tone="warning"
            actions={
              <>
                <Button size="sm" onClick={() => (void saveGrid({ size: sizeAsk }), setSizeAsk(null))}>
                  Yes, use {sizeAsk} × {sizeAsk} · about {fmtMoney(monthlyWithClientSize(sizeAsk))} a month, was {fmtMoney(gridMonthlyCost(cfg, scheduled, ownGrids).usd)}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSizeAsk(null)}>
                  Cancel
                </Button>
              </>
            }
          >
            {sizeAsk} × {sizeAsk} costs {fmtMoney(scanCost({ ...cfg, size: sizeAsk }, 1).perKeywordUsd)} a scan, and {scheduled.length} keyword{scheduled.length === 1 ? " is" : "s are"} scanned on a schedule{Object.keys(ownGrids ?? {}).length ? ` (${Object.keys(ownGrids ?? {}).length} with a grid of their own keep it)` : ""}.
          </Note>
        )}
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
        <p className="text-xs text-muted-foreground">
          {eff.size * eff.size} points {spacingLabel(eff.spacingMiles)} apart cover {Math.round(gridSpanMiles(eff) * 100) / 100} × {Math.round(gridSpanMiles(eff) * 100) / 100} miles around your shop at zoom {eff.zoom} ({eff.size * eff.size} Google Maps checks at ${((cost.perKeywordUsd / cost.points) || 0).toFixed(4)}, {fmtMoney(cost.perKeywordUsd)} a scan, a few minutes). A scan only starts when you press the button
          {cadenceNow ? `, or ${GRID_CADENCE_LABEL[cadenceNow].toLowerCase()} for this keyword` : ""}. The zoom costs nothing; scans at a different zoom are not compared with each other. A point where Google lists fewer than 5 businesses is asked again a step wider (at most twice, down to zoom 10): {fmtMoney(gridScanCost(1, 20))} a point each time, added to that scan's cost (through the daily spend limit). The same setting is on SERP Tracker → Tracking setup.
        </p>
      </Card>

      {error && <Note tone="bad">That didn't work. {error}</Note>}
      {runningScan && <ScanProgress scan={runningScan} />}

      {scans === null ? (
        <TableFrame rows={0} loading>{null}</TableFrame>
      ) : !finished.length && !runningScan ? (
        <EmptyState icon={MapPin} title="Not scanned yet" description={`A scan asks Google Maps for “${keyword}” from ${eff.size * eff.size} points around your shop and draws where you rank at each. It costs ${fmtMoney(cost.perKeywordUsd)} and takes a few minutes. Press “Scan now” above.`} />
      ) : !detail ? (
        <TableFrame rows={0} loading>{null}</TableFrame>
      ) : (
        <>
          {detail.scan.status === "running" && <Note tone="info">Showing the {detail.points.length} point{detail.points.length === 1 ? "" : "s"} answered so far. The numbers and the dots change as the rest come in.</Note>}
          {(() => {
            // Every point left out: a failed check, or a thin answer (too few businesses to rank against, counted when the scan is read).
            const out = detail.points.filter((p) => p.suspect);
            if (!out.length) return null;
            const thin = out.filter((p) => /thin answer/.test(String(p.suspect))).length;
            return (
              <Note tone="warning">
                {out.length} of {detail.points.length} points had no usable answer{thin ? ` (${thin} of them a thin answer: Google listed too few businesses to rank against, even asked wider)` : ""}. Those points are marked “!” and left out of the numbers.
                {thin > detail.points.length / 4 ? " Too many points are thin: try a wider Zoom in Scan settings (Wide area or Rural), then scan again." : ""}
              </Note>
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
              imported ? undefined : (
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
              )
            }
          >
            {imported && detail && (
              <Note tone="info">
                Imported from {importLabel(detail.scan).split(" · ")[0]}: {importLabel(detail.scan)}, scanned {fmtDateTime(detail.scan.startedAt)}. It is that tool’s grid, read once, so it never counts in a RankLens average or a change since the last scan.
                {detail.scan.printedAverageRank != null ? ` The tool printed an average map rank of ${detail.scan.printedAverageRank} (a point where you were not found counts as 21: the same as “Average total rank” below).` : " The tool printed no average rank (you were not found on its grid)."}
              </Note>
            )}
            <StatGrid cols={4}>
              <Metric label="Average rank" value={showMetrics?.avgRank != null ? String(showMetrics.avgRank) : "—"} hint="where it was found (1 is best)" delta={d?.avgRank} good="lower" />
              <Metric label="Average total rank" value={showMetrics?.avgTotalRank != null ? String(showMetrics.avgTotalRank) : "—"} hint="not found counts as 21" delta={d?.avgTotalRank} good="lower" />
              <Metric label="Share of top 3" value={showMetrics?.shareTop3 != null ? `${showMetrics.shareTop3}%` : "—"} hint="of the points, ranked 1–3" delta={d?.shareTop3} good="higher" unit=" pts" />
              <Metric label="Found at" value={showMetrics?.foundAt != null ? `${showMetrics.foundAt}%` : "—"} hint="of the points, in the top 20" delta={d?.foundAt} good="higher" unit=" pts" />
            </StatGrid>

            <PinMap center={detail.scan.center} zoom={12} height={MAP_H.section} fitKey={`${detail.scan.id}`} markers={markers} onPick={(id) => setPicked(id)} label={`Map grid for ${keyword}: your rank from each of ${points.length} points around the shop`} />
            <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label="Colour key">
              {(
                [
                  [BAND_COLOR.top3, "1–3"],
                  [BAND_COLOR.top10, "4–10"],
                  [BAND_COLOR.top20, "11–20"],
                  [BAND_COLOR.none, "not in the top 20"],
                ] as const
              ).map(([c, t]) => (
                <li key={t} className="flex items-center gap-1">
                  <span className="inline-block h-3 w-3 rounded-full" style={{ background: c }} />
                  {t}
                </li>
              ))}
              <li className="flex items-center gap-1">
                <span className="inline-block h-3 w-3 rounded-full border-2 border-bad" />
                the shop
              </li>
            </ul>
            <Card className="min-h-12 p-4 text-sm" aria-live="polite">
              {pickedPoint ? (
                <>
                  <div className="text-xs text-muted-foreground">{offset(pickedPoint)}</div>
                  {pickedPoint.widenedZoom != null && !pickedPoint.suspect && <p className="text-xs text-muted-foreground">Asked again at zoom {pickedPoint.widenedZoom}: at zoom {detail.scan.zoom} Google listed too few businesses here.</p>}
                  {pickedPoint.suspect ? (
                    <p>Left out of the numbers: {pickedPoint.suspect}.</p>
                  ) : imported ? (
                    <p>{pickedPoint.rank == null ? "You were not found here (not in the top 20)." : `You were #${pickedPoint.rank} here.`} The tool did not give the other businesses at each point.</p>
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
                        {pickedPoint.rank != null && pickedPoint.rank > 10 ? `You are #${pickedPoint.rank} here.` : pickedPoint.rank == null ? "You are not in the top 20 here." : ""}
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
                  onRowClick={(l) => setViewKey(l.key)}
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
                onOpen={(l) => setViewKey(l.key)}
                openLabel="Show where they rank"
              />
            )}
          </Section>
          )}

          <Section title="How it has moved">
            <Card className="space-y-3 p-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Trend scans={finished} metric="shareTop3" onPick={(id) => (setSel(id), setPicked(null))} picked={sel} />
                <Trend scans={finished} metric="avgTotalRank" onPick={(id) => (setSel(id), setPicked(null))} picked={sel} />
              </div>
              <p className="text-xs text-muted-foreground">
                {imported ? `Source: ${importLabel(detail.scan)}, ${points.length} points read, ${fmtDateTime(detail.scan.startedAt)}` : `Source: Google Maps checks from ${detail.scan.size * detail.scan.size} points, ${fmtDateTime(detail.scan.startedAt)}`}
                {newest && newest.id !== detail.scan.id ? ` (the newest scan is ${fmtDateTime(newest.startedAt)})` : ""}. {imported ? "Imported: it cost nothing." : `Cost of this scan ${fmtMoney(detail.scan.costUsd)}${detail.scan.widening?.usd ? `, including ${fmtMoney(detail.scan.widening.usd)} asking thin points again wider` : ""}.`}
              </p>
            </Card>
          </Section>
        </>
      )}
    </div>
  );
}
