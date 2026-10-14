// ---------------------------------------------------------------------------
// SERP Tracker → Tracking setup (docs/PROMPT-SERP-TRACKER-REDESIGN.md, part 1): one form, "Automatic tracking: choose what to collect
// and how often", for every paid switch of the page: the Google checks (frequency, depth), the map pack top 10 and the Local Finder
// (each its own frequency, or the same as the Google checks), the map grid (which keywords, how often, or one time now), and the
// monthly extras (keyword volumes, report screenshots).
//
// Nothing is saved until "Save settings". The footer shows this client's monthly total before → after, from the cost function each
// switch uses (lib/rank/trackingCost.ts); a save that raises any line asks a second click ("This adds about $X a month. Save?").
// Lowering or switching off saves at once. "One time now" on the grid is not a setting: it starts scans through the existing
// scanner, cost first and a second click. The server's daily DataForSEO limit is untouched.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Camera, CalendarClock, Grid3x3, Info, Loader2, MapPin, TrendingUp } from "lucide-react";
import { db, type Project, type TrackedKeyword } from "@/lib/db";
import { useAppState } from "@/store/appState";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CADENCE_LABEL, DEFAULT_RANK_SCHEDULE, OWN_CADENCES, normalizeSchedule, scheduleText, unschedulable, type OwnCadence, type RankCadence } from "@/lib/rank/schedule";
import { mapsMonthlyCost, normalizeMapsSchedule } from "@/lib/rank/mapsSchedule";
import { finderMonthlyCost, normalizeFinderSchedule } from "@/lib/rank/finderSchedule";
import { TRACKING_LINE_LABEL, trackingCostChange, trackingMonthlyCost, type TrackingSetup as Setup } from "@/lib/rank/trackingCost";
import { rosterKey } from "@/lib/rank/types";
import { SERP_DEPTHS, serpCheckCost } from "@/lib/serp/depth";
import { GRID_CADENCES, GRID_CADENCE_LABEL, gridMonthlyCost, gridSchedule, withGridSchedule, type GridCadence } from "@/lib/grid/schedule";
import { gridSpanMiles, normalizeGrid, scanCost } from "@/lib/grid/geometry";
import { gridStart } from "@/lib/grid/client";
import { confirmedHome } from "@/lib/serp/point";
import { monthlyVolumesCost, volumesCost } from "@/lib/volumes/volumes";
import { keywordVolumes, type VolumesResponse } from "@/lib/volumes/client";
import { MAX_SHOTS, monthlyShotsCost, normalizeReportShots } from "@/lib/shots/shots";
import { scheduleStatus, type ScheduleStatus } from "@/lib/market/client";
import { VolumesControl } from "@/views/rank/VolumesControl";
import { ShotsControl } from "@/views/rank/ShotsControl";

