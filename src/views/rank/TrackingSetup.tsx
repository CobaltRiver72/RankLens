// ---------------------------------------------------------------------------
// SERP Tracker → Tracking setup (docs/PROMPT-SERP-TRACKER-REDESIGN.md, part 1): one form, "Automatic tracking" (choose what to collect
// and how often), for every paid switch of the page: the SERP checks (frequency, depth), the map pack top 10 and the Local Finder
// (each its own frequency, or the same as the SERP checks), the map grid (which keywords, how often, or one time now), and the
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
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { Section } from "@/components/ui/section";
import { cn } from "@/lib/utils";
import { fmtAgo, fmtMoney } from "@/lib/ui/format";
import { CADENCE_LABEL, DEFAULT_RANK_SCHEDULE, DEVICE_CHOICES, DEVICE_LABEL, OWN_CADENCES, deviceChoiceOf, devicesOf, normalizeSchedule, scheduleText, unschedulable, type DeviceChoice, type OwnCadence, type RankCadence } from "@/lib/rank/schedule";
import { keywordState } from "@/lib/rank/keywordState";
import { autoDepthExtra, autoDepthOn } from "@/lib/rank/adaptiveDepth";
import { useScheduledKeys } from "@/components/KeywordStateChip";
import { useAiBoxKeys } from "@/components/useAiBoxKeys";
import { mapsMonthlyCost, normalizeMapsSchedule } from "@/lib/rank/mapsSchedule";
import { finderMonthlyCost, normalizeFinderSchedule } from "@/lib/rank/finderSchedule";
import { TRACKING_LINE_LABEL, trackingCostChange, trackingMonthlyCost, type TrackingSetup as Setup } from "@/lib/rank/trackingCost";
import { rosterKey } from "@/lib/rank/types";
import { SERP_DEPTHS, normalizeSerpDepth, serpCheckCost } from "@/lib/serp/depth";
import { GRID_CADENCES, GRID_CADENCE_LABEL, gridMonthlyCost, gridSchedule, hasOwnGrid, keywordGridOf, withGridSchedule, type GridCadence } from "@/lib/grid/schedule";
import { gridSpanMiles, savedGrid, scanCost } from "@/lib/grid/geometry";
import { gridStart } from "@/lib/grid/client";
import { confirmedHome } from "@/lib/serp/point";
import { monthlyVolumesCost, volumesCost } from "@/lib/volumes/volumes";
import { keywordVolumes, type VolumesResponse } from "@/lib/volumes/client";
import { MAX_SHOTS, monthlyShotsCost, normalizeReportShots } from "@/lib/shots/shots";
import { scheduleStatus, type ScheduleStatus } from "@/lib/market/client";
import { VolumesControl } from "@/views/rank/VolumesControl";
import { ShotsControl } from "@/views/rank/ShotsControl";
import { DeviceHint } from "@/views/ga4channels/DeviceSplit";

const GOOGLE_CADENCES: RankCadence[] = ["off", "daily", "weekly", "biweekly", "monthly", "custom"];
const DEPTHS = [10, 20, ...SERP_DEPTHS.filter((d) => d > 20)];
// Small sums keep their digits: three checks at top 20 are $0.0036, never "$0.00" (fmtMoney does that).
const money = fmtMoney;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type ListCadence = OwnCadence | "same";
type GridPick = GridCadence | "once";

