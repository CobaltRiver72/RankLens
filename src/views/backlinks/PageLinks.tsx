// ---------------------------------------------------------------------------
// Backlinks → Your links → Pages: paste one of the client's URLs (or pick one of
// its linked pages) and see every backlink that reaches it — by its exact URL,
// by another spelling of it, or through a redirect — with who links, what the
// anchors say, what Google counts, and the links planned or bought for it.
//
// The rules are lib/backlinks/linksToPage.ts, shared with the MCP's
// links_to_page. Links come through Anchors' useReportLinks, so DR, verdicts
// and the spam split are exactly All Links' and a count here matches there.
// Read-only: computed on open, nothing stored.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { ArrowRight, ExternalLink, Info, Search, X } from "lucide-react";
import { db } from "@/lib/db";
import { rowsByImport } from "@/lib/backlinks/rowStore";
import { projectDomain } from "@/lib/projectDomain";
import { ANCHOR_LABEL, ANCHOR_TYPES } from "@/lib/backlinks/anchors";
import { linkedPages, linksToPage, pageKeyFor, type PageDomain, type PageLink } from "@/lib/backlinks/linksToPage";
import { useAppState } from "@/store/appState";
import { LINKS_TO_PAGE_FILTER } from "./openLinksToPage";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip, type ChipProps } from "@/components/ui/chip";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { Segmented } from "@/components/ui/segmented";
import { StatCard, StatGrid } from "@/components/ui/stat-card";
import { TableFrame } from "@/components/ui/table-frame";
import { SearchInput } from "@/components/ui/toolbar";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { fmtDate } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { cn, fmtInt, fmtPct } from "@/lib/utils";
import { ClassificationBadge, DomainRatingCell, RelBadge, ToolChips } from "./badges";
import { LiveMark, liveMetricTitle } from "./columns";
import { useFilledDomains } from "./useFilledDomains";
import { ShowSpamToggle, useShowSpam } from "./spamView";
import { sentVisitorsColumn, sentVisitorsStat, useLinkVisitors, type LinkVisitors } from "@/views/ga4channels/linkVisitors";
import { verdictMap } from "@/lib/backlinks/verdict";
import { BUCKET_LABEL } from "@/lib/backlinks/copy";
import type { DomainEntity } from "@/lib/backlinks/types";
import { VerdictButton } from "@/components/VerdictButton";
import { TYPE_COLOR, useClassifier, useReportLinks, type ReportLink } from "./Anchors";
import { StackedBar } from "@/components/charts/BarTip";

type Row = PageLink<ReportLink>;
/** A linking site as the Domains tab knows it (traffic, authority score, classification, your verdict), by its domain key. */
type Facts = Map<string, DomainEntity>;
type TopPage = ReturnType<typeof linkedPages>[number];
const FILTER_KEY = LINKS_TO_PAGE_FILTER;

