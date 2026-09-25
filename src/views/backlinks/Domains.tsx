// ---------------------------------------------------------------------------
// Backlink module — "Domains" tab. Referring-domain rollups with a read-only
// detail drawer that lists the links under the selected domain.
// ---------------------------------------------------------------------------

import * as React from "react";
import { cn } from "@/lib/utils";
import { useLiveQuery } from "dexie-react-hooks";
import { primaryLinkMap } from "@/lib/backlinks/primaryLink";
import { verdictMap } from "@/lib/backlinks/verdict";
import { domainFlagMap, isQuarantined } from "@/lib/backlinks/quarantine";
import { Loader2, Gauge, TrendingUp } from "lucide-react";
import { db } from "@/lib/db";
import type { DomainEntity } from "@/lib/backlinks/types";
import { fillMetricGaps, indexMetricRows } from "@/lib/metricsCache";
import { useBacklinkImports, useDomainEntities, useLinkEntities } from "@/lib/useBacklinks";
import { DOMAIN_FILTERS, DOMAIN_PINNED, GROUP_ORDER } from "./filterFields";
import { useTableFilters } from "@/lib/filters/useTableFilters";
import { FilterChipRow, FilterControls, type FilterUi } from "@/components/filters/FilterBar";
import { useAppState } from "@/store/appState";
import { DataTable } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { buildDomainColumns } from "./columns";
import { DetailSheet } from "./DetailSheet";
import { VerifySettings } from "./VerifySettings";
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
    <div className="space-y-0.5 text-xs text-amber-700">
      {!!inFlight && (
        <p>
          {inFlight} domain{inFlight === 1 ? " is" : "s are"} left out — an earlier check is still buying{" "}
          {inFlight === 1 ? "it" : "them"}, so {inFlight === 1 ? "it isn't" : "they aren't"} paid for twice.
        </p>
      )}
      {notices?.map((n) => (
        <p key={n}>{n}</p>
      ))}
    </div>
  );
}

/**
 * Live Ahrefs domain metrics bar. Two independent actions:
 *   • DR check — free (0 units), runs immediately on click.
 *   • Traffic check — 10 units/domain from the account's shared monthly pool,
 *     so it follows an estimate → confirm → run flow (same shape as the
 *     DataForSEO index-check bar in AllLinks.tsx) rather than firing blind.
 */
