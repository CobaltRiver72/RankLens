// ---------------------------------------------------------------------------
// SERP Explorer → Check now: ONE form for what used to be two panels (the tracked keywords, and "check other keywords").
// Tick tracked keywords (each is checked at its own saved place and device) and/or type others, say where and on what, and how many
// results to read. The price is shown first (an estimate); nothing is spent until the second click (ConfirmCost: "Yes, check N
// searches · about $X"), through the same runSerpChecks path and daily spend limit as every check. Afterwards it says what the run cost and the balance before → after.
// A check started before this page opened (a reload, another page) is collected here, never posted again.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { ColumnDef } from "@tanstack/react-table";
import { Loader2, Search, ShieldCheck } from "lucide-react";
import { db, type SerpCheck, type SerpDevice, type TrackedKeyword } from "@/lib/db";
import { DepthPicker, useSerpDepth } from "@/views/serp/DepthPicker";
import {
  adoptServerJobs,
  collectSerpJob,
  estimateSerpRun,
  forgetSerpJob,
  freshSerpKeywords,
  inflightSerpJobs,
  localPackLabel,
  matchDomainInItems,
  organicLabel,
  runSerpChecks,
  SerpJobLostError,
  stopSerpJob,
  subscribeInflightSerpJobs,
  watchSerpJob,
  type DomainMatch,
  type InflightSerpJob,
  type ListingIdentity,
  type SerpRunOutcome,
} from "@/lib/serp/serpCheck";
import { LEGACY_SERP_DEPTH } from "@/lib/serp/depth";
import { toSerpLocation, type SerpLocation } from "@/lib/serp/location";
import { organicCoordinate, organicPlace, placeFrom } from "@/lib/serp/point";
import type { SerpCheckedFrom } from "@/lib/serp/types";
import { US_STATES } from "@/lib/serp/usStates";
import { fetchDfsBalance } from "@/lib/serp/balance";
import { rosterKey } from "@/lib/rank/types";
import { keywordDevices } from "@/lib/rank/schedule";
import { ClaudeBadge } from "@/components/Provenance";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Progress } from "@/components/ui/progress";
import { Segmented } from "@/components/ui/segmented";
import { TableFrame } from "@/components/ui/table-frame";
import { Textarea } from "@/components/ui/textarea";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { VerifySettings } from "@/views/backlinks/VerifySettings";
import { Chip } from "@/components/ui/chip";
import { CommonNote, commonSearch, deviceWord, placeWords, rowSays, useFits } from "@/views/serp/shared";
import { cn } from "@/lib/utils";

/** Where this client is, for the form's defaults: its business address, else a tracked keyword's saved place. */
export interface PlaceDefaults {
  /** As typed, e.g. "Naples, FL". */
  local?: string;
  stateCode?: number;
}

function parseKeywords(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/[\n,]+/)) {
    const kw = raw.trim();
    if (!kw || seen.has(kw.toLowerCase())) continue;
    seen.add(kw.toLowerCase());
    out.push(kw);
  }
  return out;
}

function sameLocation(c: SerpCheck, loc: SerpLocation): boolean {
  return loc.locationCode != null ? c.locationCode === loc.locationCode : (c.locationName || "").toLowerCase() === loc.locationName.toLowerCase();
}

/** One batch the run will post: a place and a device with the keywords still due there. */
interface PlannedBatch {
  tracked: boolean;
  scope: SerpLocation["scope"];
  locationCode?: number;
  locationName: string;
  device: SerpDevice;
  keywords: string[];
  /** Left out: a check this recent, at least this deep, already answers them. */
  fresh: number;
}

function useInflightSerpJobs(projectId: string): InflightSerpJob[] {
  const [jobs, setJobs] = React.useState(inflightSerpJobs);
  React.useEffect(() => {
    const sync = () => setJobs(inflightSerpJobs());
    sync();
    const off = subscribeInflightSerpJobs(sync);
    // Checks the server is still running for this client (a reload, another tab, Claude): written down here so the form says "waiting" and collects them.
    void adoptServerJobs(projectId);
    return off;
  }, [projectId]);
  return jobs;
}

