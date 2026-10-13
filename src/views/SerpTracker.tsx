// ---------------------------------------------------------------------------
// SERP Tracker — real keyword SERP checks via DataForSEO (see
// lib/serp/serpCheck.ts / companion/providers/dataforseo.mjs's serpCheck()).
//
// "Local" and "state-level" are two independent scopes the user can run for
// the SAME keyword list in one action: a free-text place (city/neighborhood/
// "near me" granularity) and a US state (Pennsylvania by default — see
// lib/serp/usStates.ts). Both hit the exact same DataForSEO call; only the
// location attached to each keyword differs. Google Organic Advanced embeds
// a local_pack item automatically whenever Google's real SERP shows one, so
// one call surfaces organic rank AND local-pack presence together.
//
// Project-scoped: unlike Link Marketplace, a SERP check is about one
// client's visibility for one client's keywords, so it lives in the regular
// per-project nav, and history rows are permanent (each run adds new rows,
// never overwrites a prior check — same rule as verificationResult).
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronDown, ChevronRight, Search, ShieldCheck } from "lucide-react";
import { db } from "@/lib/db";
import type { SerpDevice } from "@/lib/db";
import { DepthPicker, useSerpDepth } from "@/views/serp/DepthPicker";
import { useAppState } from "@/store/appState";
import { domainFor } from "@/lib/backlinks/companionSync";
import {
  estimateSerpRun,
  runSerpChecks,
  matchDomainInItems,
  freshSerpKeywords,
  inflightSerpJobs,
  subscribeInflightSerpJobs,
  collectSerpJob,
  watchSerpJob,
  stopSerpJob,
  forgetSerpJob,
  SerpJobLostError,
  type InflightSerpJob,
  type ListingIdentity,
  type SerpEstimate,
  type SerpRunOutcome,
} from "@/lib/serp/serpCheck";
import { US_STATES } from "@/lib/serp/usStates";
import { FillView, ScrollView } from "@/components/ViewContainer";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { DataTable } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { VerifySettings } from "@/views/backlinks/VerifySettings";
import { serpCheckColumns, type SerpCheckRow } from "@/views/serp/columns";
import { SerpDetailSheet } from "@/views/serp/SerpDetailSheet";
import { CheckAgain } from "@/views/serp/CheckAgain";
import { fmtUsd, useDfsBalance } from "@/lib/serp/balance";
import { TrackedSerpPanel } from "@/views/serp/TrackedSerpPanel";
import { LinkmapChecks } from "@/views/serp/LinkmapChecks";
import { toSerpLocation } from "@/lib/serp/location";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";
import { latestChecks } from "@/lib/market/client";

const selectClass =
  "h-9 w-full rounded-md border border-input bg-card px-2 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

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

type RunPhase = "idle" | "confirm" | "running" | "done" | "error";

interface ScopeChoice {
  scope: "local" | "state";
  locationCode?: number;
  locationName: string;
}

/** One scope as it will actually be billed: the keywords still due, and how many were left out as fresh. */
interface PlannedScope extends ScopeChoice {
  keywords: string[];
  fresh: number;
}

/** The jobs still waiting to be collected, kept current as they are written down and crossed off. */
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
  return {
    checked: (a?.checked ?? 0) + b.checked,
    errors: (a?.errors ?? 0) + b.errors,
    firstError: a?.firstError ?? b.firstError,
  };
}

/** Where this client is, for the free-text panel's defaults: its business address, else a tracked keyword's saved location. */
export interface PlaceDefaults {
  /** As typed, e.g. "Naples, FL". */
  local?: string;
  stateCode?: number;
}