const pathOf = (url: string) => url.replace(/^(https?:\/\/)?[^/]+/i, "") || "/";
const hrefOf = (keyOrUrl: string) => (/^https?:\/\//i.test(keyOrUrl) ? keyOrUrl : `https://${keyOrUrl}`);

export function PageLinks({ projectId }: { projectId: string }) {
  // Analytics: how many visits each linking site sent (to any page of the client). Absent for a client with no Analytics.
  const linkVisitors = useLinkVisitors(projectId);
  const { filters, setFilter } = useAppState();
  const saved = (filters[FILTER_KEY] as { page?: string; view?: "domains" | "links" } | undefined) ?? {};
  const [text, setText] = React.useState(saved.page ?? "");
  const [page, setPage] = React.useState(saved.page ?? "");
  const view = saved.view ?? "domains";
  // Show spam (N): the one switch for every Backlinks list (off until turned on).
  const [includeSpam, setIncludeSpam] = useShowSpam();
  const save = (patch: Partial<typeof saved>) => setFilter(FILTER_KEY, { ...saved, ...patch });

  // Another screen may point this tab at a page while it is open.
  React.useEffect(() => {
    if (saved.page !== undefined && saved.page !== page) {
      setPage(saved.page);
      setText(saved.page);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved.page]);

  const wide = useMediaQuery(TABLE_MEDIA);
  const all = useReportLinks(projectId);
  // Each linking site's numbers from the Domains tab, so they are here too (2026-10-16: "with the traffic and all other metrics, so I
  // don't have to go back to the Domains tab and check").
  const filledDomains = useFilledDomains(projectId);
  const domainVerdicts = useLiveQuery(() => verdictMap(projectId, "domain"), [projectId]);
  const facts = React.useMemo<Facts>(() => {
    const m: Facts = new Map();
    for (const d of filledDomains) {
      const v = domainVerdicts?.get(d.domainKey);
      m.set(d.domainKey, v ? { ...d, verdict: v.verdict } : d);
    }
    return m;
  }, [filledDomains, domainVerdicts]);

  const { classify, ready } = useClassifier(projectId);
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const redirects = useLiveQuery(() => db.redirectResult.toArray(), []);
  const planItems = useLiveQuery(() => db.linkPlanItem.where("projectId").equals(projectId).toArray(), [projectId]);
  // Google's own count per page: the newest "Top target pages" export.
  const gscTargets = useLiveQuery(async () => {
    const imports = (await db.backlinkImport.where("projectId").equals(projectId).toArray()).filter((i) => i.reportType === "gsc_top_target_pages");
    const newest = imports.sort((a, b) => b.asOf.localeCompare(a.asOf) || b.importedAt - a.importedAt)[0];
    return newest ? { asOf: newest.asOf, rows: await rowsByImport(projectId, newest.id) } : null;
  }, [projectId]);

  const site = project ? projectDomain(project) : undefined;
  const pageKey = page ? pageKeyFor(page, site) : null;
  const suggestions = React.useMemo(() => linkedPages(all ?? [], !includeSpam, redirects ?? []), [all, includeSpam, redirects]);

  const result = React.useMemo(() => {
    if (!pageKey || !all || !redirects || !planItems || gscTargets === undefined) return null;
    return linksToPage({
      pageKey,
      links: all,
      redirects,
      planItems,
      gscTargets: gscTargets?.rows ?? [],
      classify,
      excludeQuarantined: !includeSpam,
    });
  }, [pageKey, all, redirects, planItems, gscTargets, classify, includeSpam]);

  function go(next: string) {
    const v = next.trim();
    setText(v);
    setPage(v);
    save({ page: v });
  }

  if (!all || !ready) {
    return (
      <TableFrame rows={0} loading>
        {null}
      </TableFrame>
    );
  }
  if (all.length === 0) {
    return <EmptyState icon={Info} title="No backlinks yet" description="Import an Ahrefs, Semrush, Mangools or Search Console links export (or pull DataForSEO) to see the links to each page." />;
  }

  return (
    <div className="space-y-3">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          go(text);
        }}
      >
        <div className="relative min-w-[16rem] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            list="page-links-suggestions"
            placeholder={site ? `A page URL, or a path like /services/ on ${site}` : "A page URL, e.g. https://example.com/services/"}
            aria-label="Page URL"
            className="pl-8"
          />
          <datalist id="page-links-suggestions">
            {suggestions.slice(0, 200).map((s) => (
              <option key={s.pageKey} value={s.url}>
                {`${s.domains} sites · ${s.links} links`}
              </option>
            ))}
          </datalist>
        </div>
        <Button type="submit" disabled={!text.trim()}>
          Show links
        </Button>
        {page && (
          <Button type="button" variant="ghost" size="icon" onClick={() => go("")} aria-label="Clear the page" title="Clear the page">
            <X />
          </Button>
        )}
        <ShowSpamToggle checked={includeSpam} onChange={setIncludeSpam} count={(all ?? []).filter((l) => l.quarantined).length} what="links" />
      </form>

      {!page ? (
        <TopPages pages={suggestions} onPick={go} wide={wide} />
      ) : !pageKey ? (
        <Note tone="warning">
          {page.startsWith("/") && !site ? "A path needs the client's domain, and this client has none set. Paste the full URL instead." : `"${page}" is not a web address RankLens can read.`}
        </Note>
      ) : result ? (
        <PageResult result={result} view={view} onView={(v) => save({ view: v })} gscAsOf={gscTargets?.asOf} onOpen={go} wide={wide} facts={facts} linkVisitors={linkVisitors} />
      ) : (
        <div className="h-24 animate-pulse rounded-xl bg-muted" role="status" aria-label="Loading" />
      )}
    </div>
  );
}

