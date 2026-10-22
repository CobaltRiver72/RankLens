// ---------------------------------------------------------------------------
// Backlinks → Links → Enrich: the paid and free checks on the linking sites and links on screen, from ONE menu (docs/BACKLINKS-PLAN.md
// §2 "Header"). It replaces the two long bars that sat on top of Domains (domain rating, traffic) and All links (index checks).
// Each item says its price first; the exact price is worked out free and confirmed before anything is bought, as before.
//
//   • Domain rating — free.            • Traffic — 10 Ahrefs units a site.
//   • Verify indexing — DataForSEO, about $0.003 a page (standard).    • Collect paid results — free.
//
// The checks act on what is on screen (the filtered rows), so they can only ever shrink a purchase.
// ---------------------------------------------------------------------------

import * as React from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown, Download, Gauge, Loader2, ShieldCheck, Sparkles, TrendingUp } from "lucide-react";
import type { DomainEntity, LinkEntity } from "@/lib/backlinks/types";
import { checkCompanion, collectPaidResults, estimateVerify, verifyLinks } from "@/lib/backlinks/verify";
import type { VerifyEstimate } from "@/lib/backlinks/verify";
import {
  activeTrafficRuns,
  checkDomainRatingFree,
  estimateDomainTraffic,
  hostOfDomain,
  runDomainTraffic,
  stopDomainMetricsJobs,
  subscribeTrafficRuns,
  trafficRunsVersion,
  type DomainMetricsRunResult,
  type TrafficEstimate,
} from "@/lib/backlinks/domainMetrics";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CheckRow, Field, Select } from "@/components/ui/field";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { Progress } from "@/components/ui/progress";
import { fmtMoney } from "@/lib/ui/format";
import { fmtInt } from "@/lib/utils";
import { VerifySettings } from "./VerifySettings";

/** What the menu asked for. `n` counts up, so choosing the same item twice starts it twice. */
export interface EnrichRequest {
  kind: "dr" | "traffic" | "index" | "collect";
  n: number;
}

/** The menu's prices as the menu prints them (the exact figure is worked out and confirmed before anything is bought). */
const TRAFFIC_UNITS_PER_SITE = 10;
const INDEX_STANDARD_USD = 0.003;

