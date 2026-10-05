// ---------------------------------------------------------------------------
// Backlink module — "All Links" tab. Every reconciled link entity, filterable
// by preset + search, with a read-only detail drawer.
// ---------------------------------------------------------------------------

import * as React from "react";
import { ShieldCheck, Loader2, CheckCircle2, AlertCircle, FileText, Filter, Link2, Globe, Download } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import type { LinkEntity } from "@/lib/backlinks/types";
import { fillMetricGaps, indexMetricRows } from "@/lib/metricsCache";
import { useBacklinkImports, useLinkEntities, useDomainEntities } from "@/lib/useBacklinks";
import { verdictMap } from "@/lib/backlinks/verdict";
import { domainFlagMap, isQuarantined } from "@/lib/backlinks/quarantine";
import { useAppState } from "@/store/appState";
import { DataTable } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { checkCompanion, collectPaidResults, estimateVerify, verifyLinks } from "@/lib/backlinks/verify";
import type { VerifyEstimate } from "@/lib/backlinks/verify";
import { isEditableLink } from "@/lib/backlinks/linkType";
import { buildLinkColumns } from "./columns";
import { BACKLINK_VIEWS, GROUP_ORDER, LINK_FILTERS, LINK_PINNED } from "./filterFields";
import { applyFilters, chipLabel } from "@/lib/filters/model";
import { assertViewParity } from "@/lib/filters/parity";
import { BACKLINK_PRESETS } from "./presets";
import { useTableFilters } from "@/lib/filters/useTableFilters";
import { FilterChipRow, FilterControls, type FilterUi } from "@/components/filters/FilterBar";
import { DetailSheet } from "./DetailSheet";
import { VerifySettings } from "./VerifySettings";

/** Score a link as the representative for its domain: editable first, then DR,
 *  then URL rating, then a followed link. Bigger = better. */
function repScore(e: LinkEntity): number {
  let s = 0;
  if (isEditableLink(e)) s += 1_000_000;
  if (!e.nofollow) s += 100_000;
  s += Math.round((e.domainRating ?? 0) * 100 + (e.urlRating ?? 0));
  return s;
}

/** Collapse configs for DataTable (collapse runs AFTER search/filters so a
 *  filtered-for row can never be hidden behind a losing representative). */
const COLLAPSE_BY_DOMAIN = {
  key: (e: LinkEntity) => e.sourceDomainKey || e.id,
  score: repScore,
};
/** One row per referring PAGE. A page that links to three of your pages is
 *  three link entities (source→target is the unit of a backlink) — correct, but
 *  it reads as duplicate rows when the Target column is off-screen. */
const COLLAPSE_BY_PAGE = {
  key: (e: LinkEntity) => e.sourceUrlKey || e.id,
  score: repScore,
};

type LinkGrouping = "none" | "page" | "domain";
// Icon-only: the three spelled-out labels cost ~155px of the one toolbar line,
// which is a table row's worth of vertical space once the row wraps. The title
// carries the full meaning, and the icons are the same vocabulary used elsewhere
// (link / page / globe).
const GROUPINGS: Array<{ value: LinkGrouping; label: string; title: string; Icon: typeof Link2 }> = [
  { value: "none", label: "Every link", title: "Every link: one row per referring page → target page (a backlink)", Icon: Link2 },
  { value: "page", label: "One per page", title: "One per page: collapse to one row per referring page", Icon: FileText },
  { value: "domain", label: "One per domain", title: "One per domain: collapse to one representative link per referring domain", Icon: Globe },
];

/** Stable searchText (module-level: an inline lambda re-created per render
 *  defeated DataTable's search memo and re-ranked every row on each keystroke). */
const linkSearchText = (e: LinkEntity) => `${e.displayUrl} ${e.anchor ?? ""}`;
const linkRowId = (e: LinkEntity) => e.id;

type VerifyPhase = "idle" | "checking" | "confirm" | "running" | "done" | "error";

/**
 * Unobtrusive bar offering index verification for crawler-only links (found by
 * Ahrefs/Semrush but absent from GSC, and followed). Flow: probe the companion
 * → estimate scope + cost → confirm → run. verifyLinks() writes VerificationResult
 * rows and recomputes buckets, so the table re-renders reactively on completion.
 * Companion-absent is handled gracefully by pointing the user at Verify settings.
 */
