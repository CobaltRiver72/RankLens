// ---------------------------------------------------------------------------
// Backlink module — "Domains" tab. Referring-domain rollups with a read-only
// detail drawer that lists the links under the selected domain.
// ---------------------------------------------------------------------------

import * as React from "react";
import { fmtInt } from "@/lib/utils";
import { useLiveQuery } from "dexie-react-hooks";
import { primaryLinkMap } from "@/lib/backlinks/primaryLink";
import { verdictMap } from "@/lib/backlinks/verdict";
import { domainFlagMap, quarantineReason } from "@/lib/backlinks/quarantine";
import { splitSpam } from "@/lib/backlinks/spamView";
import { ShowSpamToggle, SuggestionButtons } from "./spamView";
import { useSpamSuggestions } from "@/lib/backlinks/useSpamSuggestions";
import { ExternalLink, Link2, ShieldCheck } from "lucide-react";
import type { DomainEntity } from "@/lib/backlinks/types";
import { useBacklinkImports, useLinkEntities } from "@/lib/useBacklinks";
import { DOMAIN_FILTERS, DOMAIN_PINNED, GROUP_ORDER } from "./filterFields";
import { useTableFilters } from "@/lib/filters/useTableFilters";
import { FilterChipRow, FilterControls, type FilterUi } from "@/components/filters/FilterBar";
import { useAppState } from "@/store/appState";
import { DataTable } from "@/components/DataTable";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput, Toolbar } from "@/components/ui/toolbar";
import { EmptyState } from "@/components/EmptyState";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { TABLE_MEDIA } from "@/lib/ui/sizes";
import { safeHref } from "@/lib/safeHref";
import { AddDomainWorkButton } from "@/components/AddDomainWorkButton";
import { AddToSourcesButton } from "@/components/AddToSourcesButton";
import { SpamToggleButton } from "@/components/SpamToggleButton";
import { VerdictButton } from "@/components/VerdictButton";
import { ClassificationBadge, ToolChips } from "./badges";
import { buildDomainColumns } from "./columns";
import { useFilledDomains } from "./useFilledDomains";
import { sentVisitorsColumn, sentVisitorsStat, useLinkVisitors } from "@/views/ga4channels/linkVisitors";
import { DetailSheet } from "./DetailSheet";

/**
 * The referring-domains table (Links → Sites, and the Spam tab), in one of two modes.
 *
 * "clean" is Links → Sites: spam sites are left out and counted in "Show spam (N)"; with that on they stay in, each marked Spam
 * with why. Sites that only LOOK like spam (the stricter rules, src/lib/spam/own.ts) stay in, with a "Looks like spam" chip. "spam" is
 * the Spam tab: only the confirmed ones. "suggested" is the Spam tab's review list: only the "Looks like spam" ones, with Confirm spam / Not spam. It is the SAME component either way rather than a second screen, which is the
 * only way the Spam tab genuinely keeps every feature — the filters, the column set, the verdicts, the source library and the
 * export are all there by construction instead of by remembering to port them. The paid checks are the Enrich menu's
 * (Links.tsx), told which sites are on screen through `onShown`.
 *
 * Filter state is keyed per mode, so a filter left on one tab does not silently
 * narrow the other.
 */
