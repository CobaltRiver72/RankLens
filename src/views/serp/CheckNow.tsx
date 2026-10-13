// ---------------------------------------------------------------------------
// SERP Explorer → Check now: ONE form for what used to be two panels (the tracked keywords, and "check other keywords").
// Tick tracked keywords (each is checked at its own saved place and device) and/or type others, say where and on what, and how many
// results to read. The price is shown first (an estimate); nothing is spent until the second click ("Yes, spend $X"), through the
// same runSerpChecks path and daily spend limit as every check. Afterwards it says what the run cost and the balance before → after.
// A check started before this page opened (a reload, another page) is collected here, never posted again.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2, Search, ShieldCheck } from "lucide-react";
import { db, type SerpCheck, type SerpDevice, type TrackedKeyword } from "@/lib/db";
import { DepthPicker, useSerpDepth } from "@/views/serp/DepthPicker";
import {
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
  type InflightSerpJob,
  type ListingIdentity,
  type SerpRunOutcome,
} from "@/lib/serp/serpCheck";
import { LEGACY_SERP_DEPTH } from "@/lib/serp/depth";
import { toSerpLocation, type SerpLocation } from "@/lib/serp/location";
import { organicCoordinate, resolveCheckPoint } from "@/lib/serp/point";
import type { SerpCheckedFrom } from "@/lib/serp/types";
import { US_STATES } from "@/lib/serp/usStates";
import { fetchDfsBalance, fmtUsd } from "@/lib/serp/balance";
import { rosterKey } from "@/lib/rank/types";
import { ClaudeBadge } from "@/components/Provenance";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Segmented } from "@/components/ui/segmented";
import { VerifySettings } from "@/views/backlinks/VerifySettings";
import { cn } from "@/lib/utils";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-card px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const deviceWord = (d: string) => (d === "mobile" ? "phone" : "computer");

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

function useInflightSerpJobs(): InflightSerpJob[] {
  const [jobs, setJobs] = React.useState(inflightSerpJobs);
  React.useEffect(() => {
    const sync = () => setJobs(inflightSerpJobs());
    sync();
    return subscribeInflightSerpJobs(sync);
  }, []);
  return jobs;
}

function addOutcome(a: SerpRunOutcome | null, b: SerpRunOutcome): SerpRunOutcome {
  return { checked: (a?.checked ?? 0) + b.checked, errors: (a?.errors ?? 0) + b.errors, firstError: a?.firstError ?? b.firstError };
}

type Phase = "idle" | "confirm" | "running" | "done" | "error";