interface Draft {
  cadence: RankCadence;
  everyDays: number;
  depth: number;
  /** What the client's keywords are checked on when a keyword has no device of its own: a computer, a phone, or both. */
  device: DeviceChoice;
  /** "Adjust depth automatically": a keyword's own depth follows its ranking (lib/rank/adaptiveDepth.ts). */
  autoDepth: boolean;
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
    device: r?.device ?? "desktop",
    autoDepth: autoDepthOn(r),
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
const canonGoogle = (d: Draft) => (d.cadence === "off" ? `off|${d.device}|${d.autoDepth}` : `${d.cadence}|${d.cadence === "custom" ? d.everyDays : ""}|${d.depth}|${d.device}|${d.autoDepth}`);
const canonGrid = (d: Draft) => JSON.stringify(Object.entries(d.grid).sort(([a], [b]) => a.localeCompare(b)));
const canonShots = (d: Draft) => (d.shots ? `on|${d.shotsMax}` : "off");

/** What the draft would write, part by part: only the parts that changed are in `patch`. */
function applyDraft(p: Project, d: Draft, saved: Draft, labelOf: (key: string) => string): { patch: Partial<Project>; invalid: string | null } {
  const patch: Partial<Project> = {};
  let invalid: string | null = null;
  if (canonGoogle(d) !== canonGoogle(saved)) {
    try {
      patch.rankSchedule = normalizeSchedule({ cadence: d.cadence, everyDays: d.everyDays, depth: d.depth, device: d.device, autoDepth: d.autoDepth });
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
      <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" aria-expanded={open} aria-controls={id} aria-label="What is this?" title="What is this?" onClick={() => setOpen((v) => !v)}>
        <Info aria-hidden />
      </Button>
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

export function TrackingSetup({ projectId, onChanged }: { projectId: string; onChanged?: () => void }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const tracked = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).filter((k) => k.status === "active").toArray(), [projectId]);
  // Every row of the client: the filed ones (on the list, not tracked) show their ready settings below, the retired ones are counted.
  const roster = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).toArray(), [projectId]);
  const scheduled = useScheduledKeys(projectId);
  // Computer checks of keywords that show a Google AI Overview ask for its text too (+$0.0006 each): in the totals below.
  const aiBox = useAiBoxKeys(projectId, roster);
  const { setView, setScreenTab, registerNavGuard } = useAppState();
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<ScheduleStatus | null>(null);
  const [volumes, setVolumes] = React.useState<VolumesResponse | null>(null);
  const [tick, setTick] = React.useState(0);
  // Grid keywords ticked for "One time now": an action, not a setting.
  const [once, setOnce] = React.useState<Set<string>>(new Set());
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

  // Which tracked keywords the schedule checks: ticked ones follow it, an unticked one is paused (its own cadence Off). "Tick all", then
  // Save, starts them all; a keyword with a cadence of its own keeps it when ticked.
  const savedOff = React.useMemo(() => new Set(keywords.filter((k) => k.schedule?.cadence === "off").map((k) => k.id)), [keywords]);
  const [offDraft, setOffDraft] = React.useState<Set<string> | null>(null);
  const off = offDraft ?? savedOff;
  const kwChanged = keywords.filter((k) => off.has(k.id) !== savedOff.has(k.id));
  const keywordsAfter: TrackedKeyword[] = React.useMemo(
    () => keywords.map((k) => (off.has(k.id) ? { ...k, schedule: { cadence: "off" as RankCadence } } : k.schedule?.cadence === "off" ? { ...k, schedule: undefined } : k)),
    [keywords, off],
  );

  const applied = project && d && saved ? applyDraft(project, d, saved, labelOf) : null;
  const dirty = !!applied && (Object.keys(applied.patch).length > 0 || kwChanged.length > 0);
  React.useEffect(() => {
    if (!dirty) return;
    return registerNavGuard(() => window.confirm("You have unsaved tracking settings. Leave without saving?"));
  }, [dirty, registerNavGuard]);

  if (!project || !tracked || !d || !saved || !applied) return <p className="p-4 text-sm text-muted-foreground">Reading the tracking settings…</p>;