function addOutcome(a: SerpRunOutcome | null, b: SerpRunOutcome): SerpRunOutcome {
  return { checked: (a?.checked ?? 0) + b.checked, errors: (a?.errors ?? 0) + b.errors, firstError: a?.firstError ?? b.firstError, ...(a?.pending || b.pending ? { pending: (a?.pending ?? 0) + (b.pending ?? 0) } : {}) };
}

/** One tracked keyword with where it is checked and its newest good check. */
interface KwRow {
  k: TrackedKeyword;
  loc: SerpLocation | null;
  /** The first device it is checked on, and every one (two for a keyword on a computer AND a phone). */
  device: SerpDevice;
  devices: SerpDevice[];
  last: SerpCheck | undefined;
  match: DomainMatch | undefined;
}

/** The visible columns' widths, plus the table's border: below this a table would scroll sideways in its box. */
const LIST_NEED_PX = COL_W.narrow + COL_W.primary + COL_W.status * 3 + 2;

/**
 * Your tracked keywords as a checklist: a DataTable in a TableFrame (cards below 1100 px or in a narrow box). A keyword is ticked with its
 * box or by clicking its row; one with no readable place cannot be ticked. The place and device most of them share are said once above.
 */
function KeywordChecklist({ rows, ownDevice, selected, locked, onToggle, onAll, onNone }: { rows: KwRow[]; /** Each keyword is checked on its own saved device (the rows then say which). */ ownDevice: boolean; selected: ReadonlySet<string>; locked: boolean; onToggle: (id: string) => void; onAll: () => void; onNone: () => void }) {
  const placeOf = (r: KwRow) => r.k.location ?? "";
  const common = React.useMemo(() => commonSearch(rows.filter((r) => r.loc).map((r) => ({ place: r.k.location ?? "", device: r.device }))), [rows]);
  // The line under a keyword: its place when that is not the shared one, or why it cannot be checked.
  const lineOf = React.useCallback(
    (r: KwRow): string | null => {
      if (!r.loc) return r.k.location ? `can't read "${r.k.location}"` : "no place saved: it can't be checked";
      // Each part only when it varies across the list; a keyword checked on both devices always says so.
      const says = rowSays(common);
      const parts = [says.place ? placeWords(r.k.location ?? "") : null, !ownDevice ? null : r.devices.length > 1 ? "computer and phone" : says.device ? deviceWord(r.device) : null].filter(Boolean);
      return parts.length ? parts.join(" · ") : null;
    },
    [common, ownDevice],
  );
  const checkbox = (r: KwRow) => (
    <input
      type="checkbox"
      disabled={!r.loc || locked}
      checked={selected.has(r.k.id)}
      onChange={() => onToggle(r.k.id)}
      // The row ticks itself on a click; the box must not tick it twice.
      onClick={(e) => e.stopPropagation()}
      aria-label={`Check ${r.k.query}`}
      className="h-4 w-4 shrink-0"
    />
  );
  const keywordCell = (r: KwRow) => {
    const line = lineOf(r);
    return (
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5 font-medium">
          <span className="truncate" title={r.k.query}>
            {r.k.query}
          </span>
          <ClaudeBadge row={r.k} />
        </div>
        {line && (
          <div className={cn("truncate text-[11px]", r.loc ? "text-muted-foreground" : "text-warning")} title={line}>
            {line}
          </div>
        )}
      </div>
    );
  };
  const lastCell = (r: KwRow) =>
    r.last ? (
      <div className="min-w-0" title={fmtDateTime(r.last.checkedAt)}>
        <div className="truncate">{fmtDate(r.last.checkedAt)}</div>
        <div className="truncate text-[11px] text-muted-foreground">top {r.last.depth ?? LEGACY_SERP_DEPTH}</div>
      </div>
    ) : (
      <Chip variant="warning">Never checked</Chip>
    );
  const googleCell = (r: KwRow) => (r.last ? <span className={cn(r.match?.organicPosition == null && "text-warning")}>{organicLabel(r.last.items, r.match?.organicPosition)}</span> : <span className="text-muted-foreground">—</span>);
  const packCell = (r: KwRow) =>
    r.last ? (
      <span className={cn(r.match?.localPackPosition == null && r.last.items.some((it) => it.type === "local_pack") && "text-warning")}>{localPackLabel(r.last.items, r.match?.localPackPosition)}</span>
    ) : (
      <span className="text-muted-foreground">—</span>
    );

  const columns = React.useMemo<ColumnDef<KwRow, unknown>[]>(
    () => [
      { id: "pick", accessorFn: (r) => (selected.has(r.k.id) ? 0 : 1), header: "Check", size: COL_W.narrow, cell: ({ row }) => checkbox(row.original) },
      {
        id: "keyword",
        accessorFn: (r) => r.k.query,
        header: "Keyword",
        size: COL_W.primary,
        meta: { label: "Keyword", exportValue: (r: KwRow) => r.k.query } satisfies ColumnMetaRL,
        cell: ({ row }) => keywordCell(row.original),
      },
      {
        id: "last",
        accessorFn: (r) => r.last?.checkedAt,
        header: "Last checked",
        size: COL_W.status,
        sortUndefined: "last",
        meta: { label: "Last checked", exportValue: (r: KwRow) => (r.last ? fmtDate(r.last.checkedAt) : "never checked") } satisfies ColumnMetaRL,
        cell: ({ row }) => lastCell(row.original),
      },
      {
        id: "google",
        accessorFn: (r) => (r.last ? r.match?.organicPosition ?? undefined : undefined),
        header: "Google",
        size: COL_W.status,
        sortUndefined: "last",
        meta: { label: "Google", align: "right", exportValue: (r: KwRow) => (r.last ? organicLabel(r.last.items, r.match?.organicPosition) : "") } satisfies ColumnMetaRL,
        cell: ({ row }) => googleCell(row.original),
      },
      {
        id: "pack",
        accessorFn: (r) => (r.last ? r.match?.localPackPosition ?? undefined : undefined),
        header: "3-pack",
        size: COL_W.status,
        sortUndefined: "last",
        meta: { label: "3-pack", align: "right", exportValue: (r: KwRow) => (r.last ? localPackLabel(r.last.items, r.match?.localPackPosition) : "") } satisfies ColumnMetaRL,
        cell: ({ row }) => packCell(row.original),
      },
    ],
    // The cells read what is ticked and whether the form is locked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selected, locked, lineOf],
  );

  const mq = useMediaQuery(TABLE_MEDIA);
  const [boxRef, fits] = useFits(LIST_NEED_PX);
  const wide = mq && fits === true;
  const [find, setFind] = React.useState("");
  const q = find.trim().toLowerCase();
  const cards = q ? rows.filter((r) => `${r.k.query} ${placeOf(r)}`.toLowerCase().includes(q)) : rows;
  const buttons = (
    <>
      <Button type="button" variant="outline" disabled={locked} onClick={onAll}>
        Select all
      </Button>
      <Button type="button" variant="outline" disabled={locked} onClick={onNone}>
        None
      </Button>
    </>
  );
  return (
    <div className="space-y-3">
      <CommonNote common={common} />
      <div ref={boxRef} className="min-w-0">
        {fits === null ? null : wide ? (
          <TableFrame rows={rows.length} density="twoLine">
            <DataTable<KwRow>
              data={rows}
              columns={columns}
              getRowId={(r) => r.k.id}
              searchText={(r) => `${r.k.query} ${placeOf(r)}`}
              searchPlaceholder="Search your keywords…"
              exportName="ranklens-tracked-keywords-to-check"
              totalCount={rows.length}
              density="twoLine"
              toolbarLeft={buttons}
              onRowClick={(r) => {
                if (r.loc && !locked) onToggle(r.k.id);
              }}
            />
          </TableFrame>
        ) : (
          <div className="space-y-2">
            <Toolbar left={buttons} />
            <SearchInput value={find} onChange={setFind} placeholder="Search your keywords…" label="Search your tracked keywords" className="sm:max-w-none" />
            <PhoneCards
              rows={cards}
              getId={(r) => r.k.id}
              title={(r) => (
                <label className="flex min-w-0 items-start gap-2">
                  <span className="mt-0.5">{checkbox(r)}</span>
                  <span className="min-w-0 flex-1">{keywordCell(r)}</span>
                </label>
              )}
              stats={(r) => [
                { label: "Last checked", value: lastCell(r) },
                { label: "Google", value: googleCell(r) },
                { label: "3-pack", value: packCell(r) },
              ]}
              empty={q ? `No tracked keyword matches “${find.trim()}”.` : "No tracked keywords."}
            />
          </div>
        )}
      </div>
      <p className="text-xs text-muted-foreground">Click a row to tick it. A keyword with no readable place cannot be checked.</p>
    </div>
  );
}