function RunPanel({
  projectId,
  onRan,
  defaults,
  collapsible,
}: {
  projectId: string;
  onRan: () => void;
  defaults: PlaceDefaults;
  /** Start folded away: the tracked-keyword panel above is the main way in. */
  collapsible: boolean;
}) {
  const [open, setOpen] = React.useState(!collapsible);
  const [keywordsText, setKeywordsText] = React.useState("");
  const [runLocal, setRunLocal] = React.useState(true);
  const [localName, setLocalName] = React.useState("");
  // State-level is opt-in: ticked by default it silently doubled every run's cost.
  const [runState, setRunState] = React.useState(false);
  // No state until the client's is known or one is picked: a fixed default
  // (it was Pennsylvania) is the wrong state for almost every client.
  const [stateCode, setStateCode] = React.useState<number | undefined>(undefined);
  // The client's own place, once it has loaded — never over something typed.
  const touched = React.useRef(false);
  React.useEffect(() => {
    if (touched.current) return;
    if (defaults.local) setLocalName(defaults.local);
    if (defaults.stateCode) setStateCode(defaults.stateCode);
  }, [defaults.local, defaults.stateCode]);
  const resolvedLocal = localName.trim() ? toSerpLocation(localName) : null;
  const [device, setDevice] = React.useState<SerpDevice>("desktop");
  const [depth, setDepth] = useSerpDepth();
  const [recheck, setRecheck] = React.useState(false);

  const [phase, setPhase] = React.useState<RunPhase>("idle");
  const [estimate, setEstimate] = React.useState<{
    keywords: string[];
    scopes: PlannedScope[];
    device: SerpDevice;
    depth: number;
    cost: SerpEstimate;
  } | null>(null);
  const [pct, setPct] = React.useState(0);
  const [msg, setMsg] = React.useState("");
  const [result, setResult] = React.useState<SerpRunOutcome | null>(null);
  const [error, setError] = React.useState("");
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const stopRef = React.useRef(false);

  // A check started before this panel mounted — before a reload, or while the
  // operator was on another page — is collected here rather than forgotten.
  // Only ever re-polled: nothing on this path posts a paid job again.
  const inflight = useInflightSerpJobs();
  const attached = React.useRef(new Set<string>());
  const [resumeProgress, setResumeProgress] = React.useState<{ pct: number; msg: string } | null>(null);
  const [recovered, setRecovered] = React.useState<SerpRunOutcome | null>(null);
  const [resumeError, setResumeError] = React.useState<{ jobId?: string; message: string } | null>(null);
  // A job whose collection failed but which is kept written down (the token,
  // or a companion out of reach) is no longer being collected by this panel,
  // so it must not hold the "collecting" view open forever.
  const [failedJobs, setFailedJobs] = React.useState<ReadonlySet<string>>(() => new Set());
  const pending = inflight.filter((j) => !failedJobs.has(j.jobId));
  const resuming = phase !== "running" && pending.length > 0;

  React.useEffect(() => {
    // This panel's own run collects its jobs itself; attaching as well would
    // count them twice.
    if (phase === "running") return;
    for (const job of inflight) {
      if (attached.current.has(job.jobId)) continue;
      attached.current.add(job.jobId);
      collectSerpJob(job)
        .then((outcome) => setRecovered((prev) => addOutcome(prev, outcome)))
        .catch((e: unknown) => {
          setFailedJobs((prev) => new Set(prev).add(job.jobId));
          setResumeError({
            // A lost job is already crossed off; anything else stays written
            // down so it can be collected once the companion is back.
            jobId: e instanceof SerpJobLostError ? undefined : job.jobId,
            message: e instanceof Error ? e.message : String(e),
          });
        });
    }
    const first = inflight.find((j) => !failedJobs.has(j.jobId));
    if (!first) return;
    return watchSerpJob(first.jobId, (p, m) => setResumeProgress({ pct: p, msg: m }));
  }, [inflight, phase, failedJobs]);

  function buildScopes(): ScopeChoice[] | string {
    const scopes: ScopeChoice[] = [];
    if (runLocal) {
      if (!localName.trim()) return 'Enter a place, e.g. "Naples, FL".';
      // "Naples, FL" is sent as DataForSEO's "Naples,Florida,United States";
      // anything it cannot read is sent as typed, as before.
      scopes.push({ scope: "local", locationName: resolvedLocal?.locationName ?? localName.trim() });
    }
    if (runState) {
      const state = US_STATES.find((s) => s.code === stateCode);
      if (!state) return "Pick a state.";
      scopes.push({ scope: "state", locationCode: state.code, locationName: state.locationName });
    }
    if (scopes.length === 0) return "Choose Local, State, or both.";
    return scopes;
  }

  async function onEstimate() {
    setError("");
    setResult(null);
    const keywords = parseKeywords(keywordsText);
    if (keywords.length === 0) {
      setError("Enter at least one keyword.");
      return;
    }
    const scopes = buildScopes();
    if (typeof scopes === "string") {
      setError(scopes);
      return;
    }
    // Every keyword is billed again on every run, so one this exact check
    // answered in the last 12 hours is left out unless asked for. The device
    // is fixed here too: the estimate is what gets run.
    const planned: PlannedScope[] = [];
    try {
      for (const s of scopes) {
        const fresh = recheck
          ? new Set<string>()
          : await freshSerpKeywords(projectId, {
              locationScope: s.scope,
              locationCode: s.locationCode,
              locationName: s.locationName,
              device,
              depth,
            });
        const due = keywords.filter((k) => !fresh.has(k.toLowerCase()));
        planned.push({ ...s, keywords: due, fresh: keywords.length - due.length });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return;
    }
    const count = planned.reduce((n, s) => n + s.keywords.length, 0);
    setEstimate({ keywords, scopes: planned, device, depth, cost: estimateSerpRun(count, depth) });
    setPhase("confirm");
  }

  async function onRun() {
    if (!estimate) return;
    setPhase("running");
    setPct(0);
    setMsg("");
    setError("");
    stopRef.current = false;
    const runs = estimate.scopes.filter((s) => s.keywords.length > 0);
    let checked = 0;
    let errors = 0;
    let firstError: string | undefined;
    let stopped = false;
    let aborted: boolean | undefined;
    for (let i = 0; i < runs.length; i++) {
      const s = runs[i];
      const label = s.scope === "local" ? "Local" : "State";
      if (stopRef.current) {
        // Stopped between scopes: the next one was simply never posted.
        stopped = true;
        aborted = true;
        break;
      }
      try {
        const res = await runSerpChecks(
          {
            projectId,
            keywords: s.keywords,
            locationScope: s.scope,
            locationCode: s.locationCode,
            locationName: s.locationName,
            device: estimate.device,
            depth: estimate.depth,
          },
          (p, m) => {
            setPct(Math.round(((i + p / 100) / runs.length) * 100));
            setMsg(`${label}: ${m}`);
          },
        );
        checked += res.checked;
        errors += res.errors;
        firstError ??= res.firstError;
        if (res.stopped) {
          stopped = true;
          aborted = res.aborted;
          break;
        }
      } catch (e) {
        // A later scope failing — the daily spend ceiling, most often — must
        // not hide the scope that already ran and was paid for. Reported as a
        // plain error, it read as "nothing happened" and got run again.
        setError(`${label}: ${e instanceof Error ? e.message : String(e)}`);
        if (checked > 0) {
          setResult({ checked, errors, firstError });
          setPhase("done");
          onRan();
        } else {
          setPhase("error");
        }
        return;
      }
    }
    setResult({ checked, errors, firstError, stopped, aborted });
    setPhase("done");
    onRan();
  }

  function onStop() {
    stopRef.current = true;
    for (const job of inflight) stopSerpJob(job.jobId);
  }

  function reset() {
    setPhase("idle");
    setEstimate(null);
    setError("");
    setResult(null);
  }

  function dismissRecovered() {
    setRecovered(null);
    setResumeError(null);
    setResumeProgress(null);
  }

  const busy = phase === "running";
  const resumingJob = resuming ? pending[0] : undefined;

  if (!open && !busy && !resumingJob) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-left shadow-soft hover:bg-accent/40"
      >
        <span>
          <span className="flex items-center gap-1.5 text-sm font-semibold">
            <ChevronRight className="h-4 w-4" /> Check other keywords
          </span>
          <span className="mt-0.5 block pl-5 text-xs text-muted-foreground">Any keyword list, at a place or a whole state.</span>
        </span>
      </button>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border bg-card p-4 shadow-soft">
      {/* Wraps like PageHeader: beside the settings button on a phone, the
          title and its line of text got ~130px, one or two words a line. */}
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-[14rem] flex-1">
          <button
            type="button"
            onClick={() => collapsible && setOpen(false)}
            className={cn("flex items-center gap-1.5 text-sm font-semibold", collapsible && "hover:underline")}
            disabled={!collapsible}
          >
            {collapsible && <ChevronDown className="h-4 w-4" />} Check other keywords
          </button>
          <p className={cn("mt-0.5 text-xs text-muted-foreground", collapsible && "pl-5")}>
            One list, checked at a place and/or a whole US state. Organic rank and the local pack come back together.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
          <ShieldCheck className="h-4 w-4" /> DataForSEO settings
        </Button>
      </div>

      <textarea
        value={keywordsText}
        onChange={(e) => setKeywordsText(e.target.value)}
        placeholder={"One keyword per line, e.g.\nceramic coating near me"}
        rows={3}
        disabled={busy}
        className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
      />

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border p-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={runLocal}
              onChange={(e) => setRunLocal(e.target.checked)}
              disabled={busy}
              className="h-4 w-4 rounded border-input"
            />
            Local
          </label>
          <p className="mt-1 text-xs text-muted-foreground">A specific place — city, neighborhood, or "near me" granularity.</p>
          <Input
            value={localName}
            onChange={(e) => {
              touched.current = true;
              setLocalName(e.target.value);
            }}
            placeholder="City, ST — e.g. Naples, FL"
            disabled={busy || !runLocal}
            className="mt-2"
          />
          {runLocal && localName.trim() && (
            <p className={cn("mt-1 text-[11px]", resolvedLocal ? "text-muted-foreground" : "text-amber-700")}>
              {resolvedLocal ? `Checked as ${resolvedLocal.locationName}` : "Not a place this can read — it will be sent to DataForSEO as typed."}
            </p>
          )}
        </div>

        <div className="rounded-lg border p-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={runState}
              onChange={(e) => setRunState(e.target.checked)}
              disabled={busy}
              className="h-4 w-4 rounded border-input"
            />
            State-level
          </label>
          <p className="mt-1 text-xs text-muted-foreground">
            Statewide organic snapshot — local_pack, if Google shows one, reflects one representative point in the
            state, not true statewide coverage (see the tooltip on the Local pack column).
          </p>
          <select
            value={stateCode ?? ""}
            onChange={(e) => {
              touched.current = true;
              setStateCode(e.target.value ? Number(e.target.value) : undefined);
            }}
            disabled={busy || !runState}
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

      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs font-medium text-muted-foreground">Device</span>
        <Segmented
          options={[
            { value: "desktop", label: "Desktop" },
            { value: "mobile", label: "Mobile" },
          ]}
          value={device}
          onChange={setDevice}
          disabled={busy}
          label="Device"
        />
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <input
            type="checkbox"
            checked={recheck}
            onChange={(e) => setRecheck(e.target.checked)}
            disabled={busy}
            className="h-3.5 w-3.5 rounded border-input"
          />
          Re-check keywords already checked in the last 12 hours
        </label>
        <DepthPicker value={depth} onChange={setDepth} disabled={busy} />
      </div>

      {resumingJob && (
        <div className="space-y-1.5 rounded-md border bg-muted/30 px-3 py-2">
          <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span className="min-w-0">
              Collecting a check that was already running — {resumingJob.keywordCount} keyword
              {resumingJob.keywordCount === 1 ? "" : "s"} · {resumingJob.locationScope === "local" ? "Local" : "State"}:{" "}
              {resumingJob.locationName}
              {resumingJob.projectId !== projectId ? " · for another client" : ""}. Nothing is re-run; its results are
              only fetched.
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
        <div className="flex items-center justify-between gap-3">
          <span className={"min-w-0 text-xs " + (resumeError ? "text-amber-700" : "text-emerald-700")}>
            {recovered &&
              `Collected ${recovered.checked} SERP${recovered.checked === 1 ? "" : "s"} from the earlier run${
                recovered.errors ? ` · ${recovered.errors} error${recovered.errors === 1 ? "" : "s"}` : "."
              } `}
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
        <Button onClick={() => void onEstimate()} disabled={!keywordsText.trim()}>
          <Search className="h-4 w-4" /> Estimate & run
        </Button>
      )}

      {phase === "confirm" && estimate && (
        <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/30 px-3 py-2">
          <span className="min-w-0 text-xs text-muted-foreground">
            {estimate.cost.count === 0
              ? `Nothing to check — every keyword already has a check from the last 12 hours at ${estimate.scopes.length === 1 ? "this location" : "these locations"} at least as deep as top ${estimate.depth} — picking a shallower depth doesn't force a new one. Tick "Re-check" to run them anyway.`
              : `${estimate.scopes
                  .map(
                    (s) =>
                      `${s.scope === "local" ? "Local" : "State"}: ${s.keywords.length} keyword${s.keywords.length === 1 ? "" : "s"}${
                        s.fresh ? ` (${s.fresh} already at least top ${estimate.depth} in the last 12h, skipped)` : ""
                      }`,
                  )
                  .join(" · ")} = ${estimate.cost.count} check${estimate.cost.count === 1 ? "" : "s"} of the top ${estimate.depth} · est. $${estimate.cost.estUsd.toFixed(4)}`}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size="sm" onClick={reset}>
              Cancel
            </Button>
            <Button size="sm" onClick={() => void onRun()} disabled={estimate.cost.count === 0}>
              <Search className="h-4 w-4" /> Run check
            </Button>
          </div>
        </div>
      )}

      {phase === "running" && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{msg || "Checking…"}</span>
            <div className="flex items-center gap-2">
              <span>{pct}%</span>
              {/* Keeps what has come back and asks the companion to post
                  nothing more. Batches it has already posted are billed. */}
              <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={onStop}>
                Stop
              </Button>
            </div>
          </div>
          <Progress value={pct} />
        </div>
      )}

      {phase === "done" && result && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-emerald-700">
            {result.stopped ? "Stopped — kept" : "Checked"} {result.checked} SERP{result.checked === 1 ? "" : "s"}
            {result.errors ? ` · ${result.errors} error${result.errors === 1 ? "" : "s"}${result.firstError ? `: ${result.firstError}` : ""}` : "."}
            {result.stopped &&
              (result.aborted
                ? " Nothing more will be posted."
                : " This companion could not cancel the job, so batches it had already queued may still be billed.")}
          </span>
          <Button variant="ghost" size="sm" onClick={reset}>
            Done
          </Button>
        </div>
      )}

      {(phase === "error" || error) && (
        <div className="flex items-center justify-between gap-3">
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

export function SerpTracker() {
  const { projectId } = useAppState();
  const project = useLiveQuery(() => (projectId ? db.project.get(projectId) : undefined), [projectId]);
  const [selected, setSelected] = React.useState<SerpCheckRow | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  // The rows the table shows after its search and filters: "Check again" re-runs those searches.
  const [visible, setVisible] = React.useState<SerpCheckRow[]>([]);
  const { balance, refresh: refreshBalance } = useDfsBalance();

  const checks = useLiveQuery(
    () => (projectId ? db.serpCheck.where("projectId").equals(projectId).reverse().sortBy("checkedAt") : []),
    [projectId],
  );

  const projectDomain = project ? domainFor(project) : undefined;
  // A pack listing can be the client's with no website on it — matched on the
  // Business Profile's own phone and name instead (see ListingIdentity).
  const phone = project?.business?.telephone;
  const gbpName = project?.business?.gmbName;
  const identity: ListingIdentity | undefined = React.useMemo(
    () => (phone || gbpName ? { phone, name: gbpName } : undefined),
    [phone, gbpName],
  );

  const rows: SerpCheckRow[] = React.useMemo(
    () => (checks ?? []).map((c) => ({ ...c, domainMatch: matchDomainInItems(c.items, projectDomain, identity) })),
    [checks, projectDomain, identity],
  );

  // Scheduled checks are written on the server and reach this table through the vault, a little later. With none here yet,
  // the server is asked, so "No checks yet" is never said of a client whose checks are already running.
  const [onServer, setOnServer] = React.useState<{ projectId: string; n: number } | null>(null);
  const empty = checks !== undefined && checks.length === 0;
  React.useEffect(() => {
    if (!projectId || !empty) return;
    let alive = true;
    latestChecks(projectId).then(
      (c) => alive && setOnServer({ projectId, n: c.length }),
      () => alive && setOnServer(null),
    );
    return () => {
      alive = false;
    };
  }, [projectId, empty]);
  const serverChecks = onServer?.projectId === projectId ? onServer.n : 0;

  // Resolve the sidebar's row LIVE, not from a stale click-time snapshot.
  const selectedLive = React.useMemo(
    () => (selected ? rows.find((r) => r.id === selected.id) ?? null : null),
    [rows, selected],
  );

  // Every check of the open one's search (keyword, place, device): its position history in the sheet.
  const history = React.useMemo(() => {
    if (!selectedLive) return [];
    const k = (r: SerpCheckRow) => `${r.keyword.trim().toLowerCase()}|${r.locationName.trim().toLowerCase()}|${r.device}`;
    const want = k(selectedLive);
    return rows.filter((r) => k(r) === want);
  }, [rows, selectedLive]);

  // The client's own place, for the free-text panel.
  const firstTrackedLocation = useLiveQuery(
    async () => (projectId ? (await db.trackedKeyword.where("projectId").equals(projectId).toArray()).find((k) => k.status === "active" && k.location)?.location : undefined),
    [projectId],
  );
  const hasTracked = useLiveQuery(
    async () => (projectId ? (await db.trackedKeyword.where("projectId").equals(projectId).filter((k) => k.status === "active").count()) > 0 : false),
    [projectId],
  );
  const defaults: PlaceDefaults = React.useMemo(() => {
    const b = project?.business;
    const typed = b?.addressLocality && b?.addressRegion ? `${b.addressLocality}, ${b.addressRegion}` : firstTrackedLocation;
    const loc = toSerpLocation(typed);
    const stateName = loc?.locationName.split(",")[loc.scope === "state" ? 0 : 1];
    const st = US_STATES.find((x) => x.name === stateName);
    return { local: loc?.scope === "local" ? typed : undefined, stateCode: st?.code };
  }, [project?.business, firstTrackedLocation]);

  if (!projectId) {
    return (
      <FillView>
        <PageHeader title="SERP Tracker" />
        <EmptyState
          icon={Search}
          title="Select or create a project first"
          description="SERP checks belong to one client's keywords and domain — pick a project from the sidebar."
        />
      </FillView>
    );
  }

  // The history table scrolls itself inside a box sized to its rows (within
  // limits). As the last flex child of a fixed-height page it was squeezed to
  // a sliver under the two panels — "2 rows" and half of one visible.
  const tableHeight = `clamp(16rem, ${130 + rows.length * 44}px, 70vh)`;

  return (
    <ScrollView>
      <PageHeader
        title="SERP Tracker"
        subtitle="Real Google results for this client's keywords: organic rank and the local pack, at a place or statewide (DataForSEO)."
      />
      {balance && (
        <p className="-mt-2 text-xs text-muted-foreground">
          {balance.ok ? (
            <>
              DataForSEO balance <span className="font-medium text-foreground tabular-nums">{fmtUsd(balance.balanceUsd)}</span> · as of {new Date(balance.at).toLocaleTimeString()}
              <button type="button" className="ml-2 underline" onClick={() => void refreshBalance()}>
                Refresh
              </button>
            </>
          ) : (
            <>DataForSEO balance unknown: {balance.message}</>
          )}
        </p>
      )}

      <TrackedSerpPanel projectId={projectId} projectDomain={projectDomain} identity={identity} />

      {/* The searches LinkMap's Planning workspace asks for (contract §15.1): shown only when there are some; the owner runs them. */}
      <LinkmapChecks projectId={projectId} defaultPlace={defaults.local} />

      {hasTracked !== undefined && (
        <RunPanel key={projectId} projectId={projectId} onRan={() => void refreshBalance()} defaults={defaults} collapsible={!!hasTracked} />
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Check history</h2>
        {rows.length === 0 ? (
          <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground shadow-soft">
            {serverChecks > 0
              ? `The server holds scheduled checks for ${serverChecks} keyword${serverChecks === 1 ? "" : "s"}; they appear here after the next sync (Rank Tracker reads them now).`
              : "No checks yet. Check the tracked keywords above, or any other list."}
          </p>
        ) : (
          <div style={{ height: tableHeight }}>
        <DataTable<SerpCheckRow>
          data={rows}
          columns={serpCheckColumns}
          getRowId={(r) => r.id}
          searchText={(r) => `${r.keyword} ${r.locationName}`}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search checks by keyword or location…"
          exportName="ranklens-serp-tracker"
          totalCount={rows.length}
          onVisibleRowsChange={setVisible}
          toolbarLeft={<CheckAgain checks={visible.filter((r) => !r.error)} label={visible.length < rows.length ? "Check these again" : "Check all again"} onDone={() => void refreshBalance()} />}
          onRowClick={(r) => {
            setSelected(r);
            setSheetOpen(true);
          }}
        />
          </div>
        )}
      </section>

      <SerpDetailSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        check={selectedLive}
        projectDomain={projectDomain}
        identity={identity}
        history={history}
        onPick={(r) => setSelected(r)}
      />
    </ScrollView>
  );
}
