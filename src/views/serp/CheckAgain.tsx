// ---------------------------------------------------------------------------
// "Check again": runs a stored SERP check once more, the same way it was run (keyword, place, point, device, depth), as a NEW
// check. Nothing is overwritten: every check stays in the history, so positions can be followed over time. PAID: the price is
// shown first and spent only on the second click, through the same runSerpChecks path (and daily spend limit) as every check.
// Used for one check (its detail sheet) and for the rows the history table shows (one per keyword, place and device).
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { estimateSerpRun, runSerpChecks, type SerpRunOutcome } from "@/lib/serp/serpCheck";
import { LEGACY_SERP_DEPTH, normalizeSerpDepth } from "@/lib/serp/depth";
import type { SerpCheck, SerpCheckedFrom } from "@/lib/serp/types";
import { fetchDfsBalance, fmtUsd } from "@/lib/serp/balance";

/** How a check was run: two checks with the same key are re-run in one batch. */
function runKey(c: SerpCheck): string {
  return [c.locationScope, c.locationCode ?? "", c.locationName.trim().toLowerCase(), c.device, normalizeSerpDepth(c.depth ?? LEGACY_SERP_DEPTH), c.askedLocation?.locationCoordinate ?? ""].join("|");
}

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

export function CheckAgain({ checks, label = "Check again", onDone }: { checks: readonly SerpCheck[]; label?: string; onDone?: (o: SerpRunOutcome & { spentUsd?: number | null }) => void }) {
  const searches = React.useMemo(() => searchesOf(checks), [checks]);
  const [phase, setPhase] = React.useState<"idle" | "confirm" | "running" | "done">("idle");
  const [msg, setMsg] = React.useState("");
  const [error, setError] = React.useState("");
  const [result, setResult] = React.useState<SerpRunOutcome | null>(null);
  // DataForSEO's balance just before and just after the run: the difference is what the run really cost.
  const [balances, setBalances] = React.useState<{ before: number | null; after: number | null } | null>(null);
  const cost = searches.reduce((sum, c) => sum + estimateSerpRun(1, normalizeSerpDepth(c.depth ?? LEGACY_SERP_DEPTH)).estUsd, 0);
  const key = searches.map((c) => c.id).join(",");
  React.useEffect(() => {
    setPhase("idle");
    setError("");
    setResult(null);
  }, [key]);
  if (!searches.length) return null;

  async function run() {
    setPhase("running");
    setError("");
    setBalances(null);
    const before = await fetchDfsBalance(true).then((b) => b.balanceUsd, () => null);
    const groups = new Map<string, SerpCheck[]>();
    for (const c of searches) groups.set(runKey(c), [...(groups.get(runKey(c)) ?? []), c]);
    const out: SerpRunOutcome = { checked: 0, errors: 0 };
    let i = 0;
    try {
      for (const g of groups.values()) {
        i++;
        const c0 = g[0];
        const coordinate = c0.askedLocation?.locationCoordinate;
        const from: SerpCheckedFrom = c0.checkedFrom ?? c0.askedLocation?.from ?? { kind: "point", label: coordinate ?? c0.locationName };
        const res = await runSerpChecks(
          {
            projectId: c0.projectId,
            keywords: g.map((c) => c.keyword),
            locationScope: c0.locationScope,
            locationCode: c0.locationCode,
            locationName: c0.locationName,
            device: c0.device,
            depth: normalizeSerpDepth(c0.depth ?? LEGACY_SERP_DEPTH),
            action: "Check again",
            // Checked from an exact point the first time: checked from that same point again.
            ...(coordinate ? { points: Object.fromEntries(g.map((c) => [c.keyword, { coordinate, from }])) } : {}),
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
        <Button size="sm" variant="outline" onClick={() => setPhase("confirm")} title={`Run ${what} again on Google, the same way as before, and keep the new result next to the old ones`}>
          <RefreshCw className="mr-1 h-4 w-4" aria-hidden /> {label}
          {n > 1 ? ` (${n})` : ""} · ~{fmtUsd(cost)}
        </Button>
      )}
      {phase === "confirm" && (
        <>
          <Button size="sm" onClick={() => void run()}>
            Yes, check {what} · about {fmtUsd(cost)}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setPhase("idle")}>
            Cancel
          </Button>
        </>
      )}
      {phase === "running" && (
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> {msg || "Checking…"}
        </span>
      )}
      {phase === "done" && result && (
        <span className="text-xs text-muted-foreground">
          {result.checked} checked{result.errors ? `, ${result.errors} failed${result.firstError ? ` (${result.firstError})` : ""}` : ""}. The new result{result.checked === 1 ? " is" : "s are"} in the history; the old ones stay.
          {balances?.before != null && balances.after != null && (
            <> DataForSEO balance {fmtUsd(balances.before)} → {fmtUsd(balances.after)} (spent {fmtUsd(Math.max(0, balances.before - balances.after))}).</>
          )}
          <button type="button" className="ml-2 underline" onClick={() => setPhase("idle")}>
            Again
          </button>
        </span>
      )}
      {error && (
        <span role="alert" className="text-xs text-destructive">
          {error}
        </span>
      )}
    </div>
  );
}