/** " on computer + phone" (or on one): the devices a plan runs, said on the button that spends. */
function planDevices(batches: readonly { device: SerpDevice; keywords: readonly string[] }[]): string {
  const d = new Set(batches.filter((b) => b.keywords.length).map((b) => b.device));
  return d.size > 1 ? " on computer + phone" : d.has("mobile") ? " on a phone" : d.has("desktop") ? " on a computer" : "";
}

type Phase = "idle" | "confirm" | "running" | "done" | "error";

export function CheckNow({ projectId, projectDomain, identity, defaults, preselect, onRan }: { projectId: string; projectDomain?: string; identity?: ListingIdentity; defaults: PlaceDefaults; /** Tick exactly these tracked keywords (and read this deep): SERP Tracker's "Re-check Google deeper". */ preselect?: { ids: string[]; depth?: number } | null; onRan: () => void }) {
  // ---- tracked keywords ----
  const tracked = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).filter((k) => k.status === "active").toArray(), [projectId]);
  const checks = useLiveQuery(() => db.serpCheck.where("projectId").equals(projectId).toArray(), [projectId]);
  // The client's own device is the default of a keyword with none (it was skipped here: a phone client's keywords were checked as computer ones).
  const client = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  // What a person starts here is checked on a computer AND a phone unless they say otherwise (2026-11-03: checks ran on one device and
  // nobody knew). "saved" = each tracked keyword's own saved device (a typed keyword has none: the client's).
  const [device, setDevice] = React.useState<SerpDevice | "both" | "saved">("both");
  const pickedDevices = (saved: SerpDevice[]): SerpDevice[] => (device === "both" ? ["desktop", "mobile"] : device === "saved" ? saved : [device]);
  const rows = React.useMemo(
    () =>
      (tracked ?? [])
        .map((k) => {
          const loc = toSerpLocation(k.location);
          // The keyword's own device, else the client's, else a computer; "both" is a check on each.
          const devices: SerpDevice[] = pickedDevices(keywordDevices(client, k));
          const device = devices[0];
          const mine = (checks ?? [])
            .filter((c) => !c.error && rosterKey(c.keyword) === rosterKey(k.query) && devices.includes(c.device) && (!loc || sameLocation(c, loc)))
            .sort((a, b) => b.checkedAt - a.checkedAt);
          const last = mine[0];
          return { k, loc, device, devices, last, match: last ? matchDomainInItems(last.items, projectDomain, identity) : undefined };
        })
        .sort((a, b) => (a.last ? 1 : 0) - (b.last ? 1 : 0) || a.k.query.localeCompare(b.k.query)),
    [tracked, checks, projectDomain, identity, client, device],
  );
  // Start with the never-checked, checkable keywords ticked.
  const seeded = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!tracked || seeded.current === projectId) return;
    seeded.current = projectId;
    if (preselect?.ids.length) {
      setSelected(new Set(rows.filter((r) => preselect.ids.includes(r.k.id) && r.loc).map((r) => r.k.id)));
      if (preselect.depth) setDepth(preselect.depth);
      return;
    }
    setSelected(new Set(rows.filter((r) => !r.last && r.loc).map((r) => r.k.id)));
  }, [tracked, rows, projectId]);
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // ---- other keywords ----
  const [keywordsText, setKeywordsText] = React.useState("");
  const [atPlace, setAtPlace] = React.useState(true);
  const [placeName, setPlaceName] = React.useState("");
  // Across a state is opt-in: ticked by default it silently doubled every run's cost.
  const [acrossState, setAcrossState] = React.useState(false);
  // No state until the client's is known or one is picked: a fixed default is the wrong state for almost every client.
  const [stateCode, setStateCode] = React.useState<number | undefined>(undefined);
  const touched = React.useRef(false);
  React.useEffect(() => {
    if (touched.current) return;
    if (defaults.local) setPlaceName(defaults.local);
    if (defaults.stateCode) setStateCode(defaults.stateCode);
  }, [defaults.local, defaults.stateCode]);
  const resolvedPlace = placeName.trim() ? toSerpLocation(placeName) : null;
  // Both devices check each keyword twice (two checks, twice the price, shown before it runs).
  const devices: SerpDevice[] = pickedDevices(keywordDevices(client, null));

  // ---- both ----
  const [depth, setDepth] = useSerpDepth();
  const [recheck, setRecheck] = React.useState(false);
  const [phase, setPhase] = React.useState<Phase>("idle");
  const [plan, setPlan] = React.useState<{ batches: PlannedBatch[]; count: number; depth: number; usd: number } | null>(null);
  const [pct, setPct] = React.useState(0);
  const [msg, setMsg] = React.useState("");
  const [result, setResult] = React.useState<(SerpRunOutcome & { balances?: { before: number | null; after: number | null } }) | null>(null);
  const [error, setError] = React.useState("");
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const stopRef = React.useRef(false);

  // A check started before this form mounted is collected here rather than forgotten: only ever re-polled, nothing posts a paid job again.
  const inflight = useInflightSerpJobs(projectId);
  const attached = React.useRef(new Set<string>());
  const [resumeProgress, setResumeProgress] = React.useState<{ pct: number; msg: string } | null>(null);
  const [recovered, setRecovered] = React.useState<SerpRunOutcome | null>(null);
  const [resumeError, setResumeError] = React.useState<{ jobId?: string; message: string } | null>(null);
  const [failedJobs, setFailedJobs] = React.useState<ReadonlySet<string>>(() => new Set());
  const pending = inflight.filter((j) => !failedJobs.has(j.jobId));
  const resuming = phase !== "running" && pending.length > 0;
  React.useEffect(() => {
    // This form's own run collects its jobs itself; attaching as well would count them twice.
    if (phase === "running") return;
    for (const job of inflight) {
      if (attached.current.has(job.jobId)) continue;
      attached.current.add(job.jobId);
      collectSerpJob(job)
        .then((outcome) => setRecovered((prev) => addOutcome(prev, outcome)))
        .catch((e: unknown) => {
          setFailedJobs((prev) => new Set(prev).add(job.jobId));
          // A lost job is already crossed off; anything else stays written down so it can be collected once the companion is back.
          setResumeError({ jobId: e instanceof SerpJobLostError ? undefined : job.jobId, message: e instanceof Error ? e.message : String(e) });
        });
    }
    const first = inflight.find((j) => !failedJobs.has(j.jobId));
    if (!first) return;
    return watchSerpJob(first.jobId, (p, m) => setResumeProgress({ pct: p, msg: m }));
  }, [inflight, phase, failedJobs]);

  const busy = phase === "running";
  const typed = parseKeywords(keywordsText);
  const anything = selected.size > 0 || typed.length > 0;

  async function onEstimate() {
    setError("");
    setResult(null);
    const wanted: Omit<PlannedBatch, "fresh">[] = [];
    // Tracked keywords: each at its own place and device.
    const groups = new Map<string, Omit<PlannedBatch, "fresh">>();
    for (const r of rows) {
      if (!selected.has(r.k.id) || !r.loc) continue;
      for (const device of r.devices) {
        const key = `${r.loc.locationName}|${device}`;
        if (!groups.has(key)) groups.set(key, { tracked: true, scope: r.loc.scope, locationCode: r.loc.locationCode, locationName: r.loc.locationName, device, keywords: [] });
        groups.get(key)!.keywords.push(r.k.query);
      }
    }
    wanted.push(...groups.values());
    // Typed keywords: at a place and/or across a state, on the chosen device.
    if (typed.length) {
      if (!atPlace && !acrossState) return setError("Choose “At a place”, “Across a state”, or both for the keywords you typed.");
      if (atPlace) {
        if (!placeName.trim()) return setError('Type a place, e.g. "Naples, FL".');
        for (const d of devices) wanted.push({ tracked: false, scope: "local", locationName: resolvedPlace?.locationName ?? placeName.trim(), device: d, keywords: typed });
      }
      if (acrossState) {
        const state = US_STATES.find((s) => s.code === stateCode);
        if (!state) return setError("Pick a state.");
        for (const d of devices) wanted.push({ tracked: false, scope: "state", locationCode: state.code, locationName: state.locationName, device: d, keywords: typed });
      }
    }
    if (!wanted.length) return setError("Tick a tracked keyword, or type one, first.");
    // Every keyword is billed again on every run, so one this exact check answered in the last 12 hours is left out unless asked for.
    const batches: PlannedBatch[] = [];
    try {
      for (const b of wanted) {
        const fresh = recheck ? new Set<string>() : await freshSerpKeywords(projectId, { locationScope: b.scope, locationCode: b.locationCode, locationName: b.locationName, device: b.device, depth });
        const due = b.keywords.filter((k) => !fresh.has(k.toLowerCase()));
        batches.push({ ...b, keywords: due, fresh: b.keywords.length - due.length });
      }
    } catch (e) {
      return setError(e instanceof Error ? e.message : String(e));
    }
    const count = batches.reduce((n, b) => n + b.keywords.length, 0);
    setPlan({ batches, count, depth, usd: estimateSerpRun(count, depth).estUsd });
    setPhase("confirm");
  }

  async function onRun() {
    if (!plan) return;
    setPhase("running");
    setPct(0);
    setMsg("");
    setError("");
    stopRef.current = false;
    const before = await fetchDfsBalance(true).then((b) => b.balanceUsd, () => null);
    const runs = plan.batches.filter((b) => b.keywords.length > 0);
    const out: SerpRunOutcome = { checked: 0, errors: 0 };
    let failure = "";
    try {
      // A tracked keyword is checked from where the client's Check location says (the city name by default; its ZIP; or the shop pin),
      // or from a point of its own: the same decision the schedule makes (src/lib/serp/point.ts organicPlace).
      const project = await db.project.get(projectId);
      const pointOf = new Map<string, { coordinate?: string; zip?: { zip: string; locationName: string }; from: SerpCheckedFrom }>();
      for (const r of rows) {
        const place = organicPlace(project, r.k);
        if (place.point) pointOf.set(r.k.query, { coordinate: organicCoordinate(place.point), from: placeFrom(place) });
        else if (place.zip) pointOf.set(r.k.query, { zip: place.zip, from: placeFrom(place) });
      }
      for (let i = 0; i < runs.length; i++) {
        const b = runs[i];
        if (stopRef.current) {
          // Stopped between batches: the next one was simply never posted.
          out.stopped = true;
          out.aborted = true;
          break;
        }
        const label = `${b.locationName} · ${deviceWord(b.device)}`;
        const points = b.tracked ? Object.fromEntries(b.keywords.filter((k) => pointOf.has(k)).map((k) => [k, pointOf.get(k)!])) : undefined;
        const res = await runSerpChecks(
          { projectId, keywords: b.keywords, locationScope: b.scope, locationCode: b.locationCode, locationName: b.locationName, device: b.device, depth: plan.depth, ...(points ? { points } : {}) },
          (p, m) => {
            setPct(Math.round(((i + p / 100) / runs.length) * 100));
            setMsg(`${label}: ${m}`);
          },
        );
        out.checked += res.checked;
        out.errors += res.errors;
        out.firstError ??= res.firstError;
        out.pending = (out.pending ?? 0) + (res.pending ?? 0);
        out.onServer ||= res.onServer;
        if (res.stopped) {
          out.stopped = true;
          out.aborted = res.aborted;
          break;
        }
      }
    } catch (e) {
      // A later batch failing (the daily spend ceiling, most often) must not hide the batch that already ran and was paid for.
      failure = e instanceof Error ? e.message : String(e);
    }
    const after = before != null ? await fetchDfsBalance(true).then((b) => b.balanceUsd, () => null) : null;
    if (failure) setError(failure);
    if (out.checked > 0 || !failure) {
      setResult({ ...out, balances: { before, after } });
      setPhase("done");
    } else {
      setPhase("error");
    }
    onRan();
  }

  function onStop() {
    stopRef.current = true;
    for (const job of inflight) stopSerpJob(job.jobId);
  }
  function reset() {
    setPhase("idle");
    setPlan(null);
    setError("");
    setResult(null);
  }
  function dismissRecovered() {
    setRecovered(null);
    setResumeError(null);
    setResumeProgress(null);
  }

  const checkable = rows.filter((r) => r.loc);
  const resumingJob = resuming ? pending[0] : undefined;
  const locked = busy || phase === "confirm";

  return (
    <div className="space-y-4 rounded-xl border bg-card p-4 shadow-soft">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <p className="min-w-[14rem] flex-1 text-sm text-muted-foreground">Look at Google again for the keywords you pick. You see the price first and nothing is spent until you say yes.</p>
        <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
          <ShieldCheck /> DataForSEO settings
        </Button>
      </div>

      {/* ---- Tracked keywords ---- */}
      {rows.length > 0 && (
        <section className="space-y-3 border-t pt-4">
          <div>
            <h3 className="text-sm font-semibold">Your tracked keywords</h3>
            <p className="text-xs text-muted-foreground">Each is checked at its own saved place; the device is chosen under the lists. {rows.filter((r) => !r.last).length} never checked.</p>
          </div>
          <KeywordChecklist rows={rows} ownDevice={device === "saved"} selected={selected} locked={locked} onToggle={toggle} onAll={() => setSelected(new Set(checkable.map((r) => r.k.id)))} onNone={() => setSelected(new Set())} />
        </section>
      )}

      {/* ---- Other keywords ---- */}
      <section className="space-y-3 border-t pt-4">
        <Field label={rows.length ? "Other keywords" : "Keywords"}>
          <Textarea value={keywordsText} onChange={(e) => setKeywordsText(e.target.value)} placeholder={"One keyword per line, e.g.\nceramic coating near me"} rows={3} disabled={locked} />
        </Field>
        {typed.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <CheckRow checked={atPlace} onChange={setAtPlace} label="At a place" help="A city, an area, or “near me”." disabled={locked} />
              <Input
                value={placeName}
                onChange={(e) => {
                  touched.current = true;
                  setPlaceName(e.target.value);
                }}
                placeholder="City, ST, e.g. Naples, FL"
                disabled={locked || !atPlace}
                aria-label="Place to check from"
              />
              {atPlace && placeName.trim() && (
                <p className={cn("text-xs", resolvedPlace ? "text-muted-foreground" : "text-warning")}>
                  {resolvedPlace ? `Checked as ${resolvedPlace.locationName}` : "Not a place this can read: it will be sent as typed."}
                </p>
              )}
            </div>
            <div className="min-w-0 space-y-2">
              <CheckRow
                checked={acrossState}
                onChange={setAcrossState}
                label="Across a state"
                help="One snapshot for the whole state. The 3-pack, if Google shows one, is for one point in the state, not all of it."
                disabled={locked}
              />
              <Select
                value={stateCode ?? ""}
                onChange={(e) => {
                  touched.current = true;
                  setStateCode(e.target.value ? Number(e.target.value) : undefined);
                }}
                disabled={locked || !acrossState}
                aria-label="State to check"
                className="w-full"
              >
                <option value="">Pick a state…</option>
                {US_STATES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        )}
        {(typed.length > 0 || selected.size > 0) && (
          <Field label="Check on" help={device === "both" ? "Every keyword is checked on a computer and on a phone, so the price is for two checks each. Google often ranks the two differently." : undefined}>
            <Segmented
              options={[
                { value: "both", label: "Computer and phone" },
                { value: "desktop", label: "Computer" },
                { value: "mobile", label: "Phone" },
                { value: "saved", label: "Each keyword's own" },
              ]}
              value={device}
              onChange={setDevice}
              disabled={locked}
              size="default"
              label="Device to check on"
            />
          </Field>
        )}
      </section>

      {/* ---- How ---- */}
      <div className="grid items-end gap-4 border-t pt-4 sm:grid-cols-2">
        <DepthPicker value={depth} onChange={setDepth} disabled={locked} />
        <CheckRow checked={recheck} onChange={setRecheck} label="Re-check ones done in the last 12 hours" disabled={locked} />
      </div>

      {resumingJob && (
        <div className="space-y-2">
          <Note
            tone="info"
            actions={
              <Button variant="ghost" size="sm" onClick={onStop}>
                Stop
              </Button>
            }
          >
            Collecting a check that was already running: {resumingJob.keywordCount} keyword{resumingJob.keywordCount === 1 ? "" : "s"} · {resumingJob.locationScope === "local" ? "at a place" : "across a state"}: {resumingJob.locationName}
            {resumingJob.projectId !== projectId ? " · for another client" : ""}. Nothing is run again; its results are only fetched.
          </Note>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{resumeProgress?.msg ?? "Checking…"}</span>
            <span className="tabular-nums">{resumeProgress?.pct ?? 0}%</span>
          </div>
          <Progress value={resumeProgress?.pct ?? 0} />
        </div>
      )}

      {!resuming && (recovered || resumeError) && (
        <Note
          tone={resumeError ? "bad" : "good"}
          actions={
            <>
              {resumeError?.jobId && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    if (resumeError.jobId) forgetSerpJob(resumeError.jobId);
                    dismissRecovered();
                  }}
                >
                  Forget it
                </Button>
              )}
              <Button variant="ghost" size="sm" onClick={dismissRecovered}>
                Dismiss
              </Button>
            </>
          }
        >
          {recovered && `Collected ${recovered.checked} check${recovered.checked === 1 ? "" : "s"} from the earlier run${recovered.errors ? ` · ${recovered.errors} error${recovered.errors === 1 ? "" : "s"}` : "."} `}
          {resumeError?.message}
        </Note>
      )}

      {phase === "idle" && !resuming && (
        <div className="space-y-2">
          <Button onClick={() => void onEstimate()} disabled={!anything}>
            <Search /> {anything ? "See the price" : "Pick keywords to check"}
          </Button>
          {error && <Note tone="bad">{error}</Note>}
        </div>
      )}

      {phase === "confirm" && plan && (
        <div className="space-y-3 border-t pt-3">
          <p className="text-sm text-muted-foreground">
            {plan.count === 0
              ? `Nothing to check: every keyword already has a check from the last 12 hours that is at least top ${plan.depth} deep. Tick “Re-check ones done in the last 12 hours” to run them anyway.`
              : `${plan.batches
                  .filter((b) => b.keywords.length || b.fresh)
                  .map((b) => `${b.locationName} · ${deviceWord(b.device)}: ${b.keywords.length}${b.fresh ? ` (${b.fresh} done in the last 12 hours, left out)` : ""}`)
                  .join(" · ")} = ${plan.count} check${plan.count === 1 ? "" : "s"} of the top ${plan.depth}`}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {plan.count > 0 && <ConfirmCost icon={<Search aria-hidden />} label={`Check ${plan.count} search${plan.count === 1 ? "" : "es"}${planDevices(plan.batches)}`} cost={`about ${fmtMoney(plan.usd)}`} onConfirm={onRun} />}
            <Button variant="ghost" onClick={reset}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {phase === "running" && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="flex min-w-0 items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden /> <span className="min-w-0 truncate">{msg || "Checking…"}</span>
            </span>
            <div className="flex items-center gap-2">
              <span className="tabular-nums">{pct}%</span>
              {/* Keeps what has come back and asks the companion to post nothing more. Batches it has already posted are billed. */}
              <Button variant="ghost" size="sm" onClick={onStop}>
                Stop
              </Button>
            </div>
          </div>
          <Progress value={pct} />
        </div>
      )}

      {phase === "done" && result && (
        <Note
          tone={result.errors || error ? "warning" : "good"}
          actions={
            <Button variant="ghost" size="sm" onClick={reset}>
              Done
            </Button>
          }
        >
          {result.stopped ? "Stopped. Kept" : "Checked"} {result.checked} search{result.checked === 1 ? "" : "es"}
          {result.errors ? ` · ${result.errors} failed${result.firstError ? `: ${result.firstError}` : ""}` : "."}
          {result.balances?.before != null && result.balances.after != null && (
            <>
              {" "}
              It cost {fmtMoney(Math.max(0, result.balances.before - result.balances.after))}. DataForSEO balance ${result.balances.before.toFixed(4)} → ${result.balances.after.toFixed(4)}.
            </>
          )}
          {result.pending ? ` ${result.pending} more ${result.pending === 1 ? "is" : "are"} still on the way from Google: the server stores each one when it arrives, nothing to do here.` : ""}
          {result.stopped && (result.onServer ? " The searches already posted keep running on the server and are stored as Google answers; nothing more will be posted." : result.aborted ? " Nothing more will be posted." : " This companion could not cancel the job, so batches it had already queued may still be billed.")}
          {error ? ` Then: ${error}` : null}
        </Note>
      )}

      {phase === "error" && (
        <Note
          tone="bad"
          actions={
            <Button variant="ghost" size="sm" onClick={reset}>
              Dismiss
            </Button>
          }
        >
          {error}
        </Note>
      )}

      <VerifySettings open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}
