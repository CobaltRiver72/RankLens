// ---------------------------------------------------------------------------
// Backlink module — "All Links" tab. Every reconciled link entity, filterable
// by preset + search, with a read-only detail drawer.
// ---------------------------------------------------------------------------

import * as React from "react";
import { ShieldCheck, Loader2, Filter, Link2, Download } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import type { LinkEntity } from "@/lib/backlinks/types";
import { fillMetricGaps, indexMetricRows } from "@/lib/metricsCache";
import { useBacklinkImports, useDomainEntities } from "@/lib/useBacklinks";
import { verdictMap } from "@/lib/backlinks/verdict";
import { domainFlagMap, isQuarantined } from "@/lib/backlinks/quarantine";
import { useAppState } from "@/store/appState";
import { DataTable } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { VerdictButton } from "@/components/VerdictButton";
import { Button } from "@/components/ui/button";
import { CheckRow } from "@/components/ui/field";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Progress } from "@/components/ui/progress";
import { Segmented } from "@/components/ui/segmented";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtMoney } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { fmtInt } from "@/lib/utils";
import { rankStrings } from "@/lib/engine/search";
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
import { ClassificationBadge, ToolChips } from "./badges";
import { DetailSheet } from "./DetailSheet";
import { QueueButton } from "./QueueButton";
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
const GROUPINGS: Array<{ value: LinkGrouping; label: string; title: string }> = [
  { value: "none", label: "Every link", title: "Every link: one row per referring page → target page (a backlink)" },
  { value: "page", label: "One per page", title: "One per page: collapse to one row per referring page" },
  { value: "domain", label: "One per domain", title: "One per domain: collapse to one representative link per referring domain" },
];

/** The words for the checker being out of reach, kept in one place: what is wrong, and what to do. */
const CHECKER_DOWN = "The checker isn't running. Start it, then try again.";

/** Stable searchText (module-level: an inline lambda re-created per render
 *  defeated DataTable's search memo and re-ranked every row on each keystroke). */
const linkSearchText = (e: LinkEntity) => `${e.displayUrl} ${e.anchor ?? ""}`;
const linkRowId = (e: LinkEntity) => e.id;

const NO_LINKS: LinkEntity[] = [];
const CARDS_PAGE = 40;

type VerifyPhase = "idle" | "checking" | "confirm" | "running" | "done" | "error";

