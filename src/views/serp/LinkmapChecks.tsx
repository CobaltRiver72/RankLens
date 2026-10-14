// "LinkMap asks for these checks" (docs/LINKMAP-API-CONTRACT.md §15.1): the Google searches LinkMap's Planning workspace wants checked, with the
// total price and one Run button. LinkMap can only ask; this is the owner's own estimate → confirm → run, the same path as "Check a search" (the
// companion's SERP job, through the server's spend guard). Each search is read to the top 10, which is all LinkMap uses. A request is answered
// when its check lands on the server; the owner can also decline one.

import * as React from "react";
import { Loader2, Search } from "lucide-react";
import { lmDeclineSerpRequest, lmSerpRequests, type LmSerpRequest } from "@/lib/linkmap/client";
import { estimateSerpRun, freshSerpKeywords, runSerpChecks } from "@/lib/serp/serpCheck";
import { toSerpLocation } from "@/lib/serp/location";
import { Button } from "@/components/ui/button";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { fmtMoney } from "@/lib/ui/format";

const DEPTH = 10;

interface Group {
  locationName: string;
  device: "desktop" | "mobile";
  requests: LmSerpRequest[];
  /** Left out: a check this recent already answers them. */
  fresh: number;
}

export function LinkmapChecks({ projectId, defaultPlace }: { projectId: string; /** The client's own place, as typed ("Naples, FL"), for a request that names none. */ defaultPlace?: string }) {
  const [open, setOpen] = React.useState<LmSerpRequest[] | null>(null);
  const [error, setError] = React.useState("");
  const [phase, setPhase] = React.useState<"idle" | "confirm" | "running" | "done">("idle");
  const [plan, setPlan] = React.useState<{ groups: Group[]; count: number; skipped: LmSerpRequest[] } | null>(null);
  const [msg, setMsg] = React.useState("");
  const [done, setDone] = React.useState("");
  // The look-again 30 seconds after a run: cleared with the page (or the client), so it never sets state afterwards.
  const timer = React.useRef<number | undefined>(undefined);

  const load = React.useCallback(async () => {
    try {
      const r = await lmSerpRequests(projectId);
      setOpen(r.open);
    } catch (e) {
      setOpen([]);
      setError(`Couldn't read LinkMap's requests. ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [projectId]);
  React.useEffect(() => {
    setPhase("idle");
    setPlan(null);
    setDone("");
    setError("");
    setOpen(null);
    void load();
    return () => window.clearTimeout(timer.current);
  }, [load]);

  if (open === null || (open.length === 0 && !done && !error)) return null;

  const placeOf = (r: LmSerpRequest) => toSerpLocation(r.location ?? defaultPlace)?.locationName ?? (r.location ?? defaultPlace ?? "").trim();
  const total = estimateSerpRun(open.length, DEPTH);

  async function onEstimate() {
    setError("");
    const groups = new Map<string, Group>();
    const skipped: LmSerpRequest[] = [];
    for (const r of open ?? []) {
      const place = placeOf(r);
      if (!place) {
        skipped.push(r);
        continue;
      }
      const k = `${place}|${r.device}`;
      const g = groups.get(k) ?? { locationName: place, device: r.device, requests: [], fresh: 0 };
      g.requests.push(r);
      groups.set(k, g);
    }
    // A search checked in the last 12 hours at this place and device is not bought again.
    const planned: Group[] = [];
    try {
      for (const g of groups.values()) {
        const scope = toSerpLocation(g.locationName);
        const fresh = await freshSerpKeywords(projectId, { locationScope: scope?.scope ?? "local", locationCode: scope?.locationCode, locationName: g.locationName, device: g.device, depth: DEPTH });
        const due = g.requests.filter((r) => !fresh.has(r.query.trim().toLowerCase()));
        planned.push({ ...g, requests: due, fresh: g.requests.length - due.length });
      }
    } catch (e) {
      setError(`Couldn't work out the price. ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    setPlan({ groups: planned, count: planned.reduce((n, g) => n + g.requests.length, 0), skipped });
    setPhase("confirm");
  }

  async function onRun() {
    if (!plan) return;
    setPhase("running");
    setError("");
    let checked = 0;
    let errors = 0;
    let firstError: string | undefined;
    for (const [i, g] of plan.groups.filter((x) => x.requests.length > 0).entries()) {
      const scope = toSerpLocation(g.locationName);
      try {
        const res = await runSerpChecks(
          { projectId, keywords: [...new Set(g.requests.map((r) => r.query.trim()))], locationScope: scope?.scope ?? "local", locationCode: scope?.locationCode, locationName: g.locationName, device: g.device, depth: DEPTH, action: "Checks for LinkMap" },
          (p, m) => setMsg(`${g.locationName}${plan.groups.length > 1 ? ` (${i + 1})` : ""}: ${m} ${Math.round(p)}%`),
        );
        checked += res.checked;
        errors += res.errors;
        firstError ??= res.firstError;
        if (res.stopped) break;
      } catch (e) {
        // A later group failing (the daily ceiling, most often) must not hide the one that ran and was paid for.
        setError(`The checks at ${g.locationName} stopped: ${e instanceof Error ? e.message : String(e)}`);
        break;
      }
    }
    setDone(`Checked ${checked} search${checked === 1 ? "" : "es"}${errors ? ` · ${errors} error${errors === 1 ? "" : "s"}${firstError ? `: ${firstError}` : ""}` : ""}. LinkMap can read them in a minute or two.`);
    setPhase("done");
    setPlan(null);
    await load();
    // The checks reach the server through the vault a little after they are stored here: look again.
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void load(), 30_000);
  }

  return (
    <section className="space-y-3 rounded-xl border bg-card p-4 shadow-soft" aria-label="LinkMap asks for these checks">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">LinkMap asks for these checks</h2>
        {open.length > 0 && (
          <span className="text-xs text-muted-foreground">
            {open.length} search{open.length === 1 ? "" : "es"} · the top {DEPTH} each · about {fmtMoney(total.estUsd)} in all
          </span>
        )}
      </div>
      {open.length > 0 && (
        <ul className="divide-y text-sm">
          {open.map((r) => (
            <li key={r.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2">
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <div className="font-medium">{r.query}</div>
                <div className="text-xs text-muted-foreground">
                  {r.location || (defaultPlace ? `${defaultPlace} (the client's place)` : "no place set")} · {r.device}
                  {r.why ? ` · ${r.why}` : ""}
                </div>
                {r.page && <div className="break-all text-xs text-muted-foreground">For {r.page}</div>}
              </div>
              <Button
                variant="ghost"
                size="sm"
                disabled={phase === "running"}
                onClick={async () => {
                  try {
                    await lmDeclineSerpRequest(projectId, r.id);
                    setPhase("idle");
                    setPlan(null);
                    await load();
                  } catch (e) {
                    setError(`Couldn't decline that one. ${e instanceof Error ? e.message : String(e)}`);
                  }
                }}
              >
                Decline
              </Button>
            </li>
          ))}
        </ul>
      )}

      {phase === "idle" && open.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" onClick={() => void onEstimate()}>
            <Search /> See the price
          </Button>
          <span className="text-xs text-muted-foreground">Nothing is bought until you confirm the price.</span>
        </div>
      )}

      {phase === "confirm" && plan && (
        <div className="space-y-3 border-t pt-3 text-sm">
          <p>
            {plan.count === 0
              ? "Nothing to check: every search already has a check from the last 12 hours."
              : `${plan.groups
                  .filter((g) => g.requests.length > 0)
                  .map((g) => `${g.requests.length} at ${g.locationName} (${g.device})${g.fresh ? `, ${g.fresh} already checked in the last 12h` : ""}`)
                  .join(" · ")} = ${plan.count} check${plan.count === 1 ? "" : "s"} of the top ${DEPTH}`}
          </p>
          {plan.skipped.length > 0 && (
            <Note tone="warning">
              {plan.skipped.length} request{plan.skipped.length === 1 ? " has" : "s have"} no place and the client has none saved, so {plan.skipped.length === 1 ? "it isn't" : "they aren't"} in this run. Check {plan.skipped.length === 1 ? "it" : "them"} from the Check now tab.
            </Note>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {plan.count > 0 && <ConfirmCost size="sm" icon={<Search aria-hidden />} label={`Check ${plan.count} search${plan.count === 1 ? "" : "es"}`} cost={`about ${fmtMoney(estimateSerpRun(plan.count, DEPTH).estUsd)}`} onConfirm={onRun} />}
            <Button size="sm" variant="ghost" onClick={() => setPhase("idle")}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {phase === "running" && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> {msg || "Checking…"}
        </p>
      )}
      {done && <Note tone="good">{done}</Note>}
      {error && <Note tone="bad">{error}</Note>}
    </section>
  );
}
