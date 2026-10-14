// ---------------------------------------------------------------------------
// Backlinks → Links to a page: paste one of the client's URLs (or pick one of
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
import { projectDomain } from "@/lib/projectDomain";
import { ANCHOR_LABEL, ANCHOR_TYPES } from "@/lib/backlinks/anchors";
import { linkedPages, linksToPage, pageKeyFor, type PageDomain, type PageLink } from "@/lib/backlinks/linksToPage";
import { useAppState } from "@/store/appState";
import { LINKS_TO_PAGE_FILTER } from "./openLinksToPage";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { cn, fmtInt } from "@/lib/utils";
import { DomainRatingCell, RelBadge, ToolChips } from "./badges";
import { TYPE_COLOR, useClassifier, useReportLinks, type ReportLink } from "./Anchors";
import { StackedBar } from "@/components/charts/BarTip";

type Row = PageLink<ReportLink>;
const FILTER_KEY = LINKS_TO_PAGE_FILTER;

const pathOf = (url: string) => url.replace(/^(https?:\/\/)?[^/]+/i, "") || "/";
const hrefOf = (keyOrUrl: string) => (/^https?:\/\//i.test(keyOrUrl) ? keyOrUrl : `https://${keyOrUrl}`);

export function PageLinks({ projectId }: { projectId: string }) {
  const { filters, setFilter } = useAppState();
  const saved = (filters[FILTER_KEY] as { page?: string; view?: "domains" | "links"; includeSpam?: boolean } | undefined) ?? {};
  const [text, setText] = React.useState(saved.page ?? "");
  const [page, setPage] = React.useState(saved.page ?? "");
  const view = saved.view ?? "domains";
  const includeSpam = !!saved.includeSpam;
  const save = (patch: Partial<typeof saved>) => setFilter(FILTER_KEY, { ...saved, ...patch });

  // Another screen may point this tab at a page while it is open.
  React.useEffect(() => {
    if (saved.page !== undefined && saved.page !== page) {
      setPage(saved.page);
      setText(saved.page);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved.page]);

  const all = useReportLinks(projectId);
  const { classify, ready } = useClassifier(projectId);
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const redirects = useLiveQuery(() => db.redirectResult.toArray(), []);
  const planItems = useLiveQuery(() => db.linkPlanItem.where("projectId").equals(projectId).toArray(), [projectId]);
  // Google's own count per page: the newest "Top target pages" export.
  const gscTargets = useLiveQuery(async () => {
    const imports = (await db.backlinkImport.where("projectId").equals(projectId).toArray()).filter((i) => i.reportType === "gsc_top_target_pages");
    const newest = imports.sort((a, b) => b.asOf.localeCompare(a.asOf) || b.importedAt - a.importedAt)[0];
    return newest ? { asOf: newest.asOf, rows: await db.backlinkRow.where("importId").equals(newest.id).toArray() } : null;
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

  if (!all || !ready) return <div className="p-6 text-sm text-muted-foreground">Reading links…</div>;
  if (all.length === 0) {
    return <EmptyState icon={Info} title="No backlinks yet" description="Import an Ahrefs, Semrush, Mangools or Search Console links export (or pull DataForSEO) to see the links to each page." />;
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto scrollbar-thin">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          go(text);
        }}
      >
        <div className="relative min-w-[16rem] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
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
                {`${s.domains} domains · ${s.links} links`}
              </option>
            ))}
          </datalist>
        </div>
        <Button type="submit" disabled={!text.trim()}>
          Show links
        </Button>
        {page && (
          <Button type="button" variant="ghost" onClick={() => go("")} aria-label="Clear the page">
            <X className="h-4 w-4" />
          </Button>
        )}
        <label className="flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap text-sm text-muted-foreground">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={includeSpam} onChange={(e) => save({ includeSpam: e.target.checked })} />
          Include spam
        </label>
      </form>

      {!page ? (
        <TopPages pages={suggestions} onPick={go} />
      ) : !pageKey ? (
        <p className="rounded-lg border bg-card p-4 text-sm text-amber-700">
          {page.startsWith("/") && !site ? "A path needs the client's domain, and this client has none set. Paste the full URL instead." : `"${page}" is not a web address RankLens can read.`}
        </p>
      ) : result ? (
        <PageResult result={result} view={view} onView={(v) => save({ view: v })} gscAsOf={gscTargets?.asOf} onOpen={go} />
      ) : (
        <p className="text-sm text-muted-foreground">Reading links…</p>
      )}
    </div>
  );
}