/**
 * Unobtrusive bar offering index verification for crawler-only links (found by
 * Ahrefs/Semrush but absent from GSC, and followed). Flow: probe the companion
 * → estimate scope + cost (free) → confirm with the price on the button → run. verifyLinks() writes VerificationResult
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

  // Nothing to verify and nothing to report — render nothing.
  if (entities.length === 0 && phase === "idle") return null;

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

  // Idle / checking — offer the action. The price comes from a free look first ("See the price"); the paid button carries it.
  if (phase === "idle" || phase === "checking") {
    return (
      <Note
        tone="neutral"
        actions={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void onCollect()}
              disabled={busy}
              title="Free. DataForSEO bills when a check is started, not when its results are read. This recovers checks that were paid for but never landed (a timeout, a refresh, a lost connection)."
            >
              <Download /> Collect paid results · free
            </Button>
            <Button variant="outline" size="sm" onClick={() => void onStart()} disabled={busy}>
              {phase === "checking" ? <Loader2 className="animate-spin" /> : <ShieldCheck />}
              {phase === "checking" ? "Checking…" : "See the price"}
            </Button>
          </>
        }
      >
        {fmtInt(entities.length)} link{entities.length === 1 ? "" : "s"} found by other tools but not in Search Console, and not yet checked against Google
        {uniquePageCount !== entities.length ? ` · ${fmtInt(uniquePageCount)} unique page${uniquePageCount === 1 ? "" : "s"} (you pay once per page, never per link)` : ""}.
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

  // Read here (not through useLinkEntities) so "still loading" stays different from "no links": the table shows a skeleton, not an empty box.
  const rawLive = useLiveQuery(() => db.linkEntity.where("projectId").equals(projectId).toArray(), [projectId]);
  const rawAll = rawLive ?? NO_LINKS;
  const domains = useDomainEntities(projectId);
  const wide = useMediaQuery(TABLE_MEDIA);
  // Phone cards show this many links, then "Show more": they are not virtualised like the table.
  const [cardLimit, setCardLimit] = React.useState(CARDS_PAGE);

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
  React.useEffect(() => {
    if (!import.meta.env.DEV) return;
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
  }, [all, data, tf.state]);

  // The rows as the table would draw them, for phone cards (the table does its own search and collapse): ranked by the search words,
  // then one representative per page or domain, the way the table collapses.
  const collapseBy = grouping === "domain" ? COLLAPSE_BY_DOMAIN : grouping === "page" ? COLLAPSE_BY_PAGE : null;
  const shownRows = React.useMemo(() => {
    let rows = data;
    if (!wide && search.trim()) {
      const ranked = rankStrings(search, data.map(linkSearchText));
      rows = ranked.map((r) => data[r.index]);
    }
    if (!collapseBy) return rows;
    const best = new Map<string, LinkEntity>();
    for (const r of rows) {
      const k = collapseBy.key(r);
      const cur = best.get(k);
      if (!cur || collapseBy.score(r) > collapseBy.score(cur)) best.set(k, r);
    }
    return rows.filter((r) => best.get(collapseBy.key(r)) === r);
  }, [data, search, wide, collapseBy]);

  // Domain-only import: reports were domain-granularity (GSC Top linking sites /
  // Ahrefs Referring domains) so reconcile produced domains but no per-URL links.
  // Show a helpful panel instead of a bare empty table, and point at the Domains tab.
  const domainOnly = all.length === 0 && domains.length > 0;

  const filterControls = (
    // wrap, never scroll: the filter controls, then the row switch, as one toolbar that wraps as a whole.
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <FilterControls ui={filterUi} />
      <Segmented size="default" label="Rows shown" options={GROUPINGS} value={grouping} onChange={setGrouping} />
    </div>
  );

  return (
    <div className="space-y-3">
      <CrawlerVerifyBar projectId={projectId} entities={crawlerOnly} />
      {data.length === 0 && all.length > 0 && tf.state.length > 0 ? (
        <EmptyState
          icon={Filter}
          title={`No links match these ${tf.state.length} filter${tf.state.length === 1 ? "" : "s"}`}
          description={
            relaxation
              ? `Dropping “${relaxation.label}” would show ${fmtInt(relaxation.rows)} links.`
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
          description="Your imports list sites, not pages. Import an Ahrefs Backlinks or Search Console Latest links export to see each link."
          action={
            <Button variant="outline" onClick={() => setFilter("backlinks", { tab: "domains" })}>
              See the Domains tab
            </Button>
          }
        />
      ) : wide ? (
        <>
          {/* Sized to the rows (up to 12), then it scrolls inside: two links do not sit in a tall empty box. */}
          <TableFrame
            rows={shownRows.length}
            density="twoLine"
            loading={rawLive === undefined}
            empty={{ icon: Link2, title: "No links yet", description: "Import a backlink export and every link shows up here." }}
          >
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
              density="twoLine"
              filterBar={<FilterChipRow ui={filterUi} />}
              collapse={collapseBy ?? undefined}
              toolbarLeft={filterControls}
              onRowClick={(e) => {
                setSelectedId(e.id);
                setSheetOpen(true);
              }}
            />
          </TableFrame>
          <p className="text-xs text-muted-foreground">Click a row to open it.</p>
        </>
      ) : (
        <div className="space-y-2">
          <Toolbar left={filterControls} />
          <FilterChipRow ui={filterUi} />
          <SearchInput value={search} onChange={setSearch} placeholder="Search by referring page or anchor…" label="Search links" className="sm:max-w-none" />
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {fmtInt(shownRows.length)}
            {shownRows.length !== all.length ? ` of ${fmtInt(all.length)}` : ""} link{shownRows.length === 1 ? "" : "s"}
          </p>
          <PhoneCards<LinkEntity>
            rows={shownRows.slice(0, cardLimit)}
            getId={linkRowId}
            title={(e) => <LinkCardTitle link={e} />}
            stats={(e) => [
              { label: "Found by", value: <ToolChips gsc={e.gsc} inAhrefs={e.inAhrefs} inSemrush={e.inSemrush} inMangools={e.inMangools} inDataforseo={e.inDataforseo} /> },
              { label: "Classification", value: <ClassificationBadge bucket={e.bucket} gsc={e.gsc} /> },
              { label: "DR", value: e.domainRating != null ? fmtInt(e.domainRating) : null },
              { label: "Traffic", value: e.domainTraffic != null ? fmtInt(e.domainTraffic) : null },
              { label: "Anchor", value: e.anchor ? <span className="block truncate" title={e.anchor}>{e.anchor}</span> : null },
              { label: "Checked", value: <VerdictButton subjectKind="link" subjectKey={e.sourceUrlKey} compact /> },
              { label: "Action queue", value: <QueueButton entity={e} /> },
            ]}
            onOpen={(e) => {
              setSelectedId(e.id);
              setSheetOpen(true);
            }}
            empty="No links to show."
          />
          {shownRows.length > cardLimit && (
            <Button variant="outline" className="w-full" onClick={() => setCardLimit((n) => n + CARDS_PAGE)}>
              Show more ({fmtInt(shownRows.length - cardLimit)} left)
            </Button>
          )}
        </div>
      )}
      <DetailSheet open={sheetOpen} onOpenChange={setSheetOpen} link={selected} linkSiblings={selectedSiblings} />
    </div>
  );
}

/** A link's title line on a phone card: the referring page, and under it the page of yours it points at. */
function LinkCardTitle({ link }: { link: LinkEntity }) {
  const target = link.targetUrlKey;
  const slash = target ? target.indexOf("/") : -1;
  const path = target ? (slash >= 0 ? target.slice(slash) : "/") : "";
  return (
    <div className="min-w-0">
      <div className="truncate text-sm font-medium" title={link.displayUrl}>
        {link.displayUrl}
      </div>
      {path && (
        <div className="truncate text-xs text-muted-foreground" title={target}>
          → {path}
        </div>
      )}
    </div>
  );
}