function AhrefsMetricsBar({ projectId, domains }: { projectId: string; domains: DomainEntity[] }) {
  const [drBusy, setDrBusy] = React.useState(false);
  const [drResult, setDrResult] = React.useState<DomainMetricsRunResult | null>(null);
  const [drError, setDrError] = React.useState("");

  const [trafficPhase, setTrafficPhase] = React.useState<TrafficPhase>("idle");
  const [estimate, setEstimate] = React.useState<TrafficEstimate | null>(null);
  const [pct, setPct] = React.useState(0);
  const [msg, setMsg] = React.useState("");
  const [trafficResult, setTrafficResult] = React.useState<DomainMetricsRunResult | null>(null);
  const [trafficError, setTrafficError] = React.useState("");
  const [stopping, setStopping] = React.useState(false);
  const [settingsOpen, setSettingsOpen] = React.useState(false);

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

  if (domains.length === 0 && !background) return null;

  async function onCheckDr() {
    setDrBusy(true);
    setDrError("");
    setDrResult(null);
    try {
      setDrResult(await checkDomainRatingFree(projectId, domains));
    } catch (e) {
      setDrError(e instanceof Error ? e.message : String(e));
    } finally {
      setDrBusy(false);
    }
  }

  async function onStartTraffic() {
    setTrafficPhase("estimating");
    setTrafficError("");
    try {
      // Estimated with the CURRENT mode; changing mode in the confirm panel
      // re-estimates, so the number shown is always the number that will be spent.
      setEstimate(await estimateDomainTraffic(projectId, domains, optsFor(mode)));
      setTrafficPhase("confirm");
    } catch (e) {
      setTrafficError(e instanceof Error ? e.message : String(e));
      setTrafficPhase("error");
    }
  }

  async function reEstimate(next: "new" | "noImport" | "force") {
    setMode(next);
    try {
      setEstimate(await estimateDomainTraffic(projectId, domains, optsFor(next)));
    } catch (e) {
      setTrafficError(e instanceof Error ? e.message : String(e));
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
      setTrafficError(e instanceof Error ? e.message : String(e));
      setTrafficPhase("error");
    }
  }

  const trafficBusy = trafficPhase === "estimating" || trafficPhase === "running";

  return (
    <div className="mb-3 space-y-2 rounded-lg border bg-card px-3 py-2 text-sm shadow-soft">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <span className="min-w-0 truncate text-muted-foreground">
          {domains.length} referring domain{domains.length === 1 ? "" : "s"} · live Ahrefs data
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => void onCheckDr()} disabled={drBusy}>
            {drBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gauge className="h-4 w-4" />}
            {drBusy ? "Checking DR…" : "Check DR (free)"}
          </Button>
          {(trafficPhase === "idle" || trafficPhase === "estimating") && !background && (
            <Button variant="outline" size="sm" onClick={() => void onStartTraffic()} disabled={trafficBusy}>
              {trafficPhase === "estimating" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <TrendingUp className="h-4 w-4" />
              )}
              {trafficPhase === "estimating" ? "Estimating…" : "Check traffic (paid)"}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
            Verify settings
          </Button>
        </div>
      </div>

      {drError && <p className="text-xs text-amber-700">{drError}</p>}
      {drResult && (
        <p className="text-xs text-muted-foreground">
          {drResult.checked === 0
            ? `Nothing to check — ${reuseNote(drResult.reused, drResult.unitsSaved) || "no usable domains"}.`
            : `DR checked for ${drResult.checked} domain${drResult.checked === 1 ? "" : "s"}${drResult.errors ? ` · ${drResult.errors} error${drResult.errors === 1 ? "" : "s"}` : ""}${drResult.reused ? ` · ${reuseNote(drResult.reused, drResult.unitsSaved)}` : ""}.`}
          {drResult.vendorsSynced > 0 &&
            ` ${drResult.vendorsSynced} marketplace vendor${drResult.vendorsSynced === 1 ? "" : "s"} updated from the same check.`}
        </p>
      )}
      {drResult && <JobNotices inFlight={drResult.inFlight} notices={drResult.notices} />}

      {trafficPhase === "confirm" && estimate && (
        <div className="space-y-2 rounded-md border bg-muted/30 px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: "new" as const, label: "Only never checked", hint: "Skip any host a live check already covers, in any project or from the Marketplace." },
                { key: "noImport" as const, label: "Also skip imported figures", hint: "Additionally skip hosts that already have a traffic number from a report. Cheapest — but an imported number's age is unknown and it is not proof of a check." },
                { key: "force" as const, label: "Force re-check all", hint: "Ignore the cache and pay for every host again." },
              ]
            ).map((o) => (
              <button
                key={o.key}
                onClick={() => void reEstimate(o.key)}
                title={o.hint}
                className={cn(
                  "rounded-md border px-2 py-1 text-xs transition-colors",
                  mode === o.key ? "border-primary bg-primary/10 font-medium text-primary" : "bg-card hover:bg-accent",
                )}
              >
                {o.label}
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">
                {estimate.toCheck} domain{estimate.toCheck === 1 ? "" : "s"}
              </span>{" "}
              to check · {estimate.estUnits} Ahrefs units
              {estimate.cachedFresh > 0 ? ` · ${reuseNote(estimate.cachedFresh, estimate.unitsSaved)}` : ""}
              {mode !== "force" && estimate.importOnly > 0 && (
                <>
                  {" · "}
                  <span className={mode === "noImport" ? "text-emerald-700" : "text-amber-700"}>
                    {estimate.importOnly} {mode === "noImport" ? "skipped — imported figure only" : "have an imported figure only"}
                  </span>
                </>
              )}
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => setTrafficPhase("idle")}>
                Cancel
              </Button>
              <Button size="sm" onClick={() => void onRunTraffic()} disabled={estimate.toCheck === 0}>
                <TrendingUp className="h-4 w-4" /> Run check
              </Button>
            </div>
          </div>
          {arrivedSinceEstimate > 0 && (
            <p className="text-xs text-amber-700">
              {arrivedSinceEstimate} domain{arrivedSinceEstimate === 1 ? "" : "s"} arrived after this estimate (an import
              finished) and {arrivedSinceEstimate === 1 ? "isn't" : "aren't"} included — Run checks only what is shown above.{" "}
              <button className="font-medium underline underline-offset-2" onClick={() => void reEstimate(mode)}>
                Re-estimate
              </button>
            </p>
          )}
          <JobNotices inFlight={estimate.inFlight} notices={estimate.notices} />
        </div>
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
                  // Traffic only: a free DR check running beside it carries on.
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
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-emerald-700">
            {trafficResult.checked === 0
              ? `Nothing to check — ${reuseNote(trafficResult.reused, trafficResult.unitsSaved) || "no usable domains"}.`
              : `Checked traffic for ${trafficResult.checked} domain${trafficResult.checked === 1 ? "" : "s"}${trafficResult.errors ? ` · ${trafficResult.errors} error${trafficResult.errors === 1 ? "" : "s"}` : ""}${trafficResult.reused ? ` · ${reuseNote(trafficResult.reused, trafficResult.unitsSaved)}` : ""}.`}
            {trafficResult.vendorsSynced > 0 &&
              ` ${trafficResult.vendorsSynced} marketplace vendor${trafficResult.vendorsSynced === 1 ? "" : "s"} updated from the same check.`}
            {stopping && " Stopped early — the rest were not bought."}
            {!!trafficResult.notConfirmed &&
              ` ${trafficResult.notConfirmed} domain${trafficResult.notConfirmed === 1 ? "" : "s"} arrived after the estimate and ${trafficResult.notConfirmed === 1 ? "was" : "were"} not bought — run the check again to add ${trafficResult.notConfirmed === 1 ? "it" : "them"}.`}
          </span>
          <Button variant="ghost" size="sm" onClick={() => setTrafficPhase("idle")}>
            Done
          </Button>
        </div>
      )}
      {trafficPhase === "done" && trafficResult && (
        <JobNotices inFlight={trafficResult.inFlight} notices={trafficResult.notices} />
      )}

      {trafficPhase === "error" && (
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0 text-xs text-amber-700">{trafficError}</span>
          <Button variant="ghost" size="sm" onClick={() => setTrafficPhase("idle")}>
            Dismiss
          </Button>
        </div>
      )}

      <VerifySettings open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}