  const set = (patch: Partial<Draft>) => {
    setDraft({ ...d, ...patch });
    setNote(null);
    setError(null);
  };
  const after: Setup = { ...project, ...applied.patch };
  const change = trackingCostChange(project, after, keywords, keywordsAfter, { aiBox });
  const lines = trackingMonthlyCost(after, keywordsAfter, { aiBox }).lines;
  const autoExtra = autoDepthExtra(after, keywordsAfter);
  const ready = keywords.filter((k) => !unschedulable(k)).length;
  const missing = keywords.length - ready;
  const googleOn = d.cadence !== "off";
  const home = confirmedHome(project);
  const cfg = savedGrid(project.mapGrid);
  const perScan = scanCost(cfg, 1).perKeywordUsd;
  const gridList = Object.entries(d.grid).map(([k, cadence]) => ({ keyword: labelOf(k), cadence }));
  const gridCost = gridMonthlyCost(cfg, gridList, project?.mapGrid?.keywordGrid);
  /** A keyword's own grid in words ("9×9 · 2 mi"), or null when it scans on the client's. */
  const ownWords = (key: string) => {
    const kw = labelOf(key);
    if (!hasOwnGrid(project?.mapGrid, kw)) return null;
    const g = keywordGridOf(project?.mapGrid, kw);
    return `${g.size}×${g.size} · ${g.spacingMiles} mi`;
  };
  // What each switch would cost if it were included (the row shows it either way).
  const mapsIf = mapsMonthlyCost({ ...after, mapsSchedule: { ...normalizeMapsSchedule(after.mapsSchedule), on: true } }, keywords);
  const finderIf = finderMonthlyCost({ ...after, finderSchedule: { ...normalizeFinderSchedule(after.finderSchedule), on: true } }, keywords);
  const volIf = monthlyVolumesCost(keywords);
  const shotsIf = monthlyShotsCost({ on: true, max: d.shotsMax }, keywords.length);