function TopPages({ pages, onPick }: { pages: ReturnType<typeof linkedPages>; onPick: (url: string) => void }) {
  if (!pages.length) return <p className="text-sm text-muted-foreground">No links name a target page yet (domain-level exports do not).</p>;
  return (
    <div className="rounded-xl border bg-card p-4 shadow-soft">
      <h3 className="text-sm font-semibold">Most-linked pages</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">Pick one, or paste any URL above: a page with no links says so.</p>
      <ul className="mt-2 divide-y">
        {pages.slice(0, 12).map((p) => (
          <li key={p.pageKey}>
            <button type="button" onClick={() => onPick(p.url)} className="flex w-full items-center justify-between gap-3 py-1.5 text-left text-sm hover:text-primary">
              <span className="min-w-0 truncate" title={p.url}>
                {pathOf(p.url)}
              </span>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {fmtInt(p.domains)} domains · {fmtInt(p.links)} links
                {p.viaRedirect ? ` · ${fmtInt(p.viaRedirect)} via redirect` : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Stat({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: string; tone?: "warn" }) {
  return (
    <div className="rounded-lg border bg-card p-3" title={hint}>
      <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className={cn("mt-0.5 text-xl font-semibold tabular-nums", tone === "warn" && "text-amber-700 dark:text-amber-400")}>{value}</div>
    </div>
  );
}

function PageResult({
  result,
  view,
  onView,
  gscAsOf,
  onOpen,
}: {
  result: ReturnType<typeof linksToPage<ReportLink>>;
  view: "domains" | "links";
  onView: (v: "domains" | "links") => void;
  gscAsOf?: string;
  onOpen: (page: string) => void;
}) {
  const s = result.summary;
  const url = hrefOf(result.pageKey);
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <a href={url} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1.5 text-base font-semibold [overflow-wrap:anywhere] hover:underline">
          {result.pageKey} <ExternalLink className="h-3.5 w-3.5 shrink-0" />
        </a>
        {s.quarantinedHidden > 0 && <span className="text-xs text-muted-foreground">{fmtInt(s.quarantinedHidden)} spam links hidden</span>}
      </div>

      {result.redirectsTo && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <span className="min-w-0">
            This URL redirects to <span className="break-all font-medium">{result.redirectsTo.key}</span>
            {result.redirectsTo.status ? ` (ends ${result.redirectsTo.status})` : ""}, so the links below now count for that page.
          </span>
          <Button size="sm" variant="outline" onClick={() => onOpen(result.redirectsTo!.url)}>
            Open that page
          </Button>
        </div>
      )}

      {s.links === 0 ? (
        <EmptyState
          icon={Info}
          title="No known links to this page"
          description={`None of the imported exports has a link to this URL, another spelling of it, or a URL that redirects to it.${s.gscIncomingLinks ? ` Search Console counts ${fmtInt(s.gscIncomingLinks)} incoming links, though: import a links export that names target pages (Ahrefs, Semrush) to see them.` : ""}`}
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="Referring domains" value={fmtInt(s.referringDomains)} />
            <Stat label="Links" value={fmtInt(s.links)} />
            <Stat label="Dofollow domains" value={fmtInt(s.dofollowDomains)} hint={`${fmtInt(s.dofollowLinks)} dofollow links`} />
            <Stat label="New, 90 days" value={fmtInt(s.newLast90Days)} hint="First seen in the last 90 days" />
            <Stat label="Lost" value={fmtInt(s.lost)} tone={s.lost ? "warn" : undefined} hint={`Checked and gone. ${fmtInt(s.reportedLost)} more reported lost by a crawler.`} />
            <Stat
              label="Google counts"
              value={s.gscIncomingLinks == null ? "—" : fmtInt(s.gscIncomingLinks)}
              hint={s.gscIncomingLinks == null ? "Import Search Console's Top target pages export to see Google's own count." : `Incoming links in Search Console's Top target pages${gscAsOf ? `, as of ${gscAsOf}` : ""}`}
            />
          </div>

          {result.otherForms.length > 0 && (
            <div className="rounded-lg border bg-card p-3 text-xs">
              <p className="font-medium">Also counted as this page</p>
              <ul className="mt-1 space-y-0.5 text-muted-foreground">
                {result.otherForms.slice(0, 8).map((f) => (
                  <li key={f.url} className="flex flex-wrap items-center gap-1.5">
                    <span className="break-all">{f.url}</span>
                    <ArrowRight className="h-3 w-3 shrink-0" />
                    <span>
                      {f.match === "redirect" ? `redirects here${f.redirectStatus ? ` (ends ${f.redirectStatus})` : ""}` : "same page, written differently"} · {fmtInt(f.links)} link{f.links === 1 ? "" : "s"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {result.anchors && <AnchorBar profile={result.anchors} />}
        </>
      )}

      {result.planned.length > 0 && <Planned items={result.planned} />}

      {s.links > 0 && (
        <div className="min-h-[20rem] flex-1">
          {view === "domains" ? (
            <DataTable<PageDomain>
              data={result.domains}
              columns={DOMAIN_COLUMNS}
              getRowId={(d) => d.domain}
              searchText={(d) => `${d.domain} ${d.anchors.join(" ")}`}
              searchPlaceholder="Search domains or anchors…"
              exportName="ranklens-links-to-page-domains"
              toolbarLeft={<ViewSwitch view={view} onView={onView} />}
            />
          ) : (
            <DataTable<Row>
              data={result.links}
              columns={LINK_COLUMNS}
              getRowId={(l) => `${l.sourceUrlKey} ${l.targetUrlKey}`}
              searchText={(l) => `${l.displayUrl} ${l.anchor ?? ""}`}
              searchPlaceholder="Search linking pages or anchors…"
              exportName="ranklens-links-to-page"
              toolbarLeft={<ViewSwitch view={view} onView={onView} />}
            />
          )}
        </div>
      )}
    </>
  );
}

function ViewSwitch({ view, onView }: { view: "domains" | "links"; onView: (v: "domains" | "links") => void }) {
  return (
    <Segmented
      options={[
        { value: "domains", label: "By domain" },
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
  const pct = (n: number) => (profile.links ? (n / profile.links) * 100 : 0);
  const shown = ANCHOR_TYPES.filter(({ type }) => profile.byType[type].links > 0);
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-xs font-medium">Anchors to this page</p>
      <StackedBar
        className="mt-2 flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
        title="Anchors to this page"
        unit="link"
        total={profile.links}
        segments={shown.map(({ type }) => ({ key: type, label: ANCHOR_LABEL[type], value: profile.byType[type].links, className: TYPE_COLOR[type], note: `${profile.byType[type].domains} domain${profile.byType[type].domains === 1 ? "" : "s"}` }))}
      />
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {shown.map(({ type, label }) => (
          <span key={type} className="inline-flex items-center gap-1.5">
            <span className={cn("h-2 w-2 rounded-full", TYPE_COLOR[type])} />
            {label} {pct(profile.byType[type].links).toFixed(0)}%
          </span>
        ))}
      </div>
    </div>
  );
}

const PLAN_TONE: Record<string, string> = {
  verified: "text-emerald-700 dark:text-emerald-400",
  "wrong-target": "text-amber-700 dark:text-amber-400",
  lost: "text-rose-700 dark:text-rose-400",
  cancelled: "text-muted-foreground line-through",
};

function Planned({ items }: { items: ReturnType<typeof linksToPage>["planned"] }) {
  const { setView } = useAppState();
  return (
    <div className="rounded-lg border bg-card p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs font-medium">Planned and bought links for this page ({items.length})</p>
        <button type="button" onClick={() => setView("linkplan")} className="text-xs text-primary hover:underline">
          Open the Link Plan
        </button>
      </div>
      <ul className="mt-1 divide-y text-xs">
        {items.slice(0, 12).map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
            <span className="min-w-0">
              <span className="tabular-nums text-muted-foreground">{p.month}</span> · {p.vendorDomain ?? "no vendor yet"}
              {p.anchorText ? ` · "${p.anchorText}"` : p.anchorType ? ` · ${p.anchorType}` : ""}
            </span>
            <span className={cn("shrink-0 font-medium", PLAN_TONE[p.status])}>{p.status}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const meta = (m: ColumnMetaRL) => m;
const MATCH_LABEL = { exact: "This URL", variant: "Another spelling", redirect: "Via redirect" } as const;

const DOMAIN_COLUMNS: ColumnDef<PageDomain, unknown>[] = [
  {
    id: "domain",
    header: "Referring domain",
    accessorFn: (d) => d.domain,
    size: 240,
    cell: ({ row }) => (
      <a href={hrefOf(row.original.domain)} target="_blank" rel="noreferrer" className="break-all hover:underline" onClick={(e) => e.stopPropagation()}>
        {row.original.domain}
      </a>
    ),
    meta: meta({ label: "Referring domain" }),
  },
  { id: "dr", header: "DR", accessorFn: (d) => d.bestDr ?? -1, size: 90, cell: ({ row }) => <DomainRatingCell value={row.original.bestDr ?? undefined} />, meta: meta({ label: "Best DR", align: "right" }) },
  { id: "links", header: "Links", accessorFn: (d) => d.links, size: 70, cell: ({ getValue }) => fmtInt(getValue() as number), meta: meta({ label: "Links", align: "right" }) },
  { id: "dofollow", header: "Dofollow", accessorFn: (d) => d.dofollow, size: 80, cell: ({ getValue }) => fmtInt(getValue() as number), meta: meta({ label: "Dofollow", align: "right" }) },
  { id: "anchors", header: "Anchors", accessorFn: (d) => d.anchors.join(" · "), size: 260, cell: ({ row }) => <span className="line-clamp-2 break-words">{row.original.anchors.join(" · ") || "—"}</span>, meta: meta({ label: "Anchors" }) },
  { id: "firstSeen", header: "First seen", accessorFn: (d) => d.firstSeen ?? "", size: 100, meta: meta({ label: "First seen" }) },
  {
    id: "state",
    header: "State",
    accessorFn: (d) => (d.allLost ? "lost" : d.matches.map((m) => MATCH_LABEL[m]).join(", ")),
    size: 150,
    cell: ({ row }) =>
      row.original.allLost ? <span className="text-rose-700 dark:text-rose-400">Lost</span> : <span className="text-xs text-muted-foreground">{row.original.matches.map((m) => MATCH_LABEL[m]).join(", ")}</span>,
    meta: meta({ label: "State" }),
  },
];

const LINK_COLUMNS: ColumnDef<Row, unknown>[] = [
  {
    id: "source",
    header: "Linking page",
    accessorFn: (l) => l.displayUrl,
    size: 320,
    cell: ({ row }) => (
      <a href={hrefOf(row.original.displayUrl)} target="_blank" rel="noreferrer" className="line-clamp-2 break-all hover:underline" title={row.original.referringTitle ?? row.original.displayUrl}>
        {row.original.displayUrl}
      </a>
    ),
    meta: meta({ label: "Linking page" }),
  },
  { id: "dr", header: "DR", accessorFn: (l) => l.domainRating ?? -1, size: 80, cell: ({ row }) => <DomainRatingCell value={row.original.domainRating} />, meta: meta({ label: "DR", align: "right" }) },
  { id: "anchor", header: "Anchor", accessorFn: (l) => l.anchor ?? "", size: 200, cell: ({ row }) => (row.original.anchor ? <span className="line-clamp-2 break-words">{row.original.anchor}</span> : <span className="italic text-muted-foreground">(no text)</span>), meta: meta({ label: "Anchor" }) },
  { id: "rel", header: "Rel", accessorFn: (l) => (l.nofollow ? "nofollow" : "dofollow"), size: 100, cell: ({ row }) => <RelBadge nofollow={row.original.nofollow} ugc={row.original.ugc} sponsored={row.original.sponsored} mixed={row.original.relDisagreement} />, meta: meta({ label: "Rel" }) },
  { id: "tools", header: "Found by", accessorFn: (l) => [l.gsc !== "none" && "gsc", l.inAhrefs && "ahrefs", l.inSemrush && "semrush", l.inMangools && "mangools", l.inDataforseo && "dataforseo"].filter(Boolean).join(" "), size: 120, cell: ({ row }) => <ToolChips gsc={row.original.gsc} inAhrefs={row.original.inAhrefs} inSemrush={row.original.inSemrush} inMangools={row.original.inMangools} inDataforseo={row.original.inDataforseo} />, meta: meta({ label: "Found by" }) },
  { id: "firstSeen", header: "First seen", accessorFn: (l) => l.firstSeen ?? "", size: 100, meta: meta({ label: "First seen" }) },
  {
    id: "match",
    header: "Reaches it",
    accessorFn: (l) => MATCH_LABEL[l.match],
    size: 170,
    cell: ({ row }) => (
      <span className="text-xs" title={row.original.via}>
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
    size: 110,
    cell: ({ row }) =>
      row.original.linkLive === "lost" ? (
        <span className="text-rose-700 dark:text-rose-400">Lost</span>
      ) : row.original.reportedLost ? (
        <span className="text-amber-700 dark:text-amber-400">Reported lost</span>
      ) : row.original.linkLive === "live" ? (
        <span className="text-emerald-700 dark:text-emerald-400">Live</span>
      ) : (
        <span className="text-muted-foreground">Not checked</span>
      ),
    meta: meta({ label: "Status" }),
  },
];
