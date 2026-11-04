// ---------------------------------------------------------------------------
// "Check again": runs a stored SERP check once more, the same way it was run (keyword, place, point, device, depth), as a NEW
// check. Nothing is overwritten: every check stays in the history, so positions can be followed over time. PAID: the price is
// shown first and spent only on the second click, through the same runSerpChecks path (and daily spend limit) as every check.
// Used for one check (its detail sheet) and for the rows the history table shows (one per keyword, place and device).
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { Select } from "@/components/ui/field";
import { adoptServerJobs, collectSerpJob, estimateSerpRun, inflightSerpJobs, runSerpChecks, subscribeInflightSerpJobs, watchSerpJob, type InflightSerpJob, type SerpRunOutcome } from "@/lib/serp/serpCheck";
import { LEGACY_SERP_DEPTH, normalizeSerpDepth } from "@/lib/serp/depth";
import type { SerpCheck, SerpCheckedFrom } from "@/lib/serp/types";
import { fetchDfsBalance } from "@/lib/serp/balance";
import { fmtMoney } from "@/lib/ui/format";

/** How a check was run: two checks with the same key are re-run in one batch. */
function runKey(c: SerpCheck, depth?: number): string {
  return [c.locationScope, c.locationCode ?? "", c.locationName.trim().toLowerCase(), c.device, depthOf(c, depth), c.askedLocation?.locationCoordinate ?? ""].join("|");
}
/** One search, whatever its newest check: keyword, place and device. */
const searchKeyOf = (c: SerpCheck) => [c.keyword.trim().toLowerCase(), c.locationScope, c.locationCode ?? "", c.locationName.trim().toLowerCase(), c.device].join("|");
/** The depth a re-run reads: the check's own, or deeper when `depth` asks for more (never shallower). */
const depthOf = (c: SerpCheck, depth?: number) => Math.max(normalizeSerpDepth(c.depth ?? LEGACY_SERP_DEPTH), depth ? normalizeSerpDepth(depth) : 0);

/**
 * The searches to re-run: one per keyword, place and device, run the way its NEWEST check was (its depth and point). An older check
 * of the same search, even one run deeper or from another point, adds nothing: it is the same search, so it is checked once.
 */
export function searchesOf(rows: readonly SerpCheck[]): SerpCheck[] {
  const newest = new Map<string, SerpCheck>();
  for (const c of rows) {
    const k = [c.keyword.trim().toLowerCase(), c.locationScope, c.locationCode ?? "", c.locationName.trim().toLowerCase(), c.device].join("|");
    const cur = newest.get(k);
    if (!cur || c.checkedAt > cur.checkedAt) newest.set(k, c);
  }
  return [...newest.values()];
}

/** Which devices a re-check runs on: both by default (2026-11-03: checks ran on one device and nobody knew), or one. */
export type DeviceChoice = "both" | "desktop" | "mobile";
const DEVICE_CHOICE_LABEL: Record<DeviceChoice, string> = { both: "Computer and phone", desktop: "Computer only", mobile: "Phone only" };

/**
 * The searches to run for a device choice: each given search on the chosen device(s). A search the other device already has keeps its own
 * newest check (its depth and point); one it lacks is made like the one given, on the other device.
 */
export function searchesOnDevices(rows: readonly SerpCheck[], choice: DeviceChoice): SerpCheck[] {
  const have = searchesOf(rows);
  const wanted: ("desktop" | "mobile")[] = choice === "both" ? ["desktop", "mobile"] : [choice];
  const byKey = new Map(have.map((c) => [searchKeyOf(c), c]));
  const out = new Map<string, SerpCheck>();
  for (const c of have) {
    for (const device of wanted) {
      const twin = byKey.get(searchKeyOf({ ...c, device })) ?? { ...c, device };
      out.set(searchKeyOf(twin), twin);
    }
  }
  return [...out.values()];
}

/** " on computer + phone": the devices a set of searches runs on, for the button that spends. */
const devicesNote = (rows: readonly SerpCheck[]) => {
  const d = new Set(rows.map((c) => c.device));
  return d.size > 1 ? " on computer + phone" : d.has("mobile") ? " on a phone" : d.has("desktop") ? " on a computer" : "";
};