function CrawlerVerifyBar({ projectId, entities }: { projectId: string; entities: LinkEntity[] }) {
  // DataForSEO is billed once per unique referring PAGE, never per link — a page
  // linking to 5 of your pages is 5 rows/links but 1 query. Shown up front so
  // "will I get billed 5 times for that one page" has an answer before clicking.
  const uniquePageCount = React.useMemo(() => new Set(entities.map((e) => e.sourceUrlKey)).size, [entities]);
  const [phase, setPhase] = React.useState<VerifyPhase>("idle");
  const [estimate, setEstimate] = React.useState<VerifyEstimate | null>(null);
  const [force, setForce] = React.useState(false);
  const [pct, setPct] = React.useState(0);
  const [msg, setMsg] = React.useState("");
  const [result, setResult] = React.useState<{ checked: number; errors: number; firstError?: string } | null>(null);
  const [error, setError] = React.useState("");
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

  // Nothing to verify and nothing to report — render nothing.
  if (entities.length === 0 && phase === "idle") return null;

  async function onStart() {
    setPhase("checking");
    setError("");
    setResult(null);
    setForce(false);
    const status = await checkCompanion();
    if (!status.available) {
      setError(status.error ?? "Companion unavailable.");
      setPhase("error");
      return;
    }
    if (!status.hasToken) {
      setError(
        "No companion token yet — the companion prints one when it starts. Open Verify settings and paste it.",
      );
      setPhase("error");
      return;
    }
    if (status.tokenValid === false) {
      setError("Companion is running but the token is wrong — open Verify settings and paste the token from the companion's terminal output.");
      setPhase("error");
      return;
    }
    try {
      const est = await estimateVerify(projectId, entities, "index");
      setEstimate(est);
      setPhase("confirm");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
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
    setMsg("Collecting already-paid results…");
    setError("");
    try {
      const res = await collectPaidResults(projectId, entities, (p, m) => {
        setPct(p);
        setMsg(m);
      });
      if (res.applied === 0) {
        setError(
          res.collected === 0
            ? "Nothing waiting at DataForSEO — every completed task has already been collected. (Results stay collectable for 3 days after a task finishes.)"
            : `Found ${res.collected} completed task(s), but none matched a link in this project.`,
        );
        setPhase("error");
        return;
      }
      setResult({ checked: res.applied, errors: 0 });
      setPhase("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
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
      setError(e instanceof Error ? e.message : String(e));
      setPhase("error");
    }
  }

  return (
    <div className="rounded-lg border bg-card px-3 py-2 text-sm shadow-soft">
      {/* Idle / checking — offer the action */}
      {(phase === "idle" || phase === "checking") && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <span className="min-w-0 truncate text-muted-foreground">
            {entities.length} crawler-only link{entities.length === 1 ? "" : "s"} not yet checked against Google
            {uniquePageCount !== entities.length
              ? ` · ${uniquePageCount} unique page${uniquePageCount === 1 ? "" : "s"} (billed once per page, never per link)`
              : ""}
            .
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void onCollect()}
              disabled={busy}
              title="Free — DataForSEO bills when a task is posted, not when its results are read. Recovers checks that were paid for but never landed (timeout, refresh, lost connection)."
            >
              <Download className="h-4 w-4" /> Collect paid results (free)
            </Button>
            <Button variant="outline" size="sm" onClick={onStart} disabled={busy}>
              {phase === "checking" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              {phase === "checking" ? "Checking companion…" : "Verify indexation"}
            </Button>
          </div>
        </div>
      )}

      {/* Confirm — show scope + cost; verified pages are cached (30 days) and
          skipped unless the user explicitly opts into a re-check. */}
      {phase === "confirm" && estimate && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3">
            <span className="min-w-0 text-muted-foreground">
              {estimate.toCheck} unique page{estimate.toCheck === 1 ? "" : "s"} to check · est $
              {estimate.estUsd.toFixed(2)}
              {estimate.cachedFresh > 0 ? ` · ${estimate.cachedFresh} already checked (skipped, saved)` : ""}
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => setPhase("idle")}>
                Cancel
              </Button>
              <Button size="sm" onClick={onRun} disabled={estimate.toCheck === 0 || !!estimate.running}>
                <ShieldCheck className="h-4 w-4" /> Run check
              </Button>
            </div>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={force}
              onChange={(e) => void onToggleForce(e.target.checked)}
              className="h-3.5 w-3.5 accent-primary"
            />
            Re-check pages that were already verified (paid again — results are otherwise cached for 30 days)
          </label>
          {estimate.running && (
            <p className="text-xs text-amber-700">
              An indexation check is already running for this client (here or in another tab). It keeps going in the
              background and its results appear when it finishes — running another now would pay for the same pages twice.
            </p>
          )}
          {arrivedSinceEstimate > 0 && (
            <p className="text-xs text-amber-700">
              {arrivedSinceEstimate} page{arrivedSinceEstimate === 1 ? "" : "s"} arrived after this estimate (an import
              finished) and {arrivedSinceEstimate === 1 ? "isn't" : "aren't"} included — Run checks only what is shown above.{" "}
              <button className="font-medium underline underline-offset-2" onClick={() => void onToggleForce(force)}>
                Re-estimate
              </button>
            </p>
          )}
        </div>
      )}

      {/* Running — progress */}
      {phase === "running" && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{msg || "Verifying…"}</span>
            <span>{pct}%</span>
          </div>
          <Progress value={pct} />
        </div>
      )}

      {/* Done — all-errors renders amber with the failure reason, not a false green */}
      {phase === "done" && result && (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-3">
            <span
              className={`flex min-w-0 items-center gap-2 ${
                result.errors > 0 && result.errors >= result.checked ? "text-amber-700" : "text-emerald-700"
              }`}
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              Checked {result.checked} page{result.checked === 1 ? "" : "s"}
              {result.errors > 0 ? ` · ${result.errors} error${result.errors === 1 ? "" : "s"}` : ""}.
            </span>
            <Button variant="ghost" size="sm" onClick={() => setPhase("idle")}>
              Done
            </Button>
          </div>
          {result.errors > 0 && result.firstError && (
            <p className="truncate text-xs text-muted-foreground" title={result.firstError}>
              Why: {result.firstError}
            </p>
          )}
        </div>
      )}

      {/* Error — companion unreachable or job failure */}
      {phase === "error" && (
        <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-start gap-2 text-muted-foreground">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
            <span className="min-w-0">{error || "Verification failed."}</span>
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => void onCollect()} disabled={busy}>
              <Download className="h-4 w-4" /> Collect paid results
            </Button>
            <Button variant="outline" size="sm" onClick={() => setSettingsOpen(true)}>
              Verify settings
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setPhase("idle")}>
              Dismiss
            </Button>
          </div>
        </div>
      )}

      <VerifySettings open={settingsOpen} onOpenChange={setSettingsOpen} />
    </div>
  );
}