export function CheckNow({ projectId, projectDomain, identity, defaults, onRan }: { projectId: string; projectDomain?: string; identity?: ListingIdentity; defaults: PlaceDefaults; onRan: () => void }) {
  // ---- tracked keywords ----
  const tracked = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).filter((k) => k.status === "active").toArray(), [projectId]);
  const checks = useLiveQuery(() => db.serpCheck.where("projectId").equals(projectId).toArray(), [projectId]);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const rows = React.useMemo(
    () =>
      (tracked ?? [])
        .map((k) => {
          const loc = toSerpLocation(k.location);
          const device: SerpDevice = k.device ?? "desktop";
          const mine = (checks ?? [])
            .filter((c) => !c.error && rosterKey(c.keyword) === rosterKey(k.query) && c.device === device && (!loc || sameLocation(c, loc)))
            .sort((a, b) => b.checkedAt - a.checkedAt);
          const last = mine[0];
          return { k, loc, device, last, match: last ? matchDomainInItems(last.items, projectDomain, identity) : undefined };
        })
        .sort((a, b) => (a.last ? 1 : 0) - (b.last ? 1 : 0) || a.k.query.localeCompare(b.k.query)),
    [tracked, checks, projectDomain, identity],
  );
  // Start with the never-checked, checkable keywords ticked.
  const seeded = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!tracked || seeded.current === projectId) return;
    seeded.current = projectId;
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
  const [device, setDevice] = React.useState<SerpDevice>("desktop");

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
  const inflight = useInflightSerpJobs();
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
      const key = `${r.loc.locationName}|${r.device}`;
      if (!groups.has(key)) groups.set(key, { tracked: true, scope: r.loc.scope, locationCode: r.loc.locationCode, locationName: r.loc.locationName, device: r.device, keywords: [] });
      groups.get(key)!.keywords.push(r.k.query);
    }
    wanted.push(...groups.values());
    // Typed keywords: at a place and/or across a state, on the chosen device.
    if (typed.length) {
      if (!atPlace && !acrossState) return setError("Choose “At a place”, “Across a state”, or both for the keywords you typed.");
      if (atPlace) {
        if (!placeName.trim()) return setError('Type a place, e.g. "Naples, FL".');
        wanted.push({ tracked: false, scope: "local", locationName: resolvedPlace?.locationName ?? placeName.trim(), device, keywords: typed });
      }
      if (acrossState) {
        const state = US_STATES.find((s) => s.code === stateCode);
        if (!state) return setError("Pick a state.");
        wanted.push({ tracked: false, scope: "state", locationCode: state.code, locationName: state.locationName, device, keywords: typed });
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
      // A tracked keyword with a confirmed shop pin (or a point of its own) is checked from that exact spot, not the city.
      const project = await db.project.get(projectId);
      const pointOf = new Map<string, { coordinate: string; from: SerpCheckedFrom }>();
      for (const r of rows) {
        const pt = resolveCheckPoint(project, r.k);
        if (pt) pointOf.set(r.k.query, { coordinate: organicCoordinate(pt), from: { kind: pt.kind, label: pt.label, lat: pt.lat, lng: pt.lng } });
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
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-[14rem] flex-1">
          <h2 className="text-sm font-semibold">Check now</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">Look at Google again for the keywords you pick. You see the price first and nothing is spent until you say yes.</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
          <ShieldCheck className="h-4 w-4" /> DataForSEO settings
        </Button>
      </div>

      {/* ---- Tracked keywords ---- */}
      {rows.length > 0 && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-medium">Your tracked keywords</h3>
              <p className="text-xs text-muted-foreground">Each is checked at its own saved place and device. {rows.filter((r) => !r.last).length} never checked.</p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" disabled={locked} onClick={() => setSelected(new Set(checkable.map((r) => r.k.id)))}>
                Select all
              </Button>
              <Button variant="ghost" size="sm" disabled={locked} onClick={() => setSelected(new Set())}>
                None
              </Button>
            </div>
          </div>
          <ul className="max-h-72 divide-y overflow-auto rounded-md border scrollbar-thin">
            {rows.map((r) => (
              <li key={r.k.id}>
                <label className={cn("flex min-w-0 cursor-pointer items-start gap-2 px-2.5 py-2 text-sm", (!r.loc || locked) && "cursor-default")}>
                  <input type="checkbox" disabled={!r.loc || locked} checked={selected.has(r.k.id)} onChange={() => toggle(r.k.id)} aria-label={`Check ${r.k.query}`} className="mt-1 h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-1.5 font-medium">
                      <span className="truncate">{r.k.query}</span>
                      <ClaudeBadge row={r.k as TrackedKeyword} />
                    </span>
                    <span className={cn("block truncate text-xs", r.loc ? "text-muted-foreground" : "text-amber-700")} title={r.loc?.locationName}>
                      {r.loc ? r.k.location : r.k.location ? `can't read "${r.k.location}"` : "no place saved: it can't be checked"} · {deviceWord(r.device)}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {r.last ? (
                        <>
                          Last checked {new Date(r.last.checkedAt).toLocaleDateString()} · top {r.last.depth ?? LEGACY_SERP_DEPTH} ·{" "}
                          <span className={cn(r.match?.organicPosition == null && "text-amber-700")}>Google {organicLabel(r.last.items, r.match?.organicPosition)}</span> ·{" "}
                          <span className={cn(r.match?.localPackPosition == null && r.last.items.some((it) => it.type === "local_pack") && "text-amber-700")}>Map pack {localPackLabel(r.last.items, r.match?.localPackPosition)}</span>
                        </>
                      ) : (
                        <span className="font-medium text-amber-700">never checked</span>
                      )}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ---- Other keywords ---- */}
      <section className="space-y-2">
        <h3 className="text-sm font-medium">{rows.length ? "Other keywords" : "Keywords"}</h3>
        <textarea
          value={keywordsText}
          onChange={(e) => setKeywordsText(e.target.value)}
          placeholder={"One keyword per line, e.g.\nceramic coating near me"}
          rows={3}
          disabled={locked}
          aria-label="Other keywords to check"
          className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
        />
        {typed.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border p-3">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" checked={atPlace} onChange={(e) => setAtPlace(e.target.checked)} disabled={locked} className="h-4 w-4 rounded border-input" />
                At a place
              </label>
              <p className="mt-1 text-xs text-muted-foreground">A city, an area, or “near me”.</p>
              <Input
                value={placeName}
                onChange={(e) => {
                  touched.current = true;
                  setPlaceName(e.target.value);
                }}
                placeholder="City, ST, e.g. Naples, FL"
                disabled={locked || !atPlace}
                aria-label="Place to check from"
                className="mt-2"
              />
              {atPlace && placeName.trim() && (
                <p className={cn("mt-1 text-[11px]", resolvedPlace ? "text-muted-foreground" : "text-amber-700")}>
                  {resolvedPlace ? `Checked as ${resolvedPlace.locationName}` : "Not a place this can read: it will be sent as typed."}
                </p>
              )}
            </div>
            <div className="rounded-lg border p-3">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input type="checkbox" checked={acrossState} onChange={(e) => setAcrossState(e.target.checked)} disabled={locked} className="h-4 w-4 rounded border-input" />
                Across a state
              </label>
              <p className="mt-1 text-xs text-muted-foreground">One snapshot for the whole state. The map pack, if Google shows one, is for one point in the state, not all of it.</p>
              <select
                value={stateCode ?? ""}
                onChange={(e) => {
                  touched.current = true;
                  setStateCode(e.target.value ? Number(e.target.value) : undefined);
                }}
                disabled={locked || !acrossState}
                aria-label="State to check"
                className={selectClass + " mt-2"}
              >
                <option value="">Pick a state…</option>
                {US_STATES.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
        {typed.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-medium text-muted-foreground">Look on a</span>
            <Segmented
              options={[
                { value: "desktop", label: "Computer" },
                { value: "mobile", label: "Phone" },
              ]}
              value={device}
              onChange={setDevice}
              disabled={locked}
              label="Device for the keywords you typed"
            />
          </div>
        )}
      </section>

      {/* ---- How ---- */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t pt-3">
        <DepthPicker value={depth} onChange={setDepth} disabled={locked} />
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input type="checkbox" checked={recheck} onChange={(e) => setRecheck(e.target.checked)} disabled={locked} className="h-3.5 w-3.5 rounded border-input" />
          Re-check ones done in the last 12 hours
        </label>
      </div>

      {resumingJob && (
        <div className="space-y-1.5 rounded-md border bg-muted/30 px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground">
            <span className="min-w-0">
              Collecting a check that was already running: {resumingJob.keywordCount} keyword{resumingJob.keywordCount === 1 ? "" : "s"} · {resumingJob.locationScope === "local" ? "at a place" : "across a state"}: {resumingJob.locationName}
              {resumingJob.projectId !== projectId ? " · for another client" : ""}. Nothing is run again; its results are only fetched.
            </span>
            <Button variant="ghost" size="sm" onClick={onStop}>
              Stop
            </Button>
          </div>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{resumeProgress?.msg ?? "Checking…"}</span>
            <span>{resumeProgress?.pct ?? 0}%</span>
          </div>
          <Progress value={resumeProgress?.pct ?? 0} />
        </div>
      )}

      {!resuming && (recovered || resumeError) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className={"min-w-0 text-xs " + (resumeError ? "text-amber-700" : "text-emerald-700")}>
            {recovered && `Collected ${recovered.checked} check${recovered.checked === 1 ? "" : "s"} from the earlier run${recovered.errors ? ` · ${recovered.errors} error${recovered.errors === 1 ? "" : "s"}` : "."} `}
            {resumeError?.message}
          </span>
          <div className="flex shrink-0 items-center gap-2">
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
          </div>
        </div>
      )}

      {phase === "idle" && !resuming && (
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => void onEstimate()} disabled={!anything}>
            <Search className="h-4 w-4" /> {anything ? "See the price" : "Pick keywords to check"}
          </Button>
          {error && <span className="min-w-0 text-xs text-amber-700">{error}</span>}
        </div>
      )}

      {phase === "confirm" && plan && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-muted/30 px-3 py-2">
          <span className="min-w-0 text-xs text-muted-foreground">
            {plan.count === 0
              ? `Nothing to check: every keyword already has a check from the last 12 hours that is at least top ${plan.depth} deep. Tick “Re-check ones done in the last 12 hours” to run them anyway.`
              : `${plan.batches
                  .filter((b) => b.keywords.length || b.fresh)
                  .map((b) => `${b.locationName} · ${deviceWord(b.device)}: ${b.keywords.length}${b.fresh ? ` (${b.fresh} done in the last 12 hours, left out)` : ""}`)
                  .join(" · ")} = ${plan.count} check${plan.count === 1 ? "" : "s"} of the top ${plan.depth} · about ${fmtUsd(plan.usd)}`}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size="sm" onClick={reset}>
              Cancel
            </Button>
            <Button size="sm" onClick={() => void onRun()} disabled={plan.count === 0}>
              <Search className="h-4 w-4" /> Yes, spend {fmtUsd(plan.usd)}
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
              <span>{pct}%</span>
              {/* Keeps what has come back and asks the companion to post nothing more. Batches it has already posted are billed. */}
              <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={onStop}>
                Stop
              </Button>
            </div>
          </div>
          <Progress value={pct} />
        </div>
      )}

      {phase === "done" && result && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="min-w-0 text-xs text-emerald-700">
            {result.stopped ? "Stopped. Kept" : "Checked"} {result.checked} search{result.checked === 1 ? "" : "es"}
            {result.errors ? ` · ${result.errors} failed${result.firstError ? `: ${result.firstError}` : ""}` : "."}
            {result.balances?.before != null && result.balances.after != null && (
              <>
                {" "}
                It cost {fmtUsd(Math.max(0, result.balances.before - result.balances.after))}. DataForSEO balance {fmtUsd(result.balances.before)} → {fmtUsd(result.balances.after)}.
              </>
            )}
            {result.stopped &&
              (result.aborted ? " Nothing more will be posted." : " This companion could not cancel the job, so batches it had already queued may still be billed.")}
            {error ? <span className="text-amber-700"> Then: {error}</span> : null}
          </span>
          <Button variant="ghost" size="sm" onClick={reset}>
            Done
          </Button>
        </div>
      )}

      {phase === "error" && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="min-w-0 text-xs text-amber-700">{error}</span>
          <Button variant="ghost" size="sm" onClick={reset}>
            Dismiss
          </Button>
        </div>
      )}

      <VerifySettings open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}