const TOP_COLUMNS: ColumnDef<TopPage, unknown>[] = [
  {
    id: "page",
    header: "Page",
    accessorFn: (p) => pathOf(p.url),
    size: COL_W.primary,
    cell: ({ row }) => (
      <span className="block truncate" title={row.original.url}>
        {pathOf(row.original.url)}
      </span>
    ),
    meta: { label: "Page" } satisfies ColumnMetaRL,
  },
  { id: "sites", header: "Linking sites", accessorFn: (p) => p.domains, size: COL_W.number, cell: ({ getValue }) => fmtInt(getValue() as number), meta: { label: "Linking sites", align: "right" } satisfies ColumnMetaRL },
  { id: "links", header: "Links", accessorFn: (p) => p.links, size: COL_W.narrow, cell: ({ getValue }) => fmtInt(getValue() as number), meta: { label: "Links", align: "right" } satisfies ColumnMetaRL },
  {
    id: "via",
    header: "Via redirect",
    accessorFn: (p) => p.viaRedirect,
    size: COL_W.number,
    cell: ({ getValue }) => ((getValue() as number) ? fmtInt(getValue() as number) : "—"),
    meta: { label: "Via redirect", align: "right" } satisfies ColumnMetaRL,
  },
];

function TopPages({ pages, onPick, wide }: { pages: TopPage[]; onPick: (url: string) => void; wide: boolean }) {
  if (!pages.length) return <p className="text-sm text-muted-foreground">No links name a target page yet (domain-level exports do not).</p>;
  const shown = pages.slice(0, 12);
  return (
    <Section title="Most-linked pages" description="Pick one, or paste any URL above: a page with no links says so.">
      {wide ? (
        <>
          <TableFrame rows={shown.length} density="compact">
            <DataTable<TopPage>
              data={shown}
              columns={TOP_COLUMNS}
              getRowId={(p) => p.pageKey}
              searchText={(p) => p.url}
              searchPlaceholder="Search pages…"
              exportName="ranklens-most-linked-pages"
              density="compact"
              onRowClick={(p) => onPick(p.url)}
            />
          </TableFrame>
          <p className="text-xs text-muted-foreground">Click a row to see its links.</p>
        </>
      ) : (
        <PhoneCards
          rows={shown}
          getId={(p) => p.pageKey}
          title={(p) => (
            <span className="block truncate font-medium" title={p.url}>
              {pathOf(p.url)}
            </span>
          )}
          stats={(p) => [
            { label: "Linking sites", value: <span className="tabular-nums">{fmtInt(p.domains)}</span> },
            { label: "Links", value: <span className="tabular-nums">{fmtInt(p.links)}</span> },
            { label: "Via redirect", value: p.viaRedirect ? <span className="tabular-nums">{fmtInt(p.viaRedirect)}</span> : null },
          ]}
          onOpen={(p) => onPick(p.url)}
          openLabel="See the links"
        />
      )}
    </Section>
  );
}

