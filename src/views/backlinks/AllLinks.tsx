// ---------------------------------------------------------------------------
// Backlink module — Links → Pages and Links → Links (the old "All links" tab). Every reconciled link entity, filterable
// by preset + search, with a read-only detail drawer. Pages = one row per referring page, Links = every link.
// ---------------------------------------------------------------------------

import * as React from "react";
import { Filter, Link2 } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import type { LinkEntity } from "@/lib/backlinks/types";
import { fillMetricGaps, indexMetricRows } from "@/lib/metricsCache";
import { useBacklinkImports, useDomainEntities } from "@/lib/useBacklinks";
import { verdictMap } from "@/lib/backlinks/verdict";
import { domainFlagMap, quarantineReason } from "@/lib/backlinks/quarantine";
import { splitSpam } from "@/lib/backlinks/spamView";
import { useSpamSuggestions } from "@/lib/backlinks/useSpamSuggestions";
import { ShowSpamToggle } from "./spamView";
import { useAppState } from "@/store/appState";
import { DataTable } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { VerdictButton } from "@/components/VerdictButton";
import { Button } from "@/components/ui/button";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { TABLE_MEDIA } from "@/lib/ui/sizes";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { fmtInt } from "@/lib/utils";
import { rankStrings } from "@/lib/engine/search";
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

/** Score a link as the representative for its domain: editable first, then DR,
 *  then URL rating, then a followed link. Bigger = better. */
function repScore(e: LinkEntity): number {
  let s = 0;
  if (isEditableLink(e)) s += 1_000_000;
  if (!e.nofollow) s += 100_000;
  s += Math.round((e.domainRating ?? 0) * 100 + (e.urlRating ?? 0));
  return s;
}

/** Collapse config for DataTable (collapse runs AFTER search/filters so a
 *  filtered-for row can never be hidden behind a losing representative). */
/** One row per referring PAGE. A page that links to three of your pages is
 *  three link entities (source→target is the unit of a backlink) — correct, but
 *  it reads as duplicate rows when the Target column is off-screen. */
const COLLAPSE_BY_PAGE = {
  key: (e: LinkEntity) => e.sourceUrlKey || e.id,
  score: repScore,
};

/** Links → Show: "pages" is one row per referring page, "links" every link (one row per referring page → your page). */
export type LinkGrouping = "none" | "page";

/** Stable searchText (module-level: an inline lambda re-created per render
 *  defeated DataTable's search memo and re-ranked every row on each keystroke). */
const linkSearchText = (e: LinkEntity) => `${e.displayUrl} ${e.anchor ?? ""}`;
const linkRowId = (e: LinkEntity) => e.id;

const NO_LINKS: LinkEntity[] = [];
const CARDS_PAGE = 40;

export function AllLinks({
  projectId,
  grouping,
  showSpam,
  onShowSpam,
  onShown,
  toolbarExtra,
  onSeeSites,
}: {
  projectId: string;
  /** From Links' Show switch: "page" = Pages (one row per referring page), "none" = Links (every link). */
  grouping: LinkGrouping;
  showSpam: boolean;
  onShowSpam: (next: boolean) => void;
  /** The domain keys of the links on screen (spam left out), for the Enrich menu. */
  onShown?: (domainKeys: string[]) => void;
  /** Controls that sit with the filters (the Show switch and Enrich menu of Links). */
  toolbarExtra?: React.ReactNode;
  /** Domain-only imports: switch Show to Sites. */
  onSeeSites?: () => void;
}) {
  const { consumeNavPayload, filters } = useAppState();
  const saved = (filters.backlinksLinks as { search?: string } | undefined) ?? {};
  const [search, setSearch] = React.useState(saved.search ?? "");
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
  // Each link carries why its site is spam (merged here, for display: never stored).
  // "Looks like spam" (the stricter rules, suggested only): the link stays in the list with a chip, nothing is hidden for it.
  const suggestions = useSpamSuggestions(projectId);
  const withReason = React.useMemo(() => {
    if (!flags) return null;
    return allWithVerdict.map((l) => {
      const r = quarantineReason({ spamLinks: spamCountByDomain.get(l.sourceDomainKey), verdict: l.verdict, flag: flags.get(l.sourceDomainKey)?.flag });
      if (r) return { ...l, spamReason: r };
      const sg = suggestions.byDomain.get(l.sourceDomainKey);
      return sg ? { ...l, suggestedSpam: sg } : l;
    });
  }, [allWithVerdict, flags, spamCountByDomain, suggestions]);
  const { rows: cleanLinks, spam: spamCount } = React.useMemo(
    () => (withReason ? splitSpam(withReason, (l) => l.spamReason, showSpam) : { rows: allWithVerdict, spam: 0 }),
    [withReason, allWithVerdict, showSpam],
  );

  const tf = useTableFilters(LINK_FILTERS, "backlinksLinks", cleanLinks, BACKLINK_VIEWS, {
    search,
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

  // The Enrich menu (Links.tsx) acts on the sites of the links on screen; spam is left out of what it can buy.
  const shownKeys = React.useMemo(() => [...new Set(data.filter((l) => !l.spamReason).map((l) => l.sourceDomainKey))], [data]);
  React.useEffect(() => {
    onShown?.(shownKeys);
  }, [shownKeys, onShown]);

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
  const collapseBy = grouping === "page" ? COLLAPSE_BY_PAGE : null;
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

  const filterControls = <FilterControls ui={filterUi} />;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">{toolbarExtra}</div>
        <ShowSpamToggle checked={showSpam} onChange={onShowSpam} count={spamCount} what="links" />
      </div>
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
            onSeeSites && (
              <Button variant="outline" onClick={onSeeSites}>
                See the Sites list
              </Button>
            )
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