/**
 * The referring-domains table, in one of two modes.
 *
 * "clean" hides quarantined domains; "spam" shows only those. It is the SAME
 * component either way rather than a second screen, which is the only way the
 * Spam tab genuinely keeps every feature — the filters, the column set, the live
 * DR and traffic checks, the verdicts, the source library and the export are all
 * there by construction instead of by remembering to port them.
 *
 * Filter state is keyed per mode, so a filter left on one tab does not silently
 * narrow the other.
 */
export function Domains({ projectId, mode = "clean" }: { projectId: string; mode?: "clean" | "spam" }) {
  const filterKey = mode === "spam" ? "backlinksSpam" : "backlinksDomains";
  const { filters } = useAppState();
  const saved = (filters[filterKey] as { search?: string } | undefined) ?? {};
  const [search, setSearch] = React.useState(saved.search ?? "");
  const [selected, setSelected] = React.useState<DomainEntity | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);

  const rawDomains = useDomainEntities(projectId);
  const links = useLinkEntities(projectId);

  /**
   * Every stored metric row, live-queried so a check that just finished lands in
   * the table without a reload.
   *
   * Read unfiltered rather than by host: this view holds every referring domain
   * for the project (1,067 for NVS Customs), so `.where("host").anyOf(...)` over
   * a thousand hosts is more work than one scan, and every row is needed anyway.
   */
  const metricRows = useLiveQuery(() => db.domainMetricsResult.toArray(), []) ?? [];

  /** Paid results merged in for DISPLAY only — see fillMetricGaps() for why. */
  const domains = React.useMemo(
    () =>
      fillMetricGaps(
        rawDomains,
        indexMetricRows(metricRows),
        (d) => ({ host: d.displayHost || d.domainKey, dr: d.bestDomainRating, traffic: d.domainTraffic }),
        (d, fill) => ({
          ...d,
          ...(fill.dr ? { bestDomainRating: fill.dr.value, drLive: fill.dr.liveAt } : {}),
          ...(fill.traffic ? { domainTraffic: fill.traffic.value, trafficLive: fill.traffic.liveAt } : {}),
        }),
      ) as DomainEntity[],
    [rawDomains, metricRows],
  );

  /**
   * The operator's manual verdicts, merged for DISPLAY and FILTERING only.
   *
   * Kept out of DomainEntity's stored shape for the same reason the paid metrics
   * are: reconcile recomputes those rows from imports and would drop anything
   * written onto them. Merging at read time is what lets "show me every dead
   * site" be an ordinary filter rather than a special case.
   */
  const verdicts = useLiveQuery(
    () => (projectId ? verdictMap(projectId, "domain") : Promise.resolve(new Map())),
    [projectId],
  );
  /** domainKey → the link you PINNED, which beats anything derived below. */
  const pinned = useLiveQuery(
    () => (projectId ? primaryLinkMap(projectId) : Promise.resolve(new Map<string, string>())),
    [projectId],
  );
  /**
   * domainKey → the backlink URL worth opening.
   *
   * The column used to link to the domain ROOT, which meant checking a link was
   * click row, read the drawer, copy the URL, paste it in a browser. The actual
   * URL is already on the LinkEntity rows this view loads for the drawer, so the
   * link can just point at it.
   *
   * FOLLOWED links win over nofollow, then the shortest URL, then alphabetical.
   * Something has to break the tie on a domain with eight links, and the tie-break
   * must be stable or the same row would open different pages on re-render.
   * Followed first because that is the link whose life actually matters; shortest
   * next because it is usually the canonical listing rather than a deep archive.
   */
  const bestLinkByDomain = React.useMemo(() => {
    // Keep the whole candidate while comparing, so the follow flag is a real
    // part of the ordering rather than an assumption about the incumbent.
    const best = new Map<string, { url: string; nofollow: boolean }>();
    for (const l of links) {
      if (!l.displayUrl) continue;
      const cur = best.get(l.sourceDomainKey);
      if (!cur) {
        best.set(l.sourceDomainKey, { url: l.displayUrl, nofollow: l.nofollow });
        continue;
      }
      const better =
        l.nofollow !== cur.nofollow
          ? !l.nofollow // a followed link beats a nofollow one outright
          : l.displayUrl.length !== cur.url.length
            ? l.displayUrl.length < cur.url.length
            : l.displayUrl < cur.url;
      if (better) best.set(l.sourceDomainKey, { url: l.displayUrl, nofollow: l.nofollow });
    }
    const m = new Map<string, string>();
    for (const [k, v] of best) m.set(k, v.url);
    return m;
  }, [links]);

  /**
   * domainKey → how many of its links Ahrefs flagged as spam.
   *
   * isSpam lives on LinkEntity and reconcile already ORs it across tools, but it
   * was never rolled up to the domain — so the flag existed in the database and
   * could only be seen by opening one link in the drawer. On a table whose job is
   * triage, a signal you have to hunt for is a signal you do not use.
   */
  const spamByDomain = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const l of links) if (l.isSpam) m.set(l.sourceDomainKey, (m.get(l.sourceDomainKey) ?? 0) + 1);
    return m;
  }, [links]);

  /** Global overrides — the operator pushing back on Ahrefs, or ahead of it. */
  const flags = useLiveQuery(() => domainFlagMap(), []);

  const domainsWithVerdict = React.useMemo(() => {
    if ((!verdicts || verdicts.size === 0) && bestLinkByDomain.size === 0 && spamByDomain.size === 0) return domains;
    return domains.map((d) => {
      const v = verdicts?.get(d.domainKey);
      // The pin first: it is an explicit choice, and it stays honoured even if
      // the link it names stops coming back in imports — losing a deliberate
      // pick to a re-import is exactly the surprise this table exists to avoid.
      const url = pinned?.get(d.domainKey) ?? bestLinkByDomain.get(d.domainKey);
      const spam = spamByDomain.get(d.domainKey);
      if (!v && !url && !spam) return d;
      return {
        ...d,
        ...(v ? { verdict: v.verdict } : {}),
        ...(url ? { bestLinkUrl: url } : {}),
        ...(spam ? { spamLinks: spam } : {}),
      };
    });
  }, [domains, verdicts, bestLinkByDomain, spamByDomain, pinned]);

  /**
   * Split by quarantine, then hand the table only its own half.
   *
   * Done BEFORE the filter layer so the row count, the filter facets and the
   * export all agree with the tab you are on — a filter that could still reach a
   * quarantined domain would make the split meaningless.
   */
  const visibleDomains = React.useMemo(() => {
    if (!flags) return mode === "spam" ? [] : domainsWithVerdict;
    return domainsWithVerdict.filter((d) => {
      const q = isQuarantined({
        spamLinks: d.spamLinks,
        verdict: d.verdict,
        flag: flags.get(d.domainKey)?.flag,
      });
      return mode === "spam" ? q : !q;
    });
  }, [domainsWithVerdict, flags, mode]);

  /** Relative date picks count back from the newest import, never from today. */
  const imports = useBacklinkImports(projectId);
  const dateAnchor = React.useMemo(() => {
    let best: string | undefined;
    for (const i of imports) if (i.asOf && (!best || i.asOf > best)) best = i.asOf;
    return best;
  }, [imports]);

  // Filters run over the MERGED rows, so a live-checked DR — and the operator's
  // own verdict — are filterable the moment they land, using the same values the
  // table shows.
  const columns = React.useMemo(() => buildDomainColumns(mode), [mode]);

  const tf = useTableFilters(DOMAIN_FILTERS, filterKey, visibleDomains, [], { search });

  const filterUi: FilterUi<DomainEntity> = {
    reg: DOMAIN_FILTERS,
    rows: visibleDomains,
    state: tf.state,
    masks: tf.masks,
    setClause: tf.setClause,
    clearAll: tf.clearAll,
    pinned: DOMAIN_PINNED,
    groupOrder: GROUP_ORDER,
    // No built-in views here: the 11 presets were all link-level questions.
    views: [],
    applyView: () => {},
    dropped: tf.dropped,
    storedRefused: tf.storedRefused,
    dateAnchor,
  };

  const domainLinks = React.useMemo(
    () => (selected ? links.filter((l) => l.sourceDomainKey === selected.domainKey) : []),
    [links, selected],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Filtered, not all: the bar buys metrics for the rows on screen, so
          "DR source: No DR yet" + "Check DR" is an exact, quota-minimal pass.
          It can only ever shrink the purchase, never grow it. */}
      <AhrefsMetricsBar projectId={projectId} domains={tf.filtered} />
      <div className="min-h-0 flex-1">
        <DataTable<DomainEntity>
          data={tf.filtered}
          columns={columns}
          getRowId={(d) => d.id}
          searchText={(d) => d.displayHost ?? d.domainKey}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search referring domains…"
          exportName="ranklens-referring-domains"
          totalCount={visibleDomains.length}
          toolbarLeft={<div className="flex shrink-0 items-center gap-2"><FilterControls ui={filterUi} /></div>}
          filterBar={<FilterChipRow ui={filterUi} />}
          onRowClick={(d) => {
            setSelected(d);
            setSheetOpen(true);
          }}
        />
      </div>
      <DetailSheet open={sheetOpen} onOpenChange={setSheetOpen} domain={selected} domainLinks={domainLinks} />
    </div>
  );
}