  async function save() {
    if (!project || !applied || applied.invalid || !dirty) return;
    setBusy(true);
    setError(null);
    try {
      const now = Date.now();
      if (Object.keys(applied.patch).length) await db.project.update(project.id, { ...applied.patch, updatedAt: now });
      // Ticked: follows the schedule (a paused one goes back to the client's cadence); unticked: paused.
      for (const k of kwChanged) await db.trackedKeyword.update(k.id, { schedule: off.has(k.id) ? { cadence: "off" } : undefined, updatedAt: now });
      setDraft(null);
      setOffDraft(null);
      setNote("Saved. The server picks it up within a few minutes.");
      setTick((n) => n + 1);
      onChanged?.();
    } catch {
      setError("Couldn't save the settings. Try again.");
    } finally {
      setBusy(false);
    }
  }
  async function scanOnce() {
    if (!project || !once.size) return;
    setBusy(true);
    setError(null);
    try {
      // One call per grid: a keyword with a grid of its own scans on it.
      const byGrid = new Map<string, { kws: string[]; g: ReturnType<typeof keywordGridOf> }>();
      for (const kw of [...once].map(labelOf)) {
        const g = keywordGridOf(project.mapGrid, kw);
        const k = `${g.size}|${g.spacingMiles}|${g.zoom}`;
        byGrid.set(k, { kws: [...(byGrid.get(k)?.kws ?? []), kw], g });
      }
      const r = { started: [] as { id: string; keyword: string }[], costUsd: 0 };
      for (const { kws, g } of byGrid.values()) {
        const one = await gridStart(project.id, kws, g);
        r.started.push(...one.started);
        r.costUsd += one.costUsd;
      }
      setScanNote(`Started ${plural(r.started.length, "scan")} (${money(r.costUsd)}). Each takes a few minutes: the maps are on GMB → Map grid.`);
      setOnce(new Set());
    } catch (e) {
      setError(/pin first/i.test(String(e)) ? "The server hasn't received the confirmed pin yet: try again in a few seconds." : "Couldn't start the scans. Try again.");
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
    set({ grid });
  };
  const raisedNames = change.raised.map((r) => TRACKING_LINE_LABEL[r.line]).join(", ");

  return (
    <div className="min-w-0 rounded-xl border bg-card shadow-soft">
      <div className="px-4 py-3 sm:px-5">
        <Section title="Automatic tracking" description="Choose what to collect and how often." actions={<Chip variant="neutral">Saved · {scheduleText(project.rankSchedule)}</Chip>} />
      </div>

      {/* ---- SERP rankings ---- */}
      <Block icon={CalendarClock} title="SERP rankings (Google results)">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Check frequency">
            <Select value={d.cadence} onChange={(e) => set({ cadence: e.target.value as RankCadence })}>
              {GOOGLE_CADENCES.map((c) => (
                <option key={c} value={c}>
                  {c === "custom" ? "Custom (every N days)" : CADENCE_LABEL[c]}
                </option>
              ))}
            </Select>
          </Field>
          {d.cadence === "custom" && (
            <Field label="Every how many days">
              <Input type="number" min={1} max={90} value={d.everyDays} onChange={(e) => set({ everyDays: Number(e.target.value) })} className="w-24" />
            </Field>
          )}
          <Field label="Search depth">
            <Select value={d.depth} disabled={!googleOn} onChange={(e) => set({ depth: Number(e.target.value) })}>
              {DEPTHS.map((n) => (
                <option key={n} value={n}>
                  Top {n} ({money(serpCheckCost(n))} a check)
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Check on">
            <Select value={d.device} onChange={(e) => set({ device: e.target.value as DeviceChoice })} aria-label="Check on a computer, a phone, or both">
              {DEVICE_CHOICES.map((c) => (
                <option key={c} value={c}>
                  {DEVICE_LABEL[c]}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex flex-wrap items-center gap-1 pb-2 text-xs text-muted-foreground">
            {googleOn ? <>about <span className="font-medium text-foreground">{money(lines.google)}</span> a month</> : "nothing checked or spent"}
            <InfoNote id="info-google">A real Google search for each keyword from its city (or the shop's pin), reading the top {d.depth} results: where the client stood at that moment. {money(serpCheckCost(d.depth))} a keyword a check{devicesOf(d.device).length > 1 ? ", on each device: Computer and phone is two checks a time, so twice the price. Google Maps rank and More businesses rank follow it" : ""}. A keyword can have its own device (open it → Location).</InfoNote>
          </div>
        </div>
        {googleOn && <DeviceHint projectId={projectId} device={d.device} />}
        <div className="space-y-1">
          <CheckRow checked={d.autoDepth} onChange={(v) => set({ autoDepth: v })} label={<span className="font-medium">Adjust depth automatically</span>} />
          <div className="flex flex-wrap items-center gap-1 pl-6 text-xs text-muted-foreground">
            {autoExtra.keywords > 0 ? (
              <>
                auto depth adds <span className="font-medium text-foreground">{money(autoExtra.usd)}</span> a month ({plural(autoExtra.keywords, "keyword")} read deeper than the client's top {d.depth})
              </>
            ) : d.autoDepth ? (
              "no keyword is read deeper than the client's depth by it now"
            ) : (
              "off: every keyword reads its own depth, or the client's"
            )}
            <InfoNote id="info-autodepth">After each Google check, a keyword found below the depth it reads (say #67 while it reads the top 20) is read deeper from then on: top 50 or 100, whichever leaves it room. When it climbs back and stays for two scheduled checks it steps back down, never below the client's depth. A keyword that drops out is looked for one step deeper; not found even at 100, it goes back to the client's depth. A depth you set by hand on a keyword is never changed. DataForSEO bills per 10 results, so a deeper keyword costs more every check.</InfoNote>
          </div>
        </div>
        <FiledKeywords project={project} setup={after} tracking={keywordsAfter} roster={roster ?? []} scheduled={scheduled} aiBox={aiBox} />
        <KeywordTicks
          keywords={keywords}
          off={off}
          disabled={!googleOn}
          onChange={(next) => {
            setOffDraft(next);
            setNote(null);
            setError(null);
          }}
        />
        <p className="text-xs text-muted-foreground">{plural(ready, "keyword")} ready.</p>
        {missing > 0 && <Note tone="warning">{plural(missing, "keyword")} missing a location, so every automatic check skips {missing === 1 ? "it" : "them"}. Set it in the keyword's panel.</Note>}
        {applied.invalid && <Note tone="bad">{applied.invalid}</Note>}
        {(status?.lastRunAt || (status && !status.dataforseo)) && (
          <p className="text-xs text-muted-foreground">
            {status?.lastRunAt ? `The server's last run: ${fmtAgo(status.lastRunAt)}${status.lastError ? ` (${status.lastError.message})` : ""}.` : ""}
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
          <div key={row.id} className="flex flex-wrap items-end gap-x-4 gap-y-2">
            <div className="min-w-[13rem] flex-1 space-y-1">
              <CheckRow checked={row.on} onChange={row.setOn} label={<span className="font-medium">{row.label}</span>} />
              <div className="flex flex-wrap items-center gap-1 pl-6 text-xs text-muted-foreground">
                {row.on ? (
                  <>
                    about <span className="font-medium text-foreground">{money(row.cost)}</span> a month
                  </>
                ) : (
                  `off · about ${money(row.ifOn.usd)} a month if included`
                )}
                <InfoNote id={`info-${row.id}`}>{row.info}</InfoNote>
              </div>
            </div>
            <Field label="How often" className="w-full sm:w-auto">
              <Select value={row.cadence} disabled={!row.on} onChange={(e) => row.setCadence(e.target.value as ListCadence)} aria-label={`${row.label}: how often`}>
                <option value="same">Same as SERP checks</option>
                {OWN_CADENCES.map((c) => (
                  <option key={c} value={c}>
                    {CADENCE_LABEL[c]}
                  </option>
                ))}
              </Select>
            </Field>
            {row.on && row.cadence === "same" && !googleOn && (
              <Note tone="warning" className="basis-full">
                The SERP checks are off, so this runs nothing: choose a frequency of its own, or switch the SERP checks on.
              </Note>
            )}
          </div>
        ))}
        <p className="text-xs text-muted-foreground">A frequency of its own runs whether the SERP checks are on or not. Either way a keyword needs a location.</p>
      </Block>

      {/* ---- Map grid ---- */}
      <Block icon={Grid3x3} title="Map grid">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>
            {cfg.size} × {cfg.size} grid, {cfg.spacingMiles} mile{cfg.spacingMiles === 1 ? "" : "s"} apart ({gridSpanMiles(cfg)} × {gridSpanMiles(cfg)} miles around the shop): <span className="font-medium text-foreground">{money(perScan)}</span> a keyword a scan.
          </span>
          <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setView("local") && setScreenTab("grid")}>
            Size and the maps: GMB → Map grid
          </Button>
          <InfoNote id="info-grid">One Google Maps check from every point of a square around the shop's pin, so you see where the shop ranks across the area, point by point.</InfoNote>
        </div>
        {!home && (
          <Note
            tone="warning"
            actions={
              <Button size="sm" variant="outline" onClick={() => setView("client") && setScreenTab("location")}>
                Open Client → Location
              </Button>
            }
          >
            The grid is centered on the shop's confirmed pin, and it isn't confirmed yet: nothing can be scanned.
          </Note>
        )}
        {gridRows.length === 0 ? (
          <p className="text-xs text-muted-foreground">No tracked keywords yet.</p>
        ) : (
          <ul className="grid gap-x-4 sm:grid-cols-2" aria-label="Keywords for the map grid">
            {gridRows.map((r) => {
              const pick: GridPick | null = d.grid[r.key] ?? (once.has(r.key) ? "once" : null);
              const canAdd = !!home && r.tracked;
              return (
                <li key={r.key} className="flex min-h-11 min-w-0 flex-wrap items-center gap-2">
                  <CheckRow
                    className="min-w-0 flex-1"
                    checked={!!pick}
                    disabled={!pick && !canAdd}
                    onChange={(v) => pickGrid(r.key, v ? "once" : null)}
                    label={
                      <span className="block truncate" title={r.label}>
                        {r.label}
                        {!r.tracked && <span className="text-xs text-muted-foreground"> (no longer tracked)</span>}
                      </span>
                    }
                  />
                  {pick && ownWords(r.key) && (
                    <span className="text-xs text-muted-foreground" title="Its own grid, set on GMB → Map grid">
                      {ownWords(r.key)}
                    </span>
                  )}
                  {pick && (
                    <Select size="sm" value={pick} onChange={(e) => pickGrid(r.key, e.target.value as GridPick)} aria-label={`${r.label}: how often on the map grid`}>
                      <option value="once" disabled={!canAdd}>
                        One time now
                      </option>
                      {GRID_CADENCES.map((c) => (
                        <option key={c} value={c}>
                          {GRID_CADENCE_LABEL[c]}
                        </option>
                      ))}
                    </Select>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {gridList.length ? (
            <span>
              {plural(gridList.length, "keyword")} on a schedule: about <span className="font-medium text-foreground">{money(gridCost.usd)}</span> a month.
            </span>
          ) : (
            <span>No keyword is scanned on a schedule.</span>
          )}
          {once.size > 0 && <ConfirmCost key={once.size} size="sm" variant="outline" label={`Scan ${plural(once.size, "keyword")} now`} cost={money([...once].reduce((n, k) => n + scanCost(keywordGridOf(project.mapGrid, labelOf(k)), 1).usd, 0))} busy={busy} disabled={!home} onConfirm={scanOnce} />}
        </div>
        {once.size > 0 && <p className="text-xs text-muted-foreground">“One time now” isn't saved: it scans once when you press the button.</p>}
        {scanNote && <Note tone="good">{scanNote}</Note>}
      </Block>

      {/* ---- Monthly extras ---- */}
      <Block icon={TrendingUp} title="Monthly extras">
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
            <div className="min-w-[13rem] flex-1 space-y-1">
              <CheckRow checked={d.volumes} onChange={(v) => set({ volumes: v })} label={<span className="font-medium">Keyword volumes</span>} />
              <div className="flex flex-wrap items-center gap-1 pl-6 text-xs text-muted-foreground">
                {d.volumes ? (
                  <>
                    about <span className="font-medium text-foreground">{money(lines.volumes)}</span> a month ({plural(volIf.places, "city", "cities")})
                  </>
                ) : (
                  `off · about ${money(volIf.usd)} a month if included`
                )}
                <InfoNote id="info-volumes">Google Ads monthly searches for each keyword in its own city, and what #1 is worth, at {money(volumesCost(1))} a city a month. The numbers come in 1–3 hours after asking.</InfoNote>
              </div>
            </div>
          </div>
          {saved.volumes && d.volumes && <VolumesControl project={project} data={volumes} onChanged={() => setTick((n) => n + 1)} compact />}
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
            <div className="min-w-[13rem] flex-1 space-y-1">
              <CheckRow
                checked={d.shots}
                onChange={(v) => set({ shots: v })}
                label={
                  <span className="inline-flex items-center gap-1.5 font-medium">
                    <Camera className="h-3.5 w-3.5 text-muted-foreground" aria-hidden /> Report screenshots
                  </span>
                }
              />
              <div className="flex flex-wrap items-center gap-1 pl-6 text-xs text-muted-foreground">
                {d.shots ? (
                  <>
                    about <span className="font-medium text-foreground">{money(lines.shots)}</span> a month, plus {money(shotsIf.perPicture)} for each new keyword's first picture
                  </>
                ) : (
                  `off · about ${money(shotsIf.usd)} a month if included, plus ${money(shotsIf.perPicture)} for each new keyword's first picture`
                )}
                <InfoNote id="info-shots">A picture of the Google results for the top keywords every 28 days, at {money(shotsIf.perPicture)} each, kept in file storage for the client report. Each keyword added while this is on also gets one picture after its first check: its “before” picture.</InfoNote>
              </div>
            </div>
            <Field label="Up to how many keywords">
              <Input type="number" min={1} max={MAX_SHOTS} value={d.shotsMax} disabled={!d.shots} onChange={(e) => set({ shotsMax: Math.min(MAX_SHOTS, Math.max(1, Math.round(Number(e.target.value) || 1))) })} className="w-24" />
            </Field>
          </div>
          {saved.shots && d.shots && <ShotsControl project={project} keywords={keywords.length} onChanged={() => setTick((n) => n + 1)} compact />}
        </div>
      </Block>

      {/* ---- Footer: unsaved, the monthly total before → after, save ---- */}
      {/* On a phone the bar stays put only while there is something to save: otherwise it would cover a quarter of the screen.
          The screen's scroll area has its own padding (p-4 / sm:p-6), and a sticky bar stops that far above the bottom edge: the negative
          bottom puts it on the edge, so no keyword row shows underneath it. Solid card colour: rows scrolling behind never show through. */}
      <div className={cn("-bottom-4 z-10 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-b-xl border-t bg-card px-4 py-3 shadow-[0_-4px_12px_-6px_rgb(0_0_0/0.12)] sm:sticky sm:-bottom-6 sm:px-5", dirty && "sticky")}>
        {dirty ? <Chip variant="warning">Unsaved changes</Chip> : <span className="text-xs text-muted-foreground">No unsaved changes.</span>}
        <span className="text-sm">
          Monthly total for this client:{" "}
          {dirty ? (
            <>
              <span className="font-medium tabular-nums">{money(change.before)}</span> → <span className="font-medium tabular-nums">{money(change.after)}</span>
            </>
          ) : (
            <span className="font-medium tabular-nums">{money(change.before)}</span>
          )}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {dirty && (
            <Button size="sm" variant="ghost" onClick={() => (setDraft(null), setNote(null), setError(null))}>
              Discard
            </Button>
          )}
          {dirty && change.raised.length > 0 ? (
            // Spend goes up: Save asks once more, with the monthly change on the button.
            <>
              <span className="text-sm">{change.delta > 0 ? `This adds about ${money(change.delta)} a month.` : `This switches on or raises ${raisedNames}.`}</span>
              <ConfirmCost
                key={JSON.stringify(applied.patch)}
                size="sm"
                label="Save settings"
                cost={change.delta > 0 ? `adds about ${money(change.delta)} a month` : `${money(change.after)} a month in all`}
                busy={busy}
                disabled={busy || !!applied.invalid}
                onConfirm={save}
              />
            </>
          ) : (
            <Button size="sm" disabled={!dirty || busy || !!applied.invalid} onClick={() => void save()}>
              {busy && <Loader2 className="animate-spin" aria-hidden />}
              Save settings
            </Button>
          )}
        </div>
        {note && (
          <Note tone="good" className="basis-full">
            {note}
          </Note>
        )}
        {error && (
          <Note tone="bad" className="basis-full">
            {error}
          </Note>
        )}
        <p className="basis-full text-xs text-muted-foreground">Every check also stays inside the server's daily DataForSEO limit.</p>
      </div>
    </div>
  );
}

/**
 * Which tracked keywords the schedule checks: a tick each, "Tick all" / "None". Ticked ones follow the schedule (or their own cadence);
 * an unticked one is paused (kept tracked, its history kept, not checked). Saved with the rest of the form, cost before → after shown.
 */
/**
 * The keywords on the client's list that are not tracked yet, with the cadence, device and depth they will be checked at once tracking is
 * switched on (set on the keyword, by Claude or in its Location box; otherwise the client's). Nothing here is checked or spent. The cost
 * line is the same function as the footer's total, with every filed keyword switched on.
 */
function FiledKeywords({ project, setup, tracking, roster, scheduled, aiBox }: { project: Project; setup: Setup; tracking: readonly TrackedKeyword[]; roster: readonly TrackedKeyword[]; scheduled: ReadonlySet<string>; aiBox: ReadonlySet<string> | null }) {
  const [open, setOpen] = React.useState(false);
  const states = roster.map((k) => ({ k, state: keywordState(k, scheduled.has(rosterKey(k.query))) }));
  const filed = states.filter((x) => x.state === "filed").map((x) => x.k).sort((a, b) => (a.tier === "money" ? 0 : 1) - (b.tier === "money" ? 0 : 1) || a.query.localeCompare(b.query));
  const retired = states.filter((x) => x.state === "retired").length;
  if (!filed.length && !retired) return null;
  const all = [...tracking, ...filed.map((k) => ({ ...k, status: "active" as const }))];
  const more = trackingCostChange(setup, setup, tracking, all, { aiBox }).delta;
  const clientCadence = project.rankSchedule && project.rankSchedule.cadence !== "off" ? scheduleText(project.rankSchedule) : "off";
  const clientDepth = normalizeSerpDepth(project.rankSchedule?.depth ?? DEFAULT_RANK_SCHEDULE.depth);
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>
          <span className="font-medium">{filed.length}</span> filed (not tracked)
          {retired > 0 ? <span className="text-muted-foreground"> · {retired} retired</span> : null}
        </span>
        {filed.length > 0 && (
          <Button type="button" size="xs" variant="link" className="h-auto p-0" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? "Hide the list" : "Show their settings"}
          </Button>
        )}
      </div>
      {filed.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Filed keywords are ready: nothing is checked or spent until tracking is switched on (Client → Services → Track). Tracking all {filed.length} would add about {money(more)} a month at the settings below.
        </p>
      )}
      {open && (
        <ul className="divide-y">
          {filed.map((k) => (
            <li key={k.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1.5 text-sm">
              <span className="min-w-0 flex-1 basis-48 truncate" title={k.query}>
                {k.query}
                {k.tier === "money" ? <span className="text-xs text-muted-foreground"> · money</span> : null}
              </span>
              <span className="text-xs text-muted-foreground">{k.schedule ? scheduleText(k.schedule) : `client's (${clientCadence})`}</span>
              <span className="text-xs text-muted-foreground">{DEVICE_LABEL[deviceChoiceOf(project, k)]}</span>
              <span className="text-xs text-muted-foreground">Top {normalizeSerpDepth(k.depth ?? clientDepth)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function KeywordTicks({ keywords, off, disabled, onChange }: { keywords: readonly TrackedKeyword[]; off: ReadonlySet<string>; disabled?: boolean; onChange: (next: Set<string>) => void }) {
  const [open, setOpen] = React.useState(false);
  const on = keywords.filter((k) => !off.has(k.id)).length;
  if (!keywords.length) return null;
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>
          <span className="font-medium">{on}</span> of {keywords.length} tracked keywords checked on this schedule
        </span>
        <Button type="button" size="xs" variant="outline" disabled={disabled || on === keywords.length} onClick={() => onChange(new Set())}>
          Tick all
        </Button>
        <Button type="button" size="xs" variant="ghost" disabled={disabled || on === 0} onClick={() => onChange(new Set(keywords.map((k) => k.id)))}>
          None
        </Button>
        <Button type="button" size="xs" variant="link" className="h-auto p-0" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? "Hide the list" : "Pick keywords"}
        </Button>
      </div>
      {open && (
        <ul className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          {keywords.map((k) => (
            <li key={k.id} className="min-w-0">
              <CheckRow
                checked={!off.has(k.id)}
                disabled={disabled}
                onChange={(v) => {
                  const next = new Set(off);
                  if (v) next.delete(k.id);
                  else next.add(k.id);
                  onChange(next);
                }}
                label={
                  <span className="truncate">
                    {k.query}
                    {k.tier === "money" ? <span className="text-xs text-muted-foreground"> · money</span> : null}
                    {k.schedule && k.schedule.cadence !== "off" ? <span className="text-xs text-muted-foreground"> · {CADENCE_LABEL[k.schedule.cadence].toLowerCase()}</span> : null}
                  </span>
                }
              />
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">An unticked keyword stays tracked and keeps its history; it just isn't checked until you tick it. Save to apply.</p>
    </div>
  );
}