export function AllLinks({ projectId }: { projectId: string }) {
  const { consumeNavPayload, filters, setFilter } = useAppState();
  const saved =
    (filters.backlinksLinks as { search?: string; linkGrouping?: LinkGrouping } | undefined) ??
    {};
  const [search, setSearch] = React.useState(saved.search ?? "");
  // Default "page": a referring page linking to several of your pages is several
  // correct rows, but reads as duplicates until you notice the differing Target
  // column — collapsing to one row (with a ×N badge) is the least confusing default.
  const [grouping, setGrouping] = React.useState<LinkGrouping>(saved.linkGrouping ?? "page");
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);

  const rawAll = useLinkEntities(projectId);
  const domains = useDomainEntities(projectId);

  /** Live-queried so a check that just finished lands here without a reload. */
  const metricRows = useLiveQuery(() => db.domainMetricsResult.toArray(), []) ?? [];

  /**
   * domainKey → the host a paid check would have been keyed under. The Domains
   * tab checks `displayHost || domainKey`, so resolving links through the SAME
   * map is what makes the DR a link row shows and the DR its domain row shows
   * the same number instead of two views disagreeing about one domain.
   */
  const hostByDomainKey = React.useMemo(() => {
    const m = new Map<string, string>();
    for (const d of domains) m.set(d.domainKey, d.displayHost || d.domainKey);
    return m;
  }, [domains]);

  /**
   * Paid DR/traffic merged in for DISPLAY only — see fillMetricGaps() for why.
   * These two columns are domain-level facts shown on a per-link row, so a
   * domain-keyed cache is the right source for them; pageTraffic/urlRating are
   * per-URL and deliberately untouched.
   */
  const all = React.useMemo(
    () =>
      fillMetricGaps(
        rawAll,
        indexMetricRows(metricRows),
        (l) => ({
          host: hostByDomainKey.get(l.sourceDomainKey) ?? l.displayUrl,
          dr: l.domainRating,
          traffic: l.domainTraffic,
        }),
        (l, fill) => ({
          ...l,
          ...(fill.dr ? { domainRating: fill.dr.value, drLive: fill.dr.liveAt } : {}),
          ...(fill.traffic ? { domainTraffic: fill.traffic.value, trafficLive: fill.traffic.liveAt } : {}),
        }),
      ) as LinkEntity[],
    [rawAll, metricRows, hostByDomainKey],
  );

  /**
   * The newest import's as-of date, which is what relative date picks ("last 30
   * days") count back from. NOT today: on a report exported three weeks ago,
   * measuring from today returns nothing and reads as though every link died.
   */
  const imports = useBacklinkImports(projectId);
  const dateAnchor = React.useMemo(() => {
    let best: string | undefined;
    for (const i of imports) if (i.asOf && (!best || i.asOf > best)) best = i.asOf;
    return best;
  }, [imports]);

  /**
   * Filter state for this table. Applied HERE, upstream of DataTable, because
   * several of these filters span more than one field ("Found by" is four
   * booleans, "Indexation" three) and a per-column filter function can only see
   * one accessor. DataTable keeps search ranking, sorting, collapse and export.
   */
  /**
   * Manual verdicts, merged for display and filtering only — never written onto
   * LinkEntity, which reconcile recomputes from imports.
   *
   * Link verdicts are keyed by sourceUrlKey, and a DOMAIN verdict is inherited
   * by its links unless the link has its own: marking a site dead once should
   * not have to be repeated for each of its links, which is the whole point of
   * being able to judge at the domain level.
   */
  const linkVerdicts = useLiveQuery(
    () => (projectId ? verdictMap(projectId, "link") : Promise.resolve(new Map())),
    [projectId],
  );
  const domainVerdicts = useLiveQuery(
    () => (projectId ? verdictMap(projectId, "domain") : Promise.resolve(new Map())),
    [projectId],
  );
  const allWithVerdict = React.useMemo(() => {
    const lv = linkVerdicts, dv = domainVerdicts;
    if ((!lv || lv.size === 0) && (!dv || dv.size === 0)) return all;
    return all.map((l) => {
      const own = lv?.get(l.sourceUrlKey);
      const inherited = dv?.get(l.sourceDomainKey);
      const v = own ?? inherited;
      return v ? { ...l, verdict: v.verdict } : l;
    });
  }, [all, linkVerdicts, domainVerdicts]);

  /**
   * Links from quarantined domains are hidden here too.
   *
   * Splitting Domains but not All Links would leave the two views disagreeing
   * about what counts as a backlink, and All Links is where link-level triage
   * happens — so the spam a domain was quarantined for would keep surfacing in
   * the one place it does the most damage to a count.
   *
   * The domain's own Ahrefs flag is used rather than each link's, because
   * quarantine is a decision about the DOMAIN: a clean link on a spam farm is
   * still a link on a spam farm.
   */
  const flags = useLiveQuery(() => domainFlagMap(), []);
  const spamCountByDomain = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const l of all) if (l.isSpam) m.set(l.sourceDomainKey, (m.get(l.sourceDomainKey) ?? 0) + 1);
    return m;
  }, [all]);
  const cleanLinks = React.useMemo(() => {
    if (!flags) return allWithVerdict;
    return allWithVerdict.filter(
      (l) =>
        !isQuarantined({
          spamLinks: spamCountByDomain.get(l.sourceDomainKey),
          verdict: l.verdict,
          flag: flags.get(l.sourceDomainKey)?.flag,
        }),
    );
  }, [allWithVerdict, flags, spamCountByDomain]);

  const tf = useTableFilters(LINK_FILTERS, "backlinksLinks", cleanLinks, BACKLINK_VIEWS, {
    search,
    linkGrouping: grouping,
  });

  const filterUi: FilterUi<LinkEntity> = {
    reg: LINK_FILTERS,
    rows: cleanLinks,
    state: tf.state,
    masks: tf.masks,
    setClause: tf.setClause,
    clearAll: tf.clearAll,
    pinned: LINK_PINNED,
    groupOrder: GROUP_ORDER,
    views: BACKLINK_VIEWS,
    applyView: (key) => {
      const v = BACKLINK_VIEWS.find((x) => x.key === key);
      if (v) tf.applyState(v.state);
    },
    dropped: tf.dropped,
    storedRefused: tf.storedRefused,
    dateAnchor,
  };

  // Resolve the drawer's entity LIVE from the current data — holding the object
  // captured at click time froze the drawer: "Verify this link" wrote results
  // and recomputed buckets, but the drawer kept showing the stale snapshot.
  const selected = React.useMemo(
    () => (selectedId ? (all.find((e) => e.id === selectedId) ?? null) : null),
    [all, selectedId],
  );

  // Other links from the SAME referring page (different target) — surfaced in
  // the sidebar so collapsing to one row per page never hides a real backlink.
  const selectedSiblings = React.useMemo(
    () => (selected ? all.filter((e) => e.sourceUrlKey === selected.sourceUrlKey && e.id !== selected.id) : []),
    [all, selected],
  );


  React.useEffect(() => {
    const p = consumeNavPayload();
    if (!p) return;
    if (p.search) setSearch(p.search);
    if (p.preset) {
      // Deep links still name a preset key; translate it to that View's clauses.
      const v = BACKLINK_VIEWS.find((x) => x.key === p.preset);
      if (v) tf.applyState(v.state);
    }
    if (p.focusValue) {
      const row = all.find((r) => r.id === p.focusValue || r.displayUrl === p.focusValue);
      if (row) {
        setSelectedId(row.id);
        setSheetOpen(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consumeNavPayload]);

  const data = tf.filtered;

  // sourceUrlKey → how many rows in `data` share it, i.e. how many different
  // target pages this referring page links to (within the current filters).
  const pageLinkCount = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const e of data) m.set(e.sourceUrlKey, (m.get(e.sourceUrlKey) ?? 0) + 1);
    return m;
  }, [data]);
  const columns = React.useMemo(() => buildLinkColumns(pageLinkCount), [pageLinkCount]);

  /**
   * Crawler-only followed links (found by Ahrefs/Semrush/Mangools/DataForSEO, absent from
   * GSC) — the bucket index verification can upgrade to crawler-(not-)indexed.
   *
   * Derived from cleanLinks, NOT from `all`. Quarantined domains were already
   * hidden from the table but were still inside the paid check's scope, so every
   * index query on a link farm was real money spent to learn something about a
   * domain already judged worthless. Whether a link is worth checking and whether
   * it is worth showing are the same question here.
   */
  const crawlerOnly = React.useMemo(
    () => cleanLinks.filter((e) => e.gsc === "none" && (e.inAhrefs || e.inSemrush || e.inMangools || e.inDataforseo) && !e.nofollow),
    [cleanLinks],
  );

  /**
   * When filters match nothing, work out the single most valuable clause to drop
   * by re-running the set with each one removed in turn. Offered, never applied
   * automatically — silently relaxing a filter the user set is worse than an
   * empty table, because then the number on screen answers a question they
   * didn't ask.
   *
   * Counted over cleanLinks — the rows the table filters — not `all`: counting
   * quarantined links, and links without their merged verdict, promised rows
   * that removing the clause would never actually show.
   */
  const relaxation = React.useMemo(() => {
    if (data.length > 0 || tf.state.length === 0) return null;
    let best: { fieldId: string; label: string; rows: number } | null = null;
    for (const c of tf.state) {
      const without = tf.state.filter((x) => x.fieldId !== c.fieldId);
      const n = applyFilters(LINK_FILTERS, without, cleanLinks).length;
      const f = LINK_FILTERS.fields.find((x) => x.id === c.fieldId);
      if (n > 0 && f && (!best || n > best.rows)) best = { fieldId: c.fieldId, label: chipLabel(f, c.v), rows: n };
    }
    return best;
  }, [data.length, tf.state, cleanLinks]);

  // DEV-only console handle so the filter model can be asserted against the real
  // row set — including assertViewParity(), which is the only thing that proves
  // the eleven translated Views return exactly what the old chips did.
  if (import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).__rlFilters = {
      all,
      filtered: data,
      state: tf.state,
      reg: LINK_FILTERS,
      views: BACKLINK_VIEWS,
      presets: BACKLINK_PRESETS,
      applyFilters,
      assertViewParity,
    };
  }

  // Domain-only import: reports were domain-granularity (GSC Top linking sites /
  // Ahrefs Referring domains) so reconcile produced domains but no per-URL links.
  // Show a helpful panel instead of a bare empty table, and point at the Domains tab.
  const domainOnly = all.length === 0 && domains.length > 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <CrawlerVerifyBar projectId={projectId} entities={crawlerOnly} />
      <div className="min-h-0 flex-1">
        {data.length === 0 && all.length > 0 && tf.state.length > 0 ? (
          <EmptyState
            icon={Filter}
            title={`No links match these ${tf.state.length} filter${tf.state.length === 1 ? "" : "s"}`}
            description={
              relaxation
                ? `Dropping “${relaxation.label}” would show ${relaxation.rows.toLocaleString()} links.`
                : "Every active filter would still have to be relaxed to show anything."
            }
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {relaxation && (
                  <Button variant="outline" onClick={() => tf.setClause(relaxation.fieldId, null)}>
                    Remove “{relaxation.label}”
                  </Button>
                )}
                <Button variant="ghost" onClick={tf.clearAll}>
                  Clear all filters
                </Button>
              </div>
            }
          />
        ) : domainOnly ? (
          <EmptyState
            icon={Link2}
            title="No individual links yet"
            description="The reports you imported are domain-level (GSC Top linking sites / Ahrefs Referring domains) and have no per-URL rows. Import Ahrefs 'Backlinks' or GSC 'Latest links / More sample links' for clickable link-level rows. Meanwhile, see the Domains tab."
            action={
              <Button variant="outline" onClick={() => setFilter("backlinks", { tab: "domains" })}>
                See the Domains tab
              </Button>
            }
          />
        ) : (
          <DataTable<LinkEntity>
            data={data}
            columns={columns}
            getRowId={linkRowId}
            searchText={linkSearchText}
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search by referring page or anchor…"
            exportName="ranklens-backlinks"
            totalCount={all.length}
            filterBar={<FilterChipRow ui={filterUi} />}
            collapse={
              grouping === "domain" ? COLLAPSE_BY_DOMAIN : grouping === "page" ? COLLAPSE_BY_PAGE : undefined
            }
            toolbarLeft={
              // shrink-0 so the filter controls keep their full width and the
              // search box (flex-1, min 16rem) gives up space instead — without
              // it, flexbox shrinks this side first and the pinned dropdowns
              // scroll out of sight behind an overflow. flex-nowrap + overflow-x
              // stay as the safety valve for genuinely narrow windows.
              <div className="flex shrink-0 flex-nowrap items-center gap-2 overflow-x-auto">
                <FilterControls ui={filterUi} />
                <div className="inline-flex shrink-0 items-center rounded-full border border-border bg-card p-0.5">
                  {GROUPINGS.map((g) => (
                    <button
                      key={g.value}
                      type="button"
                      onClick={() => setGrouping(g.value)}
                      title={g.title}
                      aria-label={g.label}
                      aria-pressed={grouping === g.value}
                      className={
                        "inline-flex h-6 w-7 items-center justify-center rounded-full transition-colors " +
                        (grouping === g.value
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:bg-accent hover:text-foreground")
                      }
                    >
                      <g.Icon className="h-3.5 w-3.5" />
                    </button>
                  ))}
                </div>
              </div>
            }
            onRowClick={(e) => {
              setSelectedId(e.id);
              setSheetOpen(true);
            }}
          />
        )}
      </div>
      <DetailSheet open={sheetOpen} onOpenChange={setSheetOpen} link={selected} linkSiblings={selectedSiblings} />
    </div>
  );
}