const GOOGLE_CADENCES: RankCadence[] = ["off", "daily", "weekly", "biweekly", "monthly", "custom"];
const DEPTHS = [10, 20, ...SERP_DEPTHS.filter((d) => d > 20)];
// Small sums keep their digits: three checks at top 20 are $0.0036, never "$0.00".
const money = (n: number) => (n > 0 && n < 0.01 ? `$${n.toFixed(4)}` : `$${n < 10 ? n.toFixed(2) : n.toFixed(0)}`);
const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60_000);
  return m < 60 ? `${Math.max(m, 1)} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type ListCadence = OwnCadence | "same";
type GridPick = GridCadence | "once";

interface Draft {
  cadence: RankCadence;
  everyDays: number;
  depth: number;
  maps: boolean;
  mapsCadence: ListCadence;
  finder: boolean;
  finderCadence: ListCadence;
  /** rosterKey → cadence: the keywords the grid scans on a schedule. */
  grid: Record<string, GridCadence>;
  volumes: boolean;
  shots: boolean;
  shotsMax: number;
}

function draftOf(p: Project): Draft {
  const r = p.rankSchedule;
  const grid: Record<string, GridCadence> = {};
  for (const g of gridSchedule(p.mapGrid)) grid[rosterKey(g.keyword)] = g.cadence;
  return {
    cadence: r?.cadence ?? "off",
    everyDays: r?.everyDays ?? 3,
    depth: r?.depth ?? DEFAULT_RANK_SCHEDULE.depth ?? 20,
    maps: !!p.mapsSchedule?.on,
    mapsCadence: normalizeMapsSchedule(p.mapsSchedule).cadence ?? "same",
    finder: !!p.finderSchedule?.on,
    finderCadence: normalizeFinderSchedule(p.finderSchedule).cadence ?? "same",
    grid,
    volumes: !!p.keywordVolumes?.on,
    shots: !!p.reportShots?.on,
    shotsMax: normalizeReportShots(p.reportShots).max ?? 6,
  };
}

/** The draft with the parts that mean nothing left out (an off schedule's depth, a custom gap when not custom), so two drafts compare. */
const canonGoogle = (d: Draft) => (d.cadence === "off" ? "off" : `${d.cadence}|${d.cadence === "custom" ? d.everyDays : ""}|${d.depth}`);
const canonGrid = (d: Draft) => JSON.stringify(Object.entries(d.grid).sort(([a], [b]) => a.localeCompare(b)));
const canonShots = (d: Draft) => (d.shots ? `on|${d.shotsMax}` : "off");

/** What the draft would write, part by part: only the parts that changed are in `patch`. */
function applyDraft(p: Project, d: Draft, saved: Draft, labelOf: (key: string) => string): { patch: Partial<Project>; invalid: string | null } {
  const patch: Partial<Project> = {};
  let invalid: string | null = null;
  if (canonGoogle(d) !== canonGoogle(saved)) {
    try {
      patch.rankSchedule = normalizeSchedule({ cadence: d.cadence, everyDays: d.everyDays, depth: d.depth, device: p.rankSchedule?.device });
    } catch (e) {
      invalid = e instanceof Error ? e.message : String(e);
    }
  }
  if (d.maps !== saved.maps || d.mapsCadence !== saved.mapsCadence)
    patch.mapsSchedule = normalizeMapsSchedule({ ...p.mapsSchedule, on: d.maps, cadence: d.mapsCadence === "same" ? undefined : d.mapsCadence });
  if (d.finder !== saved.finder || d.finderCadence !== saved.finderCadence)
    patch.finderSchedule = normalizeFinderSchedule({ ...p.finderSchedule, on: d.finder, cadence: d.finderCadence === "same" ? undefined : d.finderCadence });
  if (canonGrid(d) !== canonGrid(saved)) patch.mapGrid = withGridSchedule(p.mapGrid, Object.entries(d.grid).map(([k, cadence]) => ({ keyword: labelOf(k), cadence })));
  if (d.volumes !== saved.volumes) patch.keywordVolumes = d.volumes ? { on: true, since: Date.now() } : { on: false };
  if (canonShots(d) !== canonShots(saved)) patch.reportShots = d.shots ? { on: true, max: d.shotsMax, since: p.reportShots?.on ? p.reportShots.since ?? Date.now() : Date.now() } : { on: false, max: d.shotsMax };
  return { patch, invalid };
}

/** A row's ⓘ: one or two plain sentences, shown on a click (a tooltip can't be read on a phone). */
function InfoNote({ id, children }: { id: string; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" className="inline-flex h-5 w-5 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-expanded={open} aria-controls={id} aria-label="What is this?" onClick={() => setOpen((v) => !v)}>
        <Info className="h-3.5 w-3.5" aria-hidden />
      </button>
      {open && (
        <span id={id} role="note" className="basis-full text-xs text-muted-foreground">
          {children}
        </span>
      )}
    </>
  );
}

function Block({ icon: Icon, title, children }: { icon: React.ComponentType<{ className?: string }>; title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 border-t px-4 py-4 sm:px-5" aria-label={title}>
      <h3 className="flex items-center gap-1.5 text-sm font-semibold">
        <Icon className="h-4 w-4 text-muted-foreground" aria-hidden /> {title}
      </h3>
      {children}
    </section>
  );
}

const selectClass = "h-8 max-w-full rounded-md border bg-background px-2 text-sm text-foreground disabled:opacity-60";

export function TrackingSetup({ projectId, onChanged }: { projectId: string; onChanged?: () => void }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const tracked = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).filter((k) => k.status === "active").toArray(), [projectId]);
  const { setView, setScreenTab, registerNavGuard } = useAppState();
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [confirming, setConfirming] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<ScheduleStatus | null>(null);
  const [volumes, setVolumes] = React.useState<VolumesResponse | null>(null);
  const [tick, setTick] = React.useState(0);
  // Grid keywords ticked for "One time now": an action, not a setting.
  const [once, setOnce] = React.useState<Set<string>>(new Set());
  const [confirmScan, setConfirmScan] = React.useState(false);
  const [scanNote, setScanNote] = React.useState<string | null>(null);

  React.useEffect(() => {
    void scheduleStatus().then(setStatus, () => setStatus(null));
  }, [projectId, tick]);
  React.useEffect(() => {
    let live = true;
    keywordVolumes(projectId).then(
      (v) => live && setVolumes(v),
      () => live && setVolumes(null),
    );
    return () => {
      live = false;
    };
  }, [projectId, tick, project?.keywordVolumes?.on]);

  const saved = React.useMemo(() => (project ? draftOf(project) : null), [project]);
  const d = draft ?? saved;
  const keywords: TrackedKeyword[] = React.useMemo(() => [...(tracked ?? [])].sort((a, b) => (a.tier === "money" ? 0 : 1) - (b.tier === "money" ? 0 : 1) || a.query.localeCompare(b.query)), [tracked]);
  // The grid's keywords: the tracked ones, and any still on the schedule that is no longer tracked (so it can be taken off).
  const gridRows = React.useMemo(() => {
    const rows = keywords.map((k) => ({ key: rosterKey(k.query), label: k.query, tracked: true }));
    for (const g of project ? gridSchedule(project.mapGrid) : []) if (!rows.some((r) => r.key === rosterKey(g.keyword))) rows.push({ key: rosterKey(g.keyword), label: g.keyword, tracked: false });
    return rows;
  }, [keywords, project]);
  const labelOf = React.useCallback((key: string) => gridRows.find((r) => r.key === key)?.label ?? key, [gridRows]);

  const applied = project && d && saved ? applyDraft(project, d, saved, labelOf) : null;
  const dirty = !!applied && Object.keys(applied.patch).length > 0;
  React.useEffect(() => {
    if (!dirty) return;
    return registerNavGuard(() => window.confirm("You have unsaved tracking settings. Leave without saving?"));
  }, [dirty, registerNavGuard]);

  if (!project || !tracked || !d || !saved || !applied) return <p className="p-4 text-sm text-muted-foreground">Reading the tracking settings…</p>;

  const set = (patch: Partial<Draft>) => {
    setDraft({ ...d, ...patch });
    setConfirming(false);
    setNote(null);
    setError(null);
  };
  const after: Setup = { ...project, ...applied.patch };
  const change = trackingCostChange(project, after, keywords);
  const lines = trackingMonthlyCost(after, keywords).lines;
  const ready = keywords.filter((k) => !unschedulable(k)).length;
  const missing = keywords.length - ready;
  const googleOn = d.cadence !== "off";
  const home = confirmedHome(project);
  const cfg = normalizeGrid(project.mapGrid);
  const perScan = scanCost(cfg, 1).perKeywordUsd;
  const gridList = Object.entries(d.grid).map(([k, cadence]) => ({ keyword: labelOf(k), cadence }));
  const gridCost = gridMonthlyCost(cfg, gridList);
  // What each switch would cost if it were included (the row shows it either way).
  const mapsIf = mapsMonthlyCost({ ...after, mapsSchedule: { ...normalizeMapsSchedule(after.mapsSchedule), on: true } }, keywords);
  const finderIf = finderMonthlyCost({ ...after, finderSchedule: { ...normalizeFinderSchedule(after.finderSchedule), on: true } }, keywords);
  const volIf = monthlyVolumesCost(keywords);
  const shotsIf = monthlyShotsCost({ on: true, max: d.shotsMax }, keywords.length);

  async function save() {
    if (!project || !applied || applied.invalid || !dirty) return;
    if (change.raised.length && !confirming) {
      setConfirming(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await db.project.update(project.id, { ...applied.patch, updatedAt: Date.now() });
      setDraft(null);
      setConfirming(false);
      setNote("Saved. The server picks it up within a few minutes.");
      setTick((n) => n + 1);
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  async function scanOnce() {
    if (!project || !once.size) return;
    if (!confirmScan) {
      setConfirmScan(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const kws = [...once].map(labelOf);
      const r = await gridStart(project.id, kws, { size: cfg.size, spacingMiles: cfg.spacingMiles, zoom: cfg.zoom });
      setScanNote(`Started ${plural(r.started.length, "scan")} (${money(r.costUsd)}). Each takes a few minutes: the maps are on Local → Map grid.`);
      setOnce(new Set());
      setConfirmScan(false);
    } catch (e) {
      setError(/pin first/i.test(String(e)) ? "The server hasn't received the confirmed pin yet: try again in a few seconds." : e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  const pickGrid = (key: string, pick: GridPick | null) => {
    const grid = { ...d.grid };
    const next = new Set(once);
    delete grid[key];
    next.delete(key);
    if (pick === "once") next.add(key);
    else if (pick) grid[key] = pick;
    setOnce(next);
    setConfirmScan(false);
    set({ grid });
  };
  const raisedNames = change.raised.map((r) => TRACKING_LINE_LABEL[r.line]).join(", ");

  return (
    <div className="min-w-0 rounded-xl border bg-card shadow-soft">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 sm:px-5">
        <h2 className="text-base font-semibold">Automatic tracking: choose what to collect and how often</h2>
        <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">Saved · {scheduleText(project.rankSchedule)}</span>
      </div>

      {/* ---- Google rankings ---- */}
      <Block icon={CalendarClock} title="Google rankings">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-0.5 text-xs text-muted-foreground">
            Check frequency
            <select value={d.cadence} onChange={(e) => set({ cadence: e.target.value as RankCadence })} className={selectClass}>
              {GOOGLE_CADENCES.map((c) => (
                <option key={c} value={c}>
                  {c === "custom" ? "Custom (every N days)" : CADENCE_LABEL[c]}
                </option>
              ))}
            </select>
          </label>
          {d.cadence === "custom" && (
            <label className="flex flex-col gap-0.5 text-xs text-muted-foreground">
              Every how many days
              <input type="number" min={1} max={90} value={d.everyDays} onChange={(e) => set({ everyDays: Number(e.target.value) })} className={cn(selectClass, "w-20")} />
            </label>
          )}
          <label className="flex flex-col gap-0.5 text-xs text-muted-foreground">
            Search depth
            <select value={d.depth} disabled={!googleOn} onChange={(e) => set({ depth: Number(e.target.value) })} className={selectClass}>
              {DEPTHS.map((n) => (
                <option key={n} value={n}>
                  Top {n} ({money(serpCheckCost(n))} a check)
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-1 pb-1 text-xs text-muted-foreground">
            {googleOn ? <>about <strong className="text-foreground">{money(lines.google)}</strong> a month</> : "nothing checked or spent"}
            <InfoNote id="info-google">A real Google search for each keyword from its city (or the shop's pin), reading the top {d.depth} results: where the client stood at that moment. {money(serpCheckCost(d.depth))} a keyword a check.</InfoNote>
          </div>
        </div>
        <p className={cn("text-xs", missing ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>
          {plural(ready, "keyword")} ready{missing ? ` · ${missing} missing a location (skipped by every automatic check: set it in the keyword's panel)` : ""}.
        </p>
        {applied.invalid && <p className="text-xs text-rose-600">{applied.invalid}</p>}
        {(status?.lastRunAt || (status && !status.dataforseo)) && (
          <p className="text-xs text-muted-foreground">
            {status?.lastRunAt ? `The server's last run: ${ago(status.lastRunAt)}${status.lastError ? ` (${status.lastError.message})` : ""}.` : ""}
            {status && !status.dataforseo && !/DataForSEO key/.test(status.lastError?.message ?? "") ? " This server has no DataForSEO key." : ""}
          </p>
        )}
      </Block>

      {/* ---- Local visibility ---- */}
      <Block icon={MapPin} title="Local visibility">
        {(
          [
            {
              id: "maps",
              label: "Google Maps rank",
              on: d.maps,
              cadence: d.mapsCadence,
              cost: lines.maps,
              ifOn: mapsIf,
              info: <>Reads Google Maps 100 deep from the keyword's city or the shop: the shop's own Maps position (1–100) and the top 10 businesses. {money(mapsIf.perCheck)} a check.</>,
              setOn: (v: boolean) => set({ maps: v }),
              setCadence: (v: ListCadence) => set({ mapsCadence: v }),
            },
            {
              id: "finder",
              label: "More businesses rank",
              on: d.finder,
              cadence: d.finderCadence,
              cost: lines.finder,
              ifOn: finderIf,
              info: <>The list behind the “More businesses” button under Google's 3-pack, read {normalizeFinderSchedule(project.finderSchedule).depth} deep; its order differs from the map's. {money(finderIf.perCheck)} a check.</>,
              setOn: (v: boolean) => set({ finder: v }),
              setCadence: (v: ListCadence) => set({ finderCadence: v }),
            },
          ] as const
        ).map((row) => (
          <div key={row.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <label className="flex min-w-[13rem] items-center gap-2 text-sm font-medium">
              <input type="checkbox" className="h-4 w-4" checked={row.on} onChange={(e) => row.setOn(e.target.checked)} aria-label={`Include ${row.label}`} />
              {row.label}
            </label>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              Frequency
              <select value={row.cadence} disabled={!row.on} onChange={(e) => row.setCadence(e.target.value as ListCadence)} className={selectClass} aria-label={`${row.label}: how often`}>
                <option value="same">Same as Google checks</option>
                {OWN_CADENCES.map((c) => (
                  <option key={c} value={c}>
                    {CADENCE_LABEL[c]}
                  </option>
                ))}
              </select>
            </label>
            <span className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
              {row.on ? (
                <>
                  about <strong className="text-foreground">{money(row.cost)}</strong> a month
                </>
              ) : (
                `off · about ${money(row.ifOn.usd)} a month if included`
              )}
              <InfoNote id={`info-${row.id}`}>{row.info}</InfoNote>
            </span>
            {row.on && row.cadence === "same" && !googleOn && (
              <p className="basis-full text-xs text-amber-700 dark:text-amber-400">The Google checks are off, so this runs nothing: choose a frequency of its own, or switch the Google checks on.</p>
            )}
          </div>
        ))}
        <p className="text-xs text-muted-foreground">A frequency of its own runs whether the Google checks are on or not. Either way a keyword needs a location.</p>
      </Block>

      {/* ---- Map grid ---- */}
      <Block icon={Grid3x3} title="Map grid">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>
            {cfg.size} × {cfg.size} grid, {cfg.spacingMiles} mile{cfg.spacingMiles === 1 ? "" : "s"} apart ({gridSpanMiles(cfg)} × {gridSpanMiles(cfg)} miles around the shop): <strong className="text-foreground">{money(perScan)}</strong> a keyword a scan.
          </span>
          <button type="button" className="underline" onClick={() => setView("local") && setScreenTab("grid")}>
            Size and the maps: Local → Map grid
          </button>
          <InfoNote id="info-grid">One Google Maps check from every point of a square around the shop's pin, so you see where the shop ranks across the area, point by point.</InfoNote>
        </div>
        {!home && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
            The grid is centered on the shop's confirmed pin, and it isn't confirmed yet: nothing can be scanned.
            <Button size="sm" variant="outline" onClick={() => setView("client") && setScreenTab("location")}>
              Open Client → Location
            </Button>
          </div>
        )}
        {gridRows.length === 0 ? (
          <p className="text-xs text-muted-foreground">No tracked keywords yet.</p>
        ) : (
          <ul className="grid gap-1.5 sm:grid-cols-2" aria-label="Keywords for the map grid">
            {gridRows.map((r) => {
              const pick: GridPick | null = d.grid[r.key] ?? (once.has(r.key) ? "once" : null);
              const canAdd = !!home && r.tracked;
              return (
                <li key={r.key} className="flex min-w-0 flex-wrap items-center gap-2">
                  <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                    <input type="checkbox" className="h-4 w-4 shrink-0" checked={!!pick} disabled={!pick && !canAdd} onChange={(e) => pickGrid(r.key, e.target.checked ? "once" : null)} aria-label={`Scan ${r.label} on the map grid`} />
                    <span className="min-w-0 truncate" title={r.label}>
                      {r.label}
                      {!r.tracked && <span className="text-xs text-muted-foreground"> (no longer tracked)</span>}
                    </span>
                  </label>
                  {pick && (
                    <select value={pick} onChange={(e) => pickGrid(r.key, e.target.value as GridPick)} className={selectClass} aria-label={`${r.label}: how often on the map grid`}>
                      <option value="once" disabled={!canAdd}>
                        One time now
                      </option>
                      {GRID_CADENCES.map((c) => (
                        <option key={c} value={c}>
                          {GRID_CADENCE_LABEL[c]}
                        </option>
                      ))}
                    </select>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {gridList.length ? (
            <span>
              {plural(gridList.length, "keyword")} on a schedule: about <strong className="text-foreground">{money(gridCost.usd)}</strong> a month.
            </span>
          ) : (
            <span>No keyword is scanned on a schedule.</span>
          )}
          {once.size > 0 &&
            (confirmScan ? (
              <>
                <Button size="sm" disabled={busy} onClick={() => void scanOnce()}>
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />} Yes, scan {plural(once.size, "keyword")} for {money(scanCost(cfg, once.size).usd)}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmScan(false)}>
                  Cancel
                </Button>
              </>
            ) : (
              <Button size="sm" variant="outline" disabled={busy || !home} onClick={() => void scanOnce()}>
                Scan {plural(once.size, "keyword")} now · {money(scanCost(cfg, once.size).usd)}
              </Button>
            ))}
        </div>
        {once.size > 0 && <p className="text-xs text-muted-foreground">“One time now” isn't saved: it scans once when you press the button.</p>}
        {scanNote && <p className="text-xs text-emerald-700 dark:text-emerald-300">{scanNote}</p>}
      </Block>

      {/* ---- Monthly extras ---- */}
      <Block icon={TrendingUp} title="Monthly extras">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <label className="flex min-w-[13rem] items-center gap-2 text-sm font-medium">
              <input type="checkbox" className="h-4 w-4" checked={d.volumes} onChange={(e) => set({ volumes: e.target.checked })} aria-label="Include keyword volumes" />
              Keyword volumes
            </label>
            <span className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
              {d.volumes ? (
                <>
                  about <strong className="text-foreground">{money(lines.volumes)}</strong> a month ({plural(volIf.places, "city", "cities")})
                </>
              ) : (
                `off · about ${money(volIf.usd)} a month if included`
              )}
              <InfoNote id="info-volumes">Google Ads monthly searches for each keyword in its own city, and what #1 is worth, at {money(volumesCost(1))} a city a month. The numbers come in 1–3 hours after asking.</InfoNote>
            </span>
          </div>
          {saved.volumes && d.volumes && <VolumesControl project={project} data={volumes} onChanged={() => setTick((n) => n + 1)} compact />}
        </div>
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <label className="flex min-w-[13rem] items-center gap-2 text-sm font-medium">
              <input type="checkbox" className="h-4 w-4" checked={d.shots} onChange={(e) => set({ shots: e.target.checked })} aria-label="Include report screenshots" />
              <Camera className="h-3.5 w-3.5 text-muted-foreground" aria-hidden /> Report screenshots
            </label>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              up to
              <input type="number" min={1} max={MAX_SHOTS} value={d.shotsMax} disabled={!d.shots} onChange={(e) => set({ shotsMax: Math.min(MAX_SHOTS, Math.max(1, Math.round(Number(e.target.value) || 1))) })} className={cn(selectClass, "w-16")} aria-label="Screenshots: up to how many keywords" />
              keywords
            </label>
            <span className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
              {d.shots ? (
                <>
                  about <strong className="text-foreground">{money(lines.shots)}</strong> a month, plus {money(shotsIf.perPicture)} for each new keyword's first picture
                </>
              ) : (
                `off · about ${money(shotsIf.usd)} a month if included, plus ${money(shotsIf.perPicture)} for each new keyword's first picture`
              )}
              <InfoNote id="info-shots">A picture of the Google results for the top keywords every 28 days, at {money(shotsIf.perPicture)} each, kept in file storage for the client report. Each keyword added while this is on also gets one picture after its first check: its “before” picture.</InfoNote>
            </span>
          </div>
          {saved.shots && d.shots && <ShotsControl project={project} keywords={keywords.length} onChanged={() => setTick((n) => n + 1)} compact />}
        </div>
      </Block>

      {/* ---- Footer: unsaved, the monthly total before → after, save ---- */}
      {/* On a phone the bar stays put only while there is something to save: otherwise it would cover a quarter of the screen. */}
      <div className={cn("bottom-0 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-b-xl border-t bg-card/95 px-4 py-3 backdrop-blur sm:sticky sm:px-5", dirty && "sticky")}>
        {dirty ? (
          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900 dark:bg-amber-500/20 dark:text-amber-200">Unsaved changes</span>
        ) : (
          <span className="text-xs text-muted-foreground">No unsaved changes.</span>
        )}
        <span className="text-sm">
          Monthly total for this client:{" "}
          {dirty ? (
            <>
              <strong className="tabular-nums">{money(change.before)}</strong> → <strong className="tabular-nums">{money(change.after)}</strong>
            </>
          ) : (
            <strong className="tabular-nums">{money(change.before)}</strong>
          )}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {confirming ? (
            <>
              <span className="text-sm" role="alert">
                {change.delta > 0 ? `This adds about ${money(change.delta)} a month. Save?` : `This switches on or raises ${raisedNames}; the total still goes to ${money(change.after)} a month. Save?`}
              </span>
              <Button size="sm" disabled={busy} onClick={() => void save()}>
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />} Yes, save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
                Cancel
              </Button>
            </>
          ) : (
            <>
              {dirty && (
                <Button size="sm" variant="ghost" onClick={() => (setDraft(null), setNote(null), setError(null))}>
                  Discard
                </Button>
              )}
              <Button size="sm" disabled={!dirty || busy || !!applied.invalid} onClick={() => void save()}>
                Save settings
              </Button>
            </>
          )}
        </div>
        {note && <p className="basis-full text-xs text-emerald-700 dark:text-emerald-300">{note}</p>}
        {error && (
          <p role="alert" className="basis-full text-xs text-rose-600">
            {error}
          </p>
        )}
        <p className="basis-full text-[11px] text-muted-foreground">Every check also stays inside the server's daily DataForSEO limit.</p>
      </div>
    </div>
  );
}