function PageResult({
  result,
  view,
  onView,
  gscAsOf,
  onOpen,
  wide,
  facts,
  linkVisitors,
}: {
  result: ReturnType<typeof linksToPage<ReportLink>>;
  view: "domains" | "links";
  onView: (v: "domains" | "links") => void;
  gscAsOf?: string;
  onOpen: (page: string) => void;
  wide: boolean;
  facts: Facts;
  /** Visits each linking site sent (Google Analytics); null for a client with no Analytics. */
  linkVisitors: LinkVisitors | null;
}) {
  const s = result.summary;
  const domainColumns = React.useMemo(() => {
    const base = buildDomainColumns(facts);
    return linkVisitors ? [...base, sentVisitorsColumn<PageDomain>((d) => d.domain, linkVisitors)] : base;
  }, [facts, linkVisitors]);
  const linkColumns = React.useMemo(() => buildLinkColumns(facts), [facts]);
  const url = hrefOf(result.pageKey);
  const [cardSearch, setCardSearch] = React.useState("");
  const q = cardSearch.trim().toLowerCase();
  const domainCards = q ? result.domains.filter((d) => `${d.domain} ${d.anchors.join(" ")}`.toLowerCase().includes(q)) : result.domains;
  const linkCards = q ? result.links.filter((l) => `${l.displayUrl} ${l.anchor ?? ""}`.toLowerCase().includes(q)) : result.links;
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <a href={url} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1.5 text-base font-semibold [overflow-wrap:anywhere] hover:underline">
          {result.pageKey} <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
        </a>
        {s.quarantinedHidden > 0 && <span className="text-xs text-muted-foreground">{fmtInt(s.quarantinedHidden)} spam links hidden</span>}
      </div>

      {result.redirectsTo && (
        <Note
          tone="warning"
          actions={
            <Button size="sm" variant="outline" onClick={() => onOpen(result.redirectsTo!.url)}>
              Open that page
            </Button>
          }
        >
          This URL redirects to <span className="font-medium [overflow-wrap:anywhere]">{result.redirectsTo.key}</span>
          {result.redirectsTo.status ? ` (ends ${result.redirectsTo.status})` : ""}, so the links below now count for that page.
        </Note>
      )}

      {s.links === 0 ? (
        <EmptyState
          icon={Info}
          title="No known links to this page"
          description={`None of the imported exports has a link to this URL, another spelling of it, or a URL that redirects to it.${s.gscIncomingLinks ? ` Search Console counts ${fmtInt(s.gscIncomingLinks)} incoming links, though: import a links export that names target pages (Ahrefs, Semrush) to see them.` : ""}`}
        />
      ) : (
        <>
          <StatGrid cols={3}>
            <StatCard label="Linking sites" value={fmtInt(s.referringDomains)} />
            <StatCard label="Links" value={fmtInt(s.links)} />
            <StatCard label="Sites that follow" value={fmtInt(s.dofollowDomains)} meta={`${fmtInt(s.dofollowLinks)} followed links`} title={`${fmtInt(s.dofollowLinks)} followed links`} />
            <StatCard label="New in 90 days" value={fmtInt(s.newLast90Days)} meta="first seen in that time" />
            <StatCard
              label="Lost"
              value={fmtInt(s.lost)}
              tone={s.lost ? "warning" : "neutral"}
              meta="checked and gone"
              title={`Checked and gone. ${fmtInt(s.reportedLost)} more reported lost by a crawler.`}
            />
            <StatCard
              label="Google counts"
              value={s.gscIncomingLinks == null ? "—" : fmtInt(s.gscIncomingLinks)}
              meta={s.gscIncomingLinks == null ? "import Top target pages to see it" : `in Search Console${gscAsOf ? `, ${fmtDate(gscAsOf)}` : ""}`}
              title={s.gscIncomingLinks == null ? "Import Search Console's Top target pages export to see Google's own count." : `Incoming links in Search Console's Top target pages${gscAsOf ? `, as of ${fmtDate(gscAsOf)}` : ""}`}
            />
          </StatGrid>

          {result.otherForms.length > 0 && (
            <Card className="space-y-2 p-4">
              <h3 className="text-sm font-semibold">Also counted as this page</h3>
              <ul className="space-y-1 text-xs text-muted-foreground">
                {result.otherForms.slice(0, 8).map((f) => (
                  <li key={f.url} className="flex flex-wrap items-center gap-1.5">
                    <span className="[overflow-wrap:anywhere]">{f.url}</span>
                    <ArrowRight className="h-3 w-3 shrink-0" aria-hidden />
                    <span>
                      {f.match === "redirect" ? `redirects here${f.redirectStatus ? ` (ends ${f.redirectStatus})` : ""}` : "same page, written differently"} · {fmtInt(f.links)} link{f.links === 1 ? "" : "s"}
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {result.anchors && <AnchorBar profile={result.anchors} />}
        </>
      )}

      {result.planned.length > 0 && <Planned items={result.planned} />}

      {s.links > 0 &&
        (wide ? (
          <>
            {/* Sized to the rows (up to 12), so a few links do not sit in a tall empty box. */}
            <TableFrame rows={view === "domains" ? result.domains.length : result.links.length} density={view === "domains" ? "standard" : "twoLine"}>
              {view === "domains" ? (
                <DataTable<PageDomain>
                  data={result.domains}
                  columns={domainColumns}
                  getRowId={(d) => d.domain}
                  searchText={(d) => `${d.domain} ${d.anchors.join(" ")}`}
                  searchPlaceholder="Search sites or anchors…"
                  exportName="ranklens-links-to-page-domains"
                  density="standard"
                  toolbarLeft={<ViewSwitch view={view} onView={onView} />}
                />
              ) : (
                <DataTable<Row>
                  data={result.links}
                  columns={linkColumns}
                  getRowId={(l) => `${l.sourceUrlKey} ${l.targetUrlKey}`}
                  searchText={(l) => `${l.displayUrl} ${l.anchor ?? ""}`}
                  searchPlaceholder="Search linking pages or anchors…"
                  exportName="ranklens-links-to-page"
                  density="twoLine"
                  toolbarLeft={<ViewSwitch view={view} onView={onView} />}
                />
              )}
            </TableFrame>
          </>
        ) : (
          <div className="space-y-2">
            <ViewSwitch view={view} onView={onView} />
            <SearchInput value={cardSearch} onChange={setCardSearch} placeholder={view === "domains" ? "Search sites or anchors…" : "Search linking pages or anchors…"} className="sm:max-w-none" />
            {view === "domains" ? (
              <PhoneCards
                rows={domainCards}
                getId={(d) => d.domain}
                title={(d) => (
                  <a href={hrefOf(d.domain)} target="_blank" rel="noreferrer" className="block truncate font-medium text-primary hover:underline" title={d.domain}>
                    {d.domain}
                  </a>
                )}
                stats={(d) => [
                  { label: "Domain rating", value: drOf(d, facts) == null ? "—" : <span className="tabular-nums">{drOf(d, facts)}</span> },
                  { label: "Traffic", value: <TrafficCell f={facts.get(d.domain)} /> },
                  { label: "AS", value: facts.get(d.domain)?.bestAscore ?? "—" },
                  { label: "Links", value: <span className="tabular-nums">{fmtInt(d.links)}</span> },
                  ...(linkVisitors ? [sentVisitorsStat(d.domain, linkVisitors)] : []),
                  { label: "Followed", value: <span className="tabular-nums">{fmtInt(d.dofollow)}</span> },
                  { label: "First seen", value: fmtDate(d.firstSeen) },
                  { label: "Status", value: <DomainStatus d={d} /> },
                  { label: "Anchors", value: <span className="block truncate" title={d.anchors.join(" · ")}>{d.anchors.join(" · ") || "—"}</span> },
                  { label: "Your verdict", value: <VerdictButton subjectKind="domain" subjectKey={d.domain} compact /> },
                ]}
                empty="No site matches."
              />
            ) : (
              <PhoneCards
                rows={linkCards}
                getId={(l) => `${l.sourceUrlKey} ${l.targetUrlKey}`}
                title={(l) => (
                  <a href={hrefOf(l.displayUrl)} target="_blank" rel="noreferrer" className="block truncate font-medium text-primary hover:underline" title={l.referringTitle ?? l.displayUrl}>
                    {l.displayUrl}
                  </a>
                )}
                stats={(l) => [
                  { label: "Anchor", value: l.anchor ? <span className="block truncate" title={l.anchor}>{l.anchor}</span> : <span className="italic text-muted-foreground">(no text)</span> },
                  { label: "Domain rating", value: l.domainRating == null ? "—" : <span className="tabular-nums">{l.domainRating}</span> },
                  { label: "Site traffic", value: <TrafficCell f={facts.get(l.sourceDomainKey)} /> },
                  { label: "Link type", value: <RelBadge nofollow={l.nofollow} ugc={l.ugc} sponsored={l.sponsored} mixed={l.relDisagreement} /> },
                  { label: "Found by", value: <ToolChips gsc={l.gsc} inAhrefs={l.inAhrefs} inSemrush={l.inSemrush} inMangools={l.inMangools} inDataforseo={l.inDataforseo} /> },
                  { label: "First seen", value: fmtDate(l.firstSeen) },
                  { label: "Reaches it", value: MATCH_LABEL[l.match] },
                  { label: "Status", value: <LinkStatus l={l} /> },
                ]}
                empty="No link matches."
              />
            )}
          </div>
        ))}
    </>
  );
}

function ViewSwitch({ view, onView }: { view: "domains" | "links"; onView: (v: "domains" | "links") => void }) {
  return (
    <Segmented
      options={[
        { value: "domains", label: "By site" },
        { value: "links", label: "Every link" },
      ]}
      value={view}
      onChange={onView}
      size="default"
      label="Group links"
    />
  );
}

function AnchorBar({ profile }: { profile: NonNullable<ReturnType<typeof linksToPage>["anchors"]> }) {
  const pct = (n: number) => fmtPct(profile.links ? n / profile.links : 0, 0);
  const shown = ANCHOR_TYPES.filter(({ type }) => profile.byType[type].links > 0);
  return (
    <Card className="space-y-2 p-4">
      <h3 className="text-sm font-semibold">Anchors to this page</h3>
      <StackedBar
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
        title="Anchors to this page"
        unit="link"
        total={profile.links}
        segments={shown.map(({ type }) => ({ key: type, label: ANCHOR_LABEL[type], value: profile.byType[type].links, className: TYPE_COLOR[type], note: `${profile.byType[type].domains} site${profile.byType[type].domains === 1 ? "" : "s"}` }))}
      />
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {shown.map(({ type, label }) => (
          <span key={type} className="inline-flex items-center gap-1.5">
            <span className={cn("h-2 w-2 rounded-full", TYPE_COLOR[type])} aria-hidden />
            {label} {pct(profile.byType[type].links)}
          </span>
        ))}
      </div>
    </Card>
  );
}

/** A planned link's status in plain words, as one quiet chip. */
const PLAN_CHIP: Record<string, { label: string; variant: NonNullable<ChipProps["variant"]> }> = {
  planned: { label: "Planned", variant: "neutral" },
  ordered: { label: "Ordered", variant: "info" },
  live: { label: "Live", variant: "good" },
  verified: { label: "Verified", variant: "good" },
  "wrong-target": { label: "Wrong page", variant: "warning" },
  lost: { label: "Lost", variant: "bad" },
  cancelled: { label: "Cancelled", variant: "neutral" },
};

function Planned({ items }: { items: ReturnType<typeof linksToPage>["planned"] }) {
  const { setView } = useAppState();
  return (
    <Card className="space-y-2 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">Planned and bought links for this page ({items.length})</h3>
        <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setView("linkplan")}>
          Open the Link Plan
        </Button>
      </div>
      <ul className="divide-y text-sm">
        {items.slice(0, 12).map((p) => {
          const chip = PLAN_CHIP[p.status] ?? { label: p.status, variant: "neutral" as const };
          return (
            <li key={p.id} className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="tabular-nums text-muted-foreground">{p.month}</span> · {p.vendorDomain ?? "no vendor yet"}
                {p.anchorText ? ` · "${p.anchorText}"` : p.anchorType ? ` · ${p.anchorType}` : ""}
              </span>
              <Chip variant={chip.variant}>{chip.label}</Chip>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

const meta = (m: ColumnMetaRL) => m;
const MATCH_LABEL = { exact: "This URL", variant: "Another spelling", redirect: "Via redirect" } as const;

/** One site's status for this page: lost, or how its links reach it. */
function DomainStatus({ d }: { d: PageDomain }) {
  return d.allLost ? <Chip variant="bad">Lost</Chip> : <span className="text-xs text-muted-foreground">{d.matches.map((m) => MATCH_LABEL[m]).join(", ")}</span>;
}

/** One link's status: lost, reported lost, live, or not checked: the same size and place in both tables. */
function LinkStatus({ l }: { l: Row }) {
  if (l.linkLive === "lost") return <Chip variant="bad">Lost</Chip>;
  if (l.reportedLost) return <Chip variant="warning">Reported lost</Chip>;
  if (l.linkLive === "live") return <Chip variant="good">Live</Chip>;
  return <span className="text-xs text-muted-foreground">Not checked</span>;
}

/** The site's best domain rating: the Domains tab's (live checks merged in), else the best among its links to this page. */
const drOf = (d: PageDomain, facts: Facts) => facts.get(d.domain)?.bestDomainRating ?? d.bestDr ?? null;

/** A site's traffic as the Domains tab shows it: the live-check mark, and its date on hover. */
function TrafficCell({ f }: { f: DomainEntity | undefined }) {
  if (f?.domainTraffic == null) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex items-center gap-1 tabular-nums" title={liveMetricTitle(f.trafficLive)}>
      {fmtInt(f.domainTraffic)}
      <LiveMark live={f.trafficLive != null} />
    </span>
  );
}

/** Traffic, AS, classification and your verdict come from the Domains tab (`facts`), so a site reads the same on both tabs. */
const buildDomainColumns = (facts: Facts): ColumnDef<PageDomain, unknown>[] => [
  {
    id: "domain",
    header: "Linking site",
    accessorFn: (d) => d.domain,
    size: COL_W.text,
    cell: ({ row }) => (
      <a href={hrefOf(row.original.domain)} target="_blank" rel="noreferrer" className="block truncate hover:underline" title={row.original.domain} onClick={(e) => e.stopPropagation()}>
        {row.original.domain}
      </a>
    ),
    meta: meta({ label: "Linking site" }),
  },
  {
    id: "dr",
    header: "Domain rating",
    accessorFn: (d) => drOf(d, facts) ?? -1,
    size: COL_W.number,
    cell: ({ row }) => {
      const f = facts.get(row.original.domain);
      return (
        <span className="flex w-full items-center justify-end gap-1" title={liveMetricTitle(f?.drLive)}>
          <DomainRatingCell value={drOf(row.original, facts) ?? undefined} />
          <LiveMark live={f?.drLive != null} />
        </span>
      );
    },
    meta: meta({ label: "Best domain rating", align: "right" }),
  },
  { id: "traffic", header: "Traffic", accessorFn: (d) => facts.get(d.domain)?.domainTraffic ?? -1, size: COL_W.number, sortDescFirst: true, cell: ({ row }) => <TrafficCell f={facts.get(row.original.domain)} />, meta: meta({ label: "Site traffic", align: "right", exportValue: (d: PageDomain) => facts.get(d.domain)?.domainTraffic ?? "" }) },
  {
    id: "as",
    header: "AS",
    accessorFn: (d) => facts.get(d.domain)?.bestAscore ?? -1,
    size: COL_W.narrow,
    sortDescFirst: true,
    cell: ({ row }) => {
      const v = facts.get(row.original.domain)?.bestAscore;
      return v == null ? <span className="text-muted-foreground">—</span> : <span className="tabular-nums">{v}</span>;
    },
    meta: meta({ label: "AS (Semrush)", align: "right", exportValue: (d: PageDomain) => facts.get(d.domain)?.bestAscore ?? "" }),
  },
  { id: "links", header: "Links", accessorFn: (d) => d.links, size: COL_W.narrow, cell: ({ getValue }) => fmtInt(getValue() as number), meta: meta({ label: "Links", align: "right" }) },
  { id: "dofollow", header: "Followed", accessorFn: (d) => d.dofollow, size: COL_W.narrow, cell: ({ getValue }) => fmtInt(getValue() as number), meta: meta({ label: "Followed links", align: "right", defaultHidden: true }) },
  {
    id: "anchors",
    header: "Anchors",
    accessorFn: (d) => d.anchors.join(" · "),
    size: COL_W.status,
    cell: ({ row }) => (
      <span className="block truncate" title={row.original.anchors.join(" · ")}>
        {row.original.anchors.join(" · ") || "—"}
      </span>
    ),
    meta: meta({ label: "Anchors" }),
  },
  { id: "firstSeen", header: "First seen", accessorFn: (d) => d.firstSeen ?? "", size: COL_W.number, cell: ({ row }) => fmtDate(row.original.firstSeen), meta: meta({ label: "First seen", align: "right", defaultHidden: true, exportValue: (d: PageDomain) => d.firstSeen ?? "" }) },
  {
    id: "state",
    header: "Status",
    accessorFn: (d) => (d.allLost ? "lost" : d.matches.map((m) => MATCH_LABEL[m]).join(", ")),
    size: COL_W.status,
    cell: ({ row }) => <DomainStatus d={row.original} />,
    meta: meta({ label: "Status" }),
  },
  {
    id: "classification",
    header: "Classification",
    accessorFn: (d) => {
      const f = facts.get(d.domain);
      return f ? BUCKET_LABEL[f.bucket] : "";
    },
    size: COL_W.status,
    cell: ({ row }) => {
      const f = facts.get(row.original.domain);
      return f ? <ClassificationBadge bucket={f.bucket} gsc={f.inGsc ? "domain" : "none"} /> : <span className="text-muted-foreground">—</span>;
    },
    meta: meta({ label: "Classification" }),
  },
  {
    id: "verdict",
    header: "Review",
    accessorFn: (d) => facts.get(d.domain)?.verdict ?? "",
    size: COL_W.status,
    enableSorting: false,
    cell: ({ row }) => <VerdictButton subjectKind="domain" subjectKey={row.original.domain} compact />,
    meta: meta({ label: "Your verdict", align: "right" }),
  },
];

const buildLinkColumns = (facts: Facts): ColumnDef<Row, unknown>[] => [
  {
    id: "source",
    header: "Linking page",
    accessorFn: (l) => l.displayUrl,
    size: COL_W.text,
    cell: ({ row }) => (
      <a href={hrefOf(row.original.displayUrl)} target="_blank" rel="noreferrer" className="block truncate hover:underline" title={row.original.referringTitle ?? row.original.displayUrl}>
        {row.original.displayUrl}
      </a>
    ),
    meta: meta({ label: "Linking page" }),
  },
  { id: "dr", header: "Rating", accessorFn: (l) => l.domainRating ?? -1, size: COL_W.narrow, cell: ({ row }) => <DomainRatingCell value={row.original.domainRating} />, meta: meta({ label: "Domain rating", align: "right" }) },
  { id: "traffic", header: "Site traffic", accessorFn: (l) => facts.get(l.sourceDomainKey)?.domainTraffic ?? -1, size: COL_W.number, sortDescFirst: true, cell: ({ row }) => <TrafficCell f={facts.get(row.original.sourceDomainKey)} />, meta: meta({ label: "Site traffic", align: "right", exportValue: (l: Row) => facts.get(l.sourceDomainKey)?.domainTraffic ?? "" }) },
  {
    id: "anchor",
    header: "Anchor",
    accessorFn: (l) => l.anchor ?? "",
    size: COL_W.status,
    cell: ({ row }) => (row.original.anchor ? <span className="block truncate" title={row.original.anchor}>{row.original.anchor}</span> : <span className="italic text-muted-foreground">(no text)</span>),
    meta: meta({ label: "Anchor" }),
  },
  { id: "rel", header: "Link type", accessorFn: (l) => (l.nofollow ? "nofollow" : "dofollow"), size: COL_W.status, cell: ({ row }) => <RelBadge nofollow={row.original.nofollow} ugc={row.original.ugc} sponsored={row.original.sponsored} mixed={row.original.relDisagreement} />, meta: meta({ label: "Link type" }) },
  { id: "tools", header: "Found by", accessorFn: (l) => [l.gsc !== "none" && "gsc", l.inAhrefs && "ahrefs", l.inSemrush && "semrush", l.inMangools && "mangools", l.inDataforseo && "dataforseo"].filter(Boolean).join(" "), size: COL_W.status, cell: ({ row }) => <ToolChips gsc={row.original.gsc} inAhrefs={row.original.inAhrefs} inSemrush={row.original.inSemrush} inMangools={row.original.inMangools} inDataforseo={row.original.inDataforseo} />, meta: meta({ label: "Found by" }) },
  { id: "firstSeen", header: "First seen", accessorFn: (l) => l.firstSeen ?? "", size: COL_W.number, cell: ({ row }) => fmtDate(row.original.firstSeen), meta: meta({ label: "First seen", align: "right", defaultHidden: true, exportValue: (l: Row) => l.firstSeen ?? "" }) },
  {
    id: "match",
    header: "Reaches it",
    accessorFn: (l) => MATCH_LABEL[l.match],
    size: COL_W.status,
    cell: ({ row }) => (
      <span className="block min-w-0 text-xs" title={row.original.via}>
        {MATCH_LABEL[row.original.match]}
        {row.original.via ? <span className="block truncate text-muted-foreground">{pathOf(row.original.via)}</span> : null}
      </span>
    ),
    meta: meta({ label: "Reaches it" }),
  },
  {
    id: "live",
    header: "Status",
    accessorFn: (l) => (l.linkLive === "lost" ? "lost" : l.reportedLost ? "reported lost" : l.linkLive),
    size: COL_W.status,
    cell: ({ row }) => <LinkStatus l={row.original} />,
    meta: meta({ label: "Status" }),
  },
];