export function Domains({
  projectId,
  mode = "clean",
  showSpam = false,
  onShowSpam,
  onShown,
  toolbarExtra,
}: {
  projectId: string;
  mode?: "clean" | "spam" | "suggested";
  /** Links → Sites: keep spam sites in the list (marked). The Spam tab ignores it: it is all spam. */
  showSpam?: boolean;
  onShowSpam?: (next: boolean) => void;
  /** The domain keys on screen (filtered, spam left out), for the Enrich menu. */
  onShown?: (domainKeys: string[]) => void;
  /** Controls that sit with the filters (the Show switch and Enrich menu of Links). */
  toolbarExtra?: React.ReactNode;
}) {
  const filterKey = mode === "spam" ? "backlinksSpam" : mode === "suggested" ? "backlinksSuggested" : "backlinksDomains";
  const suggestions = useSpamSuggestions(projectId);
  const { filters } = useAppState();
  const saved = (filters[filterKey] as { search?: string } | undefined) ?? {};
  const [search, setSearch] = React.useState(saved.search ?? "");
  const [selected, setSelected] = React.useState<DomainEntity | null>(null);
  const [sheetOpen, setSheetOpen] = React.useState(false);

  // Paid DR and traffic checks merged in for display (shared with Links to a page: the same numbers on both tabs).
  const domains = useFilledDomains(projectId);
  const links = useLinkEntities(projectId);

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
   * domainKey → how many of its links the API (Ahrefs, DataForSEO) flagged as spam.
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
  const withReason = React.useMemo(
    () =>
      flags
        ? domainsWithVerdict.map((d) => {
            const r = quarantineReason({ spamLinks: d.spamLinks, verdict: d.verdict, flag: flags.get(d.domainKey)?.flag });
            if (r) return { ...d, spamReason: r };
            const sg = suggestions.byDomain.get(d.domainKey);
            return sg ? { ...d, suggestedSpam: sg } : d;
          })
        : null,
    [domainsWithVerdict, flags, suggestions],
  );
  const { visibleDomains, spamCount } = React.useMemo(() => {
    if (!withReason) return { visibleDomains: mode === "clean" ? domainsWithVerdict : [], spamCount: 0 };
    if (mode === "suggested") {
      const sg = withReason.filter((d) => d.suggestedSpam && !d.spamReason);
      return { visibleDomains: sg, spamCount: sg.length };
    }
    if (mode === "spam") {
      const spam = withReason.filter((d) => d.spamReason);
      return { visibleDomains: spam, spamCount: spam.length };
    }
    const split = splitSpam(withReason, (d) => d.spamReason, showSpam);
    return { visibleDomains: split.rows, spamCount: split.spam };
  }, [withReason, domainsWithVerdict, mode, showSpam]);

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
  // Analytics: how many visits each linking site sent. Absent (no column, no card line) for a client with no Analytics.
  const linkVisitors = useLinkVisitors(projectId);
  const columns = React.useMemo(() => {
    const base = buildDomainColumns();
    return linkVisitors ? [...base, sentVisitorsColumn<DomainEntity>((d) => d.displayHost || d.domainKey, linkVisitors)] : base;
  }, [linkVisitors]);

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

  const wide = useMediaQuery(TABLE_MEDIA);
  const loading = flags === undefined;
  const empty = {
    icon: mode === "clean" ? Link2 : ShieldCheck,
    title: mode === "spam" ? "No spam domains" : mode === "suggested" ? "Nothing looks like spam" : "No linking sites yet",
    description:
      mode === "spam"
        ? "Nothing has been set aside as spam for this client."
        : mode === "suggested"
          ? "No linking site matches the stricter spam rules (a template network, an SEO-sales anchor, a throwaway or site-checker name), or you already answered them all."
          : "Import a backlink export to fill this list, one row for each site that links to this client.",
  };
  const empty2 = mode === "clean" && spamCount > 0 ? { ...empty, title: "Only spam sites so far", description: "Turn on Show spam to see them, with why each one is spam." } : empty;
  const open = (d: DomainEntity) => {
    setSelected(d);
    setSheetOpen(true);
  };
  // The phone form has no table search: a plain match on the domain name.
  const cardRows = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? tf.filtered.filter((d) => (d.displayHost ?? d.domainKey).toLowerCase().includes(q)) : tf.filtered;
  }, [tf.filtered, search]);

  // Tell the Enrich menu which sites are on screen (spam left out: nothing is bought for a site already judged worthless).
  const shownKeys = React.useMemo(() => tf.filtered.filter((d) => !d.spamReason).map((d) => d.domainKey), [tf.filtered]);
  React.useEffect(() => {
    onShown?.(shownKeys);
  }, [shownKeys, onShown]);

  return (
    <div className="space-y-3">
      {(toolbarExtra || (mode === "clean" && onShowSpam)) && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">{toolbarExtra}</div>
          {mode === "clean" && onShowSpam && <ShowSpamToggle checked={showSpam} onChange={onShowSpam} count={spamCount} what="linking sites" />}
        </div>
      )}
      {wide ? (
        <>
          {/* Sized to the rows (up to 12): two domains do not sit in a tall empty box. */}
          <TableFrame rows={tf.filtered.length} density="standard" loading={loading} empty={visibleDomains.length === 0 ? empty2 : undefined}>
            <DataTable<DomainEntity>
              data={tf.filtered}
              columns={columns}
              getRowId={(d) => d.id}
              searchText={(d) => d.displayHost ?? d.domainKey}
              search={search}
              onSearchChange={setSearch}
              searchPlaceholder="Search linking sites…"
              exportName="ranklens-referring-domains"
              totalCount={visibleDomains.length}
              density="standard"
              toolbarLeft={<div className="flex shrink-0 items-center gap-2"><FilterControls ui={filterUi} /></div>}
              filterBar={<FilterChipRow ui={filterUi} />}
              onRowClick={open}
            />
          </TableFrame>
          {visibleDomains.length > 0 && <p className="text-xs text-muted-foreground">Click a row to open it.</p>}
        </>
      ) : loading ? (
        <div className="space-y-2" role="status" aria-label="Loading">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-xl bg-muted" />
          ))}
        </div>
      ) : visibleDomains.length === 0 ? (
        <EmptyState {...empty2} />
      ) : (
        <div className="space-y-2">
          <Toolbar left={<FilterControls ui={filterUi} />} />
          <FilterChipRow ui={filterUi} />
          <SearchInput value={search} onChange={setSearch} placeholder="Search linking sites…" label="Search linking sites" className="sm:max-w-none" />
          <PhoneCards
            rows={cardRows}
            getId={(d) => d.id}
            title={(d) => <DomainTitle d={d} />}
            stats={(d) => [
              { label: "Found by", value: <ToolChips gsc={d.inGsc ? "domain" : "none"} inAhrefs={d.inAhrefs} inSemrush={d.inSemrush} inMangools={d.inMangools} inDataforseo={d.inDataforseo} /> },
              { label: "Links", value: <span className="tabular-nums">{fmtInt(d.linkCount)}</span> },
              { label: "Domain rating", value: d.bestDomainRating != null ? <span className="tabular-nums">{fmtInt(d.bestDomainRating)}</span> : "—" },
              { label: "Authority score", value: d.bestAscore != null ? <span className="tabular-nums">{fmtInt(d.bestAscore)}</span> : "—" },
              { label: "Traffic", value: d.domainTraffic != null ? <span className="tabular-nums">{fmtInt(d.domainTraffic)}</span> : "—" },
              ...(linkVisitors ? [sentVisitorsStat(d.displayHost || d.domainKey, linkVisitors)] : []),
              { label: "Status", value: <ClassificationBadge bucket={d.bucket} gsc={d.inGsc ? "domain" : "none"} /> },
              { label: "Your verdict", value: <VerdictButton subjectKind="domain" subjectKey={d.domainKey} /> },
              { label: "Source library", value: <AddToSourcesButton domainKey={d.domainKey} host={d.displayHost || d.domainKey} exampleUrl={d.bestLinkUrl} /> },
              { label: "Work Plan", value: <AddDomainWorkButton host={d.displayHost || d.domainKey} /> },
              {
                label: d.spamReason ? "Spam" : d.suggestedSpam ? "Looks like spam" : "Mark as spam",
                value:
                  !d.spamReason && d.suggestedSpam ? (
                    <SuggestionButtons domainKey={d.domainKey} host={d.displayHost || d.domainKey} reason={d.suggestedSpam} />
                  ) : (
                    <SpamToggleButton domainKey={d.domainKey} host={d.displayHost || d.domainKey} spamLinks={d.spamLinks} verdict={d.verdict} mode={d.spamReason ? "spam" : "clean"} />
                  ),
              },
            ]}
            onOpen={open}
            empty="No linking site matches."
          />
        </div>
      )}
      <DetailSheet open={sheetOpen} onOpenChange={setSheetOpen} domain={selected} domainLinks={domainLinks} />
    </div>
  );
}

/** The domain's name in a phone card: it opens the actual backlink when one is known (the same choice the table makes). */
function DomainTitle({ d }: { d: DomainEntity }) {
  const host = d.displayHost || d.domainKey;
  const linkHref = safeHref(d.bestLinkUrl);
  const href = linkHref ?? safeHref(d.domainKey);
  if (!href) return <span className="block truncate font-medium">{host}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={linkHref ? `Opens ${d.bestLinkUrl}` : `No link URL on file — opens ${host}`}
      className="inline-flex max-w-full min-w-0 items-center gap-1 font-medium text-primary hover:underline"
    >
      <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="truncate">{host}</span>
    </a>
  );
}