export function CheckAgain({ checks, label = "Check again", depth, expand = true, onDone }: { checks: readonly SerpCheck[]; label?: string; /** Read at least this many results (Check deeper). */ depth?: number; /** Offer the device choice and run each search on both devices by default; false runs exactly the searches given (Check deeper). */ expand?: boolean; onDone?: (o: SerpRunOutcome & { spentUsd?: number | null }) => void }) {
  const [choice, setChoice] = React.useState<DeviceChoice>("both");
  const searches = React.useMemo(() => (expand ? searchesOnDevices(checks, choice) : searchesOf(checks)), [checks, choice, expand]);
  const [phase, setPhase] = React.useState<"idle" | "running" | "done">("idle");
  const [msg, setMsg] = React.useState("");
  const [error, setError] = React.useState("");
  const [result, setResult] = React.useState<SerpRunOutcome | null>(null);
  // DataForSEO's balance just before and just after the run: the difference is what the run really cost.
  const [balances, setBalances] = React.useState<{ before: number | null; after: number | null } | null>(null);
  const cost = searches.reduce((sum, c) => sum + estimateSerpRun(1, depthOf(c, depth)).estUsd, 0);
  // The searches' identity, not their newest check's id: the new check lands in `checks` as soon as it is stored, and that must not wipe the note that says so.
  const key = `${searches.map(searchKeyOf).join(",")}|${depth ?? ""}`;
  React.useEffect(() => {
    setPhase("idle");
    setError("");
    setResult(null);
  }, [key]);

  // A check for this search that is already running on the server (the page was reloaded, or another tab started it): shown as waiting, collected, never bought again.
  const projectId = checks[0]?.projectId;
  const [waitingJob, setWaitingJob] = React.useState<InflightSerpJob | null>(null);
  const attached = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (!projectId) return;
    const mine = new Set(searches.map((c) => c.keyword.trim().toLowerCase()));
    const look = () => setWaitingJob(inflightSerpJobs().find((j) => j.server && j.projectId === projectId && (j.keywords ?? []).some((k) => mine.has(k.trim().toLowerCase()))) ?? null);
    look();
    const off = subscribeInflightSerpJobs(look);
    void adoptServerJobs(projectId);
    return off;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, key]);
  React.useEffect(() => {
    if (!waitingJob || phase !== "idle" || attached.current.has(waitingJob.jobId)) return;
    attached.current.add(waitingJob.jobId);
    setPhase("running");
    setMsg("Waiting for Google's answer (this check was started earlier)…");
    const off = watchSerpJob(waitingJob.jobId, (_p, m) => setMsg(m));
    collectSerpJob(waitingJob)
      .then((o) => {
        setResult(o);
        setPhase("done");
        onDone?.(o);
      })
      .catch((e) => {
        setError(e instanceof Error ? e.message : String(e));
        setPhase("idle");
      })
      .finally(off);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waitingJob, phase]);
  if (!searches.length) return null;

  async function run() {
    setPhase("running");
    setError("");
    setBalances(null);
    const before = await fetchDfsBalance(true).then((b) => b.balanceUsd, () => null);
    const groups = new Map<string, SerpCheck[]>();
    for (const c of searches) groups.set(runKey(c, depth), [...(groups.get(runKey(c, depth)) ?? []), c]);
    const out: SerpRunOutcome = { checked: 0, errors: 0 };
    let i = 0;
    try {
      for (const g of groups.values()) {
        i++;
        const c0 = g[0];
        const coordinate = c0.askedLocation?.locationCoordinate;
        // Checked from a ZIP the first time (and the list had it): checked from that same ZIP again.
        const zipAsked = c0.askedLocation?.zip && !c0.askedLocation.placeFallback && c0.askedLocation.locationName ? { zip: c0.askedLocation.zip, locationName: c0.askedLocation.locationName } : null;
        const from: SerpCheckedFrom = c0.checkedFrom ?? c0.askedLocation?.from ?? { kind: "point", label: coordinate ?? c0.locationName };
        const res = await runSerpChecks(
          {
            projectId: c0.projectId,
            keywords: g.map((c) => c.keyword),
            locationScope: c0.locationScope,
            locationCode: c0.locationCode,
            locationName: c0.locationName,
            device: c0.device,
            depth: depthOf(c0, depth),
            action: depth ? "Check deeper" : "Check again",
            // Checked from an exact point the first time: checked from that same point again.
            ...(coordinate ? { points: Object.fromEntries(g.map((c) => [c.keyword, { coordinate, from }])) } : zipAsked ? { points: Object.fromEntries(g.map((c) => [c.keyword, { zip: zipAsked, from }])) } : {}),
          },
          (_p, m) => setMsg(groups.size > 1 ? `${i} of ${groups.size}: ${m}` : m),
        );
        out.checked += res.checked;
        out.errors += res.errors;
        out.firstError ??= res.firstError;
        if (res.stopped) break;
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    const after = before != null ? await fetchDfsBalance(true).then((b) => b.balanceUsd, () => null) : null;
    setBalances({ before, after });
    setResult(out);
    setPhase("done");
    onDone?.({ ...out, spentUsd: before != null && after != null ? +(before - after).toFixed(4) : null });
  }

  const n = searches.length;
  const what = n === 1 ? "this search" : `${n} searches`;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {phase === "idle" && (
        <>
          {expand && (
            <Select size="sm" value={choice} onChange={(e) => setChoice(e.target.value as DeviceChoice)} aria-label="Which devices to check">
              {(Object.keys(DEVICE_CHOICE_LABEL) as DeviceChoice[]).map((c) => (
                <option key={c} value={c}>
                  {DEVICE_CHOICE_LABEL[c]}
                </option>
              ))}
            </Select>
          )}
        <ConfirmCost
          size="sm"
          variant="outline"
          icon={<RefreshCw aria-hidden />}
          // The label can be long ("Check again on computer + phone (2) · about $0.0024"): it wraps inside the button on a phone rather than widen the page.
          className="h-auto min-h-8 max-w-full !whitespace-normal py-1 text-left"
          label={`${label}${devicesNote(searches)}${n > 1 ? ` (${n})` : ""}`}
          cost={`about ${fmtMoney(cost)}`}
          title={depth ? `Run ${what} again on Google reading the top ${depth}, and keep the new result next to the old ones` : `Run ${what} again on Google, the same way as before, and keep the new result next to the old ones`}
          onConfirm={run}
        />
        </>
      )}
      {phase === "running" && (
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {msg || "Checking…"}
        </span>
      )}
      {phase === "done" && result && (
        <Note
          tone={result.errors ? "warning" : "good"}
          actions={
            <Button type="button" variant="link" size="sm" onClick={() => setPhase("idle")}>
              Check again
            </Button>
          }
        >
          <span title={result.firstError}>
            {result.checked} checked{result.errors ? `, ${result.errors} failed (hover for why)` : ""}.
          </span>{" "}
          The new result{result.checked === 1 ? " is" : "s are"} in the history; the old ones stay.
          {result.pending ? ` ${result.pending} more ${result.pending === 1 ? "is" : "are"} still on the way from Google: the server stores each one when it arrives.` : ""}
          {balances?.before != null && balances.after != null && (
            <> DataForSEO balance ${balances.before.toFixed(4)} → ${balances.after.toFixed(4)} (spent {fmtMoney(Math.max(0, balances.before - balances.after))}).</>
          )}
        </Note>
      )}
      {error && <Note tone="bad">Couldn't finish checking: {error}</Note>}
    </div>
  );
}

/** The depths "Check deeper" offers. */
const DEEPER = [20, 30, 40, 50, 100] as const;

/**
 * "Check deeper": the searches whose newest good check did not find the client (and read fewer than 100 results), run again reading
 * more, so "Not in top 20" becomes "#34" or "Not in top 100". Paid like Check again (price first, second click); found deeper, the
 * keyword's own tracking depth can be set to match (SERP Tracker → keyword → Checks; MCP set_keyword_depth).
 */
export function CheckDeeper({ checks, onDone }: { checks: readonly (SerpCheck & { domainMatch?: { organicPosition?: number; featuredSnippet?: boolean } })[]; onDone?: (o: SerpRunOutcome & { spentUsd?: number | null }) => void }) {
  const notFound = React.useMemo(
    () => searchesOf(checks.filter((c) => !c.error)).filter((c) => (c as (typeof checks)[number]).domainMatch?.organicPosition == null && !(c as (typeof checks)[number]).domainMatch?.featuredSnippet && normalizeSerpDepth(c.depth ?? LEGACY_SERP_DEPTH) < 100),
    [checks],
  );
  const read = notFound.length ? Math.min(...notFound.map((c) => normalizeSerpDepth(c.depth ?? LEGACY_SERP_DEPTH))) : 0;
  const choices = DEEPER.filter((d) => d > read);
  const [depth, setDepth] = React.useState<number>(0);
  const pick = choices.includes(depth as (typeof DEEPER)[number]) ? depth : choices.find((d) => d >= 50) ?? choices[choices.length - 1] ?? 100;
  if (!notFound.length) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Select size="sm" value={pick} onChange={(e) => setDepth(Number(e.target.value))} aria-label="How many results to read">
        {choices.map((d) => (
          <option key={d} value={d}>
            Top {d}
          </option>
        ))}
      </Select>
      <CheckAgain checks={notFound} depth={pick} expand={false} label={notFound.length === 1 ? "Check deeper" : "Check the not found deeper"} onDone={onDone} />
    </div>
  );
}