export function EnrichMenu({ onPick, sites, indexable, disabled }: { onPick: (kind: EnrichRequest["kind"]) => void; sites: number; indexable: number; disabled?: boolean }) {
  const item =
    "flex cursor-pointer select-none items-start gap-2 rounded-md px-2 py-1.5 text-sm outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[highlighted]:bg-accent";
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button variant="outline" disabled={disabled} title="Check domain rating, traffic or indexing for what is on screen. Every item shows its price first.">
          <Sparkles /> Enrich <ChevronDown />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 w-80 max-w-[calc(100vw-2rem)] rounded-lg border bg-popover p-1 text-popover-foreground shadow-md">
          <DropdownMenu.Item className={item} onSelect={() => onPick("dr")} disabled={sites === 0}>
            <Gauge className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0">
              <span className="block font-medium">Free · Check domain rating</span>
              <span className="block text-xs text-muted-foreground">{fmtInt(sites)} linking site{sites === 1 ? "" : "s"} on screen, from Ahrefs</span>
            </span>
          </DropdownMenu.Item>
          <DropdownMenu.Item className={item} onSelect={() => onPick("traffic")} disabled={sites === 0}>
            <TrendingUp className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0">
              <span className="block font-medium">{TRAFFIC_UNITS_PER_SITE} Ahrefs units a site · Check traffic</span>
              <span className="block text-xs text-muted-foreground">Skips sites already checked. You see the total before it runs.</span>
            </span>
          </DropdownMenu.Item>
          <DropdownMenu.Item className={item} onSelect={() => onPick("index")} disabled={indexable === 0}>
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0">
              <span className="block font-medium">About {fmtMoney(INDEX_STANDARD_USD)} a page · Verify indexing</span>
              <span className="block text-xs text-muted-foreground">
                {indexable === 0 ? "No links on screen need it." : `${fmtInt(indexable)} link${indexable === 1 ? "" : "s"} found by other tools but not in Search Console. You pay once per page.`}
              </span>
            </span>
          </DropdownMenu.Item>
          <DropdownMenu.Item className={item} onSelect={() => onPick("collect")} disabled={indexable === 0}>
            <Download className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0">
              <span className="block font-medium">Free · Collect paid index results</span>
              <span className="block text-xs text-muted-foreground">Recovers checks that were paid for but never landed.</span>
            </span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/**
 * The saving, in the words the operator thinks in.
 *
 * A skipped check is invisible unless it's said out loud — the whole point of
 * the shared cache is that a domain checked for one client, or in the Link
 * Marketplace, isn't bought again here, and a silently-shorter run just looks
 * like something didn't happen.
 */
function reuseNote(reused: number, unitsSaved: number): string {
  if (reused <= 0) return "";
  const domains = `${reused} domain${reused === 1 ? "" : "s"} reused from an earlier check`;
  return unitsSaved > 0 ? `${domains} — ${unitsSaved} units saved` : domains;
}

type TrafficPhase = "idle" | "estimating" | "confirm" | "running" | "done" | "error";

/**
 * What the paid-check library wants said out loud: hosts left out because an
 * earlier, interrupted job is still buying them (never bought twice), and what
 * became of such jobs — e.g. one the companion no longer has, whose results
 * could not be collected. Silently shorter runs read as "something didn't happen".
 */
function JobNotices({ inFlight, notices }: { inFlight?: number; notices?: string[] }) {
  if (!inFlight && !notices?.length) return null;
  return (
    <Note tone="warning">
      {!!inFlight && (
        <p>
          {inFlight} domain{inFlight === 1 ? " is" : "s are"} left out — an earlier check is still buying{" "}
          {inFlight === 1 ? "it" : "them"}, so {inFlight === 1 ? "it isn't" : "they aren't"} paid for twice.
        </p>
      )}
      {notices?.map((n) => (
        <p key={n}>{n}</p>
      ))}
    </Note>
  );
}

/** A failure in a sentence a shop owner reads; the reason the call gave stays in the hover text. */
interface Said {
  text: string;
  detail: string;
}
function said(text: string, e: unknown): Said {
  return { text, detail: e instanceof Error ? e.message : String(e) };
}

const TRAFFIC_MODES = [
  { key: "new" as const, label: "Only domains never checked", hint: "Skips any domain a live check already covers, in any client or from the Link Marketplace." },
  { key: "noImport" as const, label: "Also skip domains with an imported figure", hint: "Also skips domains that already have a traffic number from a report. Cheapest, but an imported number's age is unknown." },
  { key: "force" as const, label: "Check every domain again", hint: "Ignores earlier checks and pays for every domain again." },
];

/**
 * Live Ahrefs domain metrics, started from the Enrich menu (no bar of its own). Two independent actions:
 *   • Domain rating check — free (0 units), runs immediately on click.
 *   • Traffic check — 10 units/domain from the account's shared monthly pool,
 *     so it follows a free price look → one confirm with the price → run flow
 *     (same shape as the index check below) rather than
 *     firing blind.
 */
export function DomainMetricsPanel({ projectId, domains, request }: { projectId: string; domains: DomainEntity[]; request: EnrichRequest | null }) {
  const [drBusy, setDrBusy] = React.useState(false);
  const [drResult, setDrResult] = React.useState<DomainMetricsRunResult | null>(null);
  const [drError, setDrError] = React.useState<Said | null>(null);

  const [trafficPhase, setTrafficPhase] = React.useState<TrafficPhase>("idle");
  const [estimate, setEstimate] = React.useState<TrafficEstimate | null>(null);
  const [pct, setPct] = React.useState(0);
  const [msg, setMsg] = React.useState("");
  const [trafficResult, setTrafficResult] = React.useState<DomainMetricsRunResult | null>(null);
  const [trafficError, setTrafficError] = React.useState<Said | null>(null);
  const [stopping, setStopping] = React.useState(false);

  /**
   * How much of the list to pay for.
   *
   *   new      — only hosts no live check covers. The default, because every
   *              other mode spends more.
   *   noImport — also skip hosts that already carry an imported figure. Cheapest,
   *              and the trade is explicit: an imported number's recency is
   *              unknown and it is not proof anything was checked.
   *   force    — re-check everything, ignoring the cache entirely.
   */
  const [mode, setMode] = React.useState<"new" | "noImport" | "force">("new");

  const optsFor = React.useCallback(
    (m: "new" | "noImport" | "force") => ({ force: m === "force", skipImported: m === "noImport" }),
    [],
  );

  // A paid check this bar did not start — one begun before another Backlinks
  // tab was opened — keeps its progress line and its Stop button here. Read
  // fresh each render; the subscription is what triggers the render.
  React.useSyncExternalStore(subscribeTrafficRuns, trafficRunsVersion);
  const background = activeTrafficRuns(projectId)[0] ?? null;

  // Domains in the list now that the estimate on screen never looked at: an
  // import finished while the confirm panel was open. The run only buys what
  // was estimated, so these wait for a re-estimate — said, not silently left.
  const arrivedSinceEstimate = React.useMemo(() => {
    if (!estimate) return 0;
    const seen = new Set(estimate.consideredHosts);
    let n = 0;
    for (const h of new Set(domains.map(hostOfDomain))) if (h && !seen.has(h)) n += 1;
    return n;
  }, [estimate, domains]);

  // The Enrich menu asked for a check: a new request (even the same kind again) starts it.
  const started = React.useRef(0);
  React.useEffect(() => {
    if (!request || (request.kind !== "dr" && request.kind !== "traffic") || request.n === started.current) return;
    started.current = request.n;
    if (request.kind === "dr") void onCheckDr();
    else void onStartTraffic();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  if (domains.length === 0 && !background) return null;

  async function onCheckDr() {
    setDrBusy(true);
    setDrError(null);
    setDrResult(null);
    try {
      setDrResult(await checkDomainRatingFree(projectId, domains));
    } catch (e) {
      setDrError(said("Couldn't check the domain ratings. Try again in a minute.", e));
    } finally {
      setDrBusy(false);
    }
  }

  async function onStartTraffic() {
    setTrafficPhase("estimating");
    setTrafficError(null);
    try {
      // Estimated with the CURRENT mode; changing mode in the confirm panel
      // re-estimates, so the number shown is always the number that will be spent.
      setEstimate(await estimateDomainTraffic(projectId, domains, optsFor(mode)));
      setTrafficPhase("confirm");
    } catch (e) {
      setTrafficError(said("Couldn't work out the price. Check the Ahrefs settings and try again.", e));
      setTrafficPhase("error");
    }
  }

  async function reEstimate(next: "new" | "noImport" | "force") {
    setMode(next);
    try {
      setEstimate(await estimateDomainTraffic(projectId, domains, optsFor(next)));
    } catch (e) {
      setTrafficError(said("Couldn't work out the price. Check the Ahrefs settings and try again.", e));
      setTrafficPhase("error");
    }
  }

  async function onRunTraffic() {
    setTrafficPhase("running");
    setStopping(false);
    setPct(0);
    setMsg("");
    try {
      const res = await runDomainTraffic(
        projectId,
        domains,
        (p, m) => {
          setPct(p);
          setMsg(m);
        },
        // Exactly the domains the confirmed estimate counted, never the list
        // as it is now — which an import may have grown since.
        { ...optsFor(mode), only: estimate ? new Set(estimate.hosts) : undefined },
      );
      setTrafficResult(res);
      setTrafficPhase("done");
    } catch (e) {
      setTrafficError(said("The traffic check stopped. What was already checked is kept. Try again.", e));
      setTrafficPhase("error");
    }
  }

  const modeHint = TRAFFIC_MODES.find((o) => o.key === mode)?.hint;

  return (
    <div className="space-y-3">
      {drBusy && (
        <Note tone="neutral">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Checking domain ratings…
          </span>
        </Note>
      )}
      {trafficPhase === "estimating" && (
        <Note tone="neutral">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Working out the traffic price…
          </span>
        </Note>
      )}
      {drError && (
        <Note tone="bad">
          <span title={drError.detail}>{drError.text}</span>
        </Note>
      )}
      {drResult && (
        <Note tone="good">
          {drResult.checked === 0
            ? `Nothing to check — ${reuseNote(drResult.reused, drResult.unitsSaved) || "no usable domains"}.`
            : `Domain rating checked for ${drResult.checked} domain${drResult.checked === 1 ? "" : "s"}${drResult.errors ? ` · ${drResult.errors} error${drResult.errors === 1 ? "" : "s"}` : ""}${drResult.reused ? ` · ${reuseNote(drResult.reused, drResult.unitsSaved)}` : ""}.`}
          {drResult.vendorsSynced > 0 &&
            ` ${drResult.vendorsSynced} Link Marketplace vendor${drResult.vendorsSynced === 1 ? "" : "s"} updated from the same check.`}
        </Note>
      )}
      {drResult && <JobNotices inFlight={drResult.inFlight} notices={drResult.notices} />}

      {trafficPhase === "confirm" && estimate && (
        <Card className="space-y-3 p-4">
          <Field label="Which domains to check" help={modeHint}>
            <Select size="sm" value={mode} onChange={(e) => void reEstimate(e.target.value as "new" | "noImport" | "force")}>
              {TRAFFIC_MODES.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">
              {estimate.toCheck} domain{estimate.toCheck === 1 ? "" : "s"}
            </span>{" "}
            to check · about {estimate.estUnits} Ahrefs units
            {estimate.cachedFresh > 0 ? ` · ${reuseNote(estimate.cachedFresh, estimate.unitsSaved)}` : ""}
            {mode !== "force" && estimate.importOnly > 0 && (
              <>
                {" · "}
                <span className={mode === "noImport" ? "text-good" : "text-warning"}>
                  {estimate.importOnly} {mode === "noImport" ? "skipped — imported figure only" : "have an imported figure only"}
                </span>
              </>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <ConfirmCost
              label="Check traffic"
              cost={`about ${estimate.estUnits} Ahrefs units`}
              size="sm"
              icon={<TrendingUp />}
              disabled={estimate.toCheck === 0}
              onConfirm={() => onRunTraffic()}
            />
            <Button variant="ghost" size="sm" onClick={() => setTrafficPhase("idle")}>
              Close
            </Button>
          </div>
          {arrivedSinceEstimate > 0 && (
            <p className="text-xs text-warning">
              {arrivedSinceEstimate} domain{arrivedSinceEstimate === 1 ? "" : "s"} arrived after this price (an import
              finished) and {arrivedSinceEstimate === 1 ? "isn't" : "aren't"} included — the check covers only what is counted above.{" "}
              <button type="button" className="font-medium underline underline-offset-2" onClick={() => void reEstimate(mode)}>
                Work out the price again
              </button>
            </p>
          )}
          <JobNotices inFlight={estimate.inFlight} notices={estimate.notices} />
        </Card>
      )}

      {/* A check started before this tab was left and re-opened: still
          running, still billing, and still stoppable from here. */}
      {background && trafficPhase !== "running" && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span className="min-w-0 truncate">
              {background.stopping ? "Stopping — keeping what was already checked…" : background.msg || "Checking traffic…"}
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <span>{background.pct}%</span>
              <Button variant="ghost" size="sm" disabled={background.stopping} onClick={() => stopDomainMetricsJobs("traffic")}>
                Stop
              </Button>
            </div>
          </div>
          <Progress value={background.pct} />
        </div>
      )}

      {trafficPhase === "running" && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span className="min-w-0 truncate">{stopping ? "Stopping — keeping what was already checked…" : msg || "Checking…"}</span>
            <div className="flex shrink-0 items-center gap-2">
              <span>{pct}%</span>
              {/* Stops the paid calls themselves (the companion aborts the job
                  before its next Ahrefs request); everything already returned
                  is saved. */}
              <Button
                variant="ghost"
                size="sm"
                disabled={stopping}
                onClick={() => {
                  setStopping(true);
                  // Traffic only: a free domain-rating check running beside it carries on.
                  stopDomainMetricsJobs("traffic");
                }}
              >
                Stop
              </Button>
            </div>
          </div>
          <Progress value={pct} />
        </div>
      )}

      {trafficPhase === "done" && trafficResult && (
        <Note
          tone="good"
          actions={
            <Button variant="ghost" size="sm" onClick={() => setTrafficPhase("idle")}>
              Done
            </Button>
          }
        >
          {trafficResult.checked === 0
            ? `Nothing to check — ${reuseNote(trafficResult.reused, trafficResult.unitsSaved) || "no usable domains"}.`
            : `Checked traffic for ${trafficResult.checked} domain${trafficResult.checked === 1 ? "" : "s"}${trafficResult.errors ? ` · ${trafficResult.errors} error${trafficResult.errors === 1 ? "" : "s"}` : ""}${trafficResult.reused ? ` · ${reuseNote(trafficResult.reused, trafficResult.unitsSaved)}` : ""}.`}
          {trafficResult.vendorsSynced > 0 &&
            ` ${trafficResult.vendorsSynced} Link Marketplace vendor${trafficResult.vendorsSynced === 1 ? "" : "s"} updated from the same check.`}
          {stopping && " Stopped early — the rest were not bought."}
          {!!trafficResult.notConfirmed &&
            ` ${trafficResult.notConfirmed} domain${trafficResult.notConfirmed === 1 ? "" : "s"} arrived after the price was shown and ${trafficResult.notConfirmed === 1 ? "was" : "were"} not bought — check again to add ${trafficResult.notConfirmed === 1 ? "it" : "them"}.`}
        </Note>
      )}
      {trafficPhase === "done" && trafficResult && (
        <JobNotices inFlight={trafficResult.inFlight} notices={trafficResult.notices} />
      )}

      {trafficPhase === "error" && trafficError && (
        <Note
          tone="bad"
          actions={
            <Button variant="ghost" size="sm" onClick={() => setTrafficPhase("idle")}>
              Dismiss
            </Button>
          }
        >
          <span title={trafficError.detail}>{trafficError.text}</span>
        </Note>
      )}

    </div>
  );
}


/** The words for the checker being out of reach, kept in one place: what is wrong, and what to do. */
const CHECKER_DOWN = "The checker isn't running. Start it, then try again.";

type VerifyPhase = "idle" | "checking" | "confirm" | "running" | "done" | "error";

/**
 * Unobtrusive bar offering index verification for crawler-only links (found by
 * Ahrefs/Semrush but absent from GSC, and followed). Flow: probe the companion
 * → estimate scope + cost (free) → confirm with the price on the button → run. verifyLinks() writes VerificationResult
 * rows and recomputes buckets, so the table re-renders reactively on completion.
 * Companion-absent is handled gracefully by pointing the user at Verify settings.
 */
export function IndexCheckPanel({ projectId, entities, request }: { projectId: string; entities: LinkEntity[]; request: EnrichRequest | null }) {
  const [phase, setPhase] = React.useState<VerifyPhase>("idle");
  const [estimate, setEstimate] = React.useState<VerifyEstimate | null>(null);
  const [force, setForce] = React.useState(false);
  const [pct, setPct] = React.useState(0);
  const [msg, setMsg] = React.useState("");
  const [result, setResult] = React.useState<{ checked: number; errors: number; firstError?: string } | null>(null);
  // What went wrong in plain words, and the tool's own text (kept for the hover).
  const [error, setError] = React.useState("");
  const [errorRaw, setErrorRaw] = React.useState("");
  const [settingsOpen, setSettingsOpen] = React.useState(false);

  // Pages in the list now that the estimate on screen never looked at: an
  // import finished while the confirm panel was open. The run checks only what
  // was estimated, so these wait for a re-estimate — said, not silently left.
  const arrivedSinceEstimate = React.useMemo(() => {
    if (!estimate) return 0;
    const seen = new Set(estimate.consideredKeys);
    let n = 0;
    for (const k of new Set(entities.map((e) => e.sourceUrlKey))) if (k && !seen.has(k)) n += 1;
    return n;
  }, [estimate, entities]);

  const busy = phase === "checking" || phase === "running";

  // The Enrich menu asked for a check: a new request (even the same kind again) starts it.
  const started = React.useRef(0);
  React.useEffect(() => {
    if (!request || (request.kind !== "index" && request.kind !== "collect") || request.n === started.current) return;
    started.current = request.n;
    if (request.kind === "index") void onStart();
    else void onCollect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  // Nothing asked for and nothing to report — render nothing.
  if (phase === "idle") return null;

  function fail(plain: string, raw?: unknown) {
    setError(plain);
    setErrorRaw(raw == null ? "" : raw instanceof Error ? raw.message : String(raw));
    setPhase("error");
  }

  async function onStart() {
    setPhase("checking");
    setError("");
    setErrorRaw("");
    setResult(null);
    setForce(false);
    const status = await checkCompanion();
    if (!status.available) {
      fail(CHECKER_DOWN, status.error);
      return;
    }
    if (!status.hasToken) {
      fail("The checker needs its key. Open Verify settings and paste the key it prints when it starts.");
      return;
    }
    if (status.tokenValid === false) {
      fail("The checker's key doesn't match. Open Verify settings and paste the key from the checker's terminal.");
      return;
    }
    try {
      const est = await estimateVerify(projectId, entities, "index");
      setEstimate(est);
      setPhase("confirm");
    } catch (e) {
      fail("Couldn't work out the price. Try again.", e);
    }
  }

  async function onToggleForce(next: boolean) {
    setForce(next);
    try {
      setEstimate(await estimateVerify(projectId, entities, "index", { force: next }));
    } catch {
      /* keep the previous estimate; run still applies the toggle */
    }
  }

  /** Free: pull down results DataForSEO already ran and billed for. */
  async function onCollect() {
    setPhase("running");
    setPct(0);
    setMsg("Collecting results you already paid for…");
    setError("");
    setErrorRaw("");
    try {
      const res = await collectPaidResults(projectId, entities, (p, m) => {
        setPct(p);
        setMsg(m);
      });
      if (res.applied === 0) {
        fail(
          res.collected === 0
            ? "Nothing is waiting at DataForSEO: every finished check has already been collected. Results can be collected for 3 days after a check finishes."
            : `Found ${res.collected} finished check${res.collected === 1 ? "" : "s"}, but none matched a link for this client.`,
        );
        return;
      }
      setResult({ checked: res.applied, errors: 0 });
      setPhase("done");
    } catch (e) {
      fail("Couldn't collect the results. Try again.", e);
    }
  }

  async function onRun() {
    setPhase("running");
    setPct(0);
    setMsg("");
    try {
      const res = await verifyLinks(
        projectId,
        entities,
        "index",
        (p, m) => {
          setPct(p);
          setMsg(m);
        },
        // Exactly the pages the confirmed estimate counted, never the list as
        // it is now — which an import may have grown since.
        { force, only: estimate ? new Set(estimate.pageKeys) : undefined },
      );
      setResult(res);
      setPhase("done");
    } catch (e) {
      fail("The check didn't finish. Try again.", e);
    }
  }

  // Checking — the free look at the checker and the price, before anything is bought.
  if (phase === "checking") {
    return (
      <Note tone="neutral">
        <span className="inline-flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Working out the price…
        </span>
      </Note>
    );
  }

  // Confirm — scope and cost; verified pages are cached (30 days) and skipped unless the user opts into a re-check.
  if (phase === "confirm" && estimate) {
    const cost = `about ${fmtMoney(estimate.estUsd)}`;
    return (
      <div className="space-y-2">
        <Note
          tone="neutral"
          actions={
            <>
              <Button variant="ghost" size="sm" onClick={() => setPhase("idle")}>
                Cancel
              </Button>
              <ConfirmCost
                label="Verify indexation"
                cost={cost}
                size="sm"
                icon={<ShieldCheck />}
                disabled={estimate.toCheck === 0 || !!estimate.running}
                onConfirm={onRun}
              />
            </>
          }
        >
          <div className="space-y-1.5">
            <div>
              {fmtInt(estimate.toCheck)} unique page{estimate.toCheck === 1 ? "" : "s"} to check · {cost}
              {estimate.cachedFresh > 0 ? ` · ${fmtInt(estimate.cachedFresh)} already checked (skipped, saved)` : ""}
            </div>
            <CheckRow
              checked={force}
              onChange={(next) => void onToggleForce(next)}
              label="Check pages that were already verified again (paid again; otherwise results are kept for 30 days)"
            />
          </div>
        </Note>
        {estimate.running && (
          <Note tone="warning">
            A check is already running for this client (here or in another tab). Its results appear when it finishes. Starting another now would pay for the same pages twice.
          </Note>
        )}
        {arrivedSinceEstimate > 0 && (
          <Note
            tone="warning"
            actions={
              <Button variant="outline" size="sm" onClick={() => void onToggleForce(force)}>
                Work out the price again
              </Button>
            }
          >
            {fmtInt(arrivedSinceEstimate)} page{arrivedSinceEstimate === 1 ? "" : "s"} arrived after this price was worked out (an import finished) and {arrivedSinceEstimate === 1 ? "isn't" : "aren't"} included. The check covers only the pages counted above.
          </Note>
        )}
      </div>
    );
  }

  // Running — progress
  if (phase === "running") {
    return (
      <Note tone="neutral">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3 text-xs">
            <span className="min-w-0 truncate">{msg || "Checking…"}</span>
            <span className="tabular-nums">{pct}%</span>
          </div>
          <Progress value={pct} />
        </div>
      </Note>
    );
  }

  // Done — all-errors is a warning with the failure reason on hover, not a false green
  if (phase === "done" && result) {
    const allFailed = result.errors > 0 && result.errors >= result.checked;
    return (
      <Note
        tone={allFailed ? "warning" : "good"}
        actions={
          <Button variant="ghost" size="sm" onClick={() => setPhase("idle")}>
            Done
          </Button>
        }
      >
        <span title={result.firstError}>
          Checked {fmtInt(result.checked)} page{result.checked === 1 ? "" : "s"}
          {result.errors > 0 ? ` · ${fmtInt(result.errors)} didn't finish` : ""}.
        </span>
      </Note>
    );
  }

  // Error — the checker is out of reach, or a job failed
  return (
    <>
      <Note
        tone="bad"
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => void onCollect()} disabled={busy}>
              <Download /> Collect paid results
            </Button>
            <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
              Verify settings
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setPhase("idle")}>
              Dismiss
            </Button>
          </>
        }
      >
        <span title={errorRaw || undefined}>{error || "The check didn't finish. Try again."}</span>
      </Note>
      <VerifySettings open={settingsOpen} onOpenChange={setSettingsOpen} />
    </>
  );
}

