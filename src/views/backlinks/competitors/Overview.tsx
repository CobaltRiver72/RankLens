// ---------------------------------------------------------------------------
// Backlinks → Competitors → Overview (docs/BACKLINKS-PLAN.md §2.B): you against each competitor, every link counted ONCE across tools.
//
// One row per competitor: linking sites, links, followed share, pages with links, link strength, anchor mix, which tools hold its links and
// as of when (the G·A·S·M·D chips), and the spam left out of the counts. A row opens that competitor's Links. Get links (pull, price first) and
// Keep fresh (the monthly re-pull) are dialogs from the buttons above.
//
// The counts are the server's merged ones (summary + spam counts). Pages with links, strength and the anchor mix are worked out from the
// strongest links read for each competitor (up to SAMPLE_PAGES × 1,000, spam left out); a row says when that is fewer than all of them.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { Link2, Plus, RefreshCw, CalendarClock } from "lucide-react";
import { ANCHOR_TYPES, type AnchorType } from "@/lib/backlinks/anchors";
import { competitorClassifier } from "@/lib/market/competitorAnchors";
import { measureBacklinkSite, type BgSite } from "@/lib/market/backlinkGap";
import { competitorLinkPage, competitorSummaries, type CompetitorSummary, type MergedCompetitorLink } from "@/lib/market/backlinks";
import { projectDomain } from "@/lib/projectDomain";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { useDomainEntities } from "@/lib/useBacklinks";
import { StackedBar } from "@/components/charts/BarTip";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { Button } from "@/components/ui/button";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { fmtInt, fmtPct } from "@/lib/utils";
import { TYPE_COLOR, useClassifier, useReportLinks } from "../Anchors";
import { CompetitorToolChips, said, type Said, type Scope } from "./shared";

type Mix = Record<AnchorType, number>;
const emptyMix = (): Mix => ({ branded: 0, naked: 0, exact: 0, partial: 0, generic: 0, empty: 0, other: 0 });

/** Pages of 1,000 links read per competitor for the spread, strength and anchor mix (strongest first). */
const SAMPLE_PAGES = 4;

const STRENGTH_HINT = "A rough score of how strong each site's links are: stronger links count more, followed links count in full, nofollow links a little, spam and lost links not at all.";
const spreadText = (m: BgSite | null) => (m?.pagesWithBacklinks ? `Home ${m.pagesWithBacklinks.home} · service ${m.pagesWithBacklinks.service} · city ${m.pagesWithBacklinks.city} · blog ${m.pagesWithBacklinks.blog} · other ${m.pagesWithBacklinks.other}` : undefined);

function MixBar({ mix }: { mix: Mix | null }) {
  if (!mix) return <span className="text-muted-foreground">—</span>;
  const total = Object.values(mix).reduce((a, b) => a + b, 0);
  if (!total) return <span className="text-[11px] text-muted-foreground">no anchors</span>;
  const legend = ANCHOR_TYPES.filter((t) => mix[t.type] / total >= 0.05).map((t) => `${t.label} ${fmtPct(mix[t.type] / total, 0)}`).join(" · ");
  return (
    <div className="min-w-0 space-y-1">
      <StackedBar
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
        title="Anchor mix"
        unit="link"
        total={total}
        segments={ANCHOR_TYPES.map((t) => ({ key: t.type, label: t.label, value: mix[t.type], className: TYPE_COLOR[t.type] }))}
      />
      <div className="truncate text-[11px] text-muted-foreground" title={legend}>
        {legend}
      </div>
    </div>
  );
}

interface Sample {
  links: MergedCompetitorLink[];
  /** Links the competitor has (spam left out). */
  total: number;
}

/** The strongest links of each competitor with data, read one competitor after the other so the page is never swamped. */
function useSamples(projectId: string, competitors: string[], reload: number): Map<string, Sample> {
  const [out, setOut] = React.useState<Map<string, Sample>>(new Map());
  const key = competitors.join("|");
  React.useEffect(() => {
    let live = true;
    setOut(new Map());
    void (async () => {
      for (const c of competitors) {
        const links: MergedCompetitorLink[] = [];
        let total = 0;
        let at: string | undefined;
        try {
          for (let i = 0; i < SAMPLE_PAGES; i++) {
            const p = await competitorLinkPage(projectId, { competitor: c, sort: "dr", dir: "desc", limit: 1000, ...(at ? { cursor: at } : {}) });
            links.push(...p.items);
            total = p.total;
            if (!p.nextCursor) break;
            at = p.nextCursor;
          }
        } catch {
          /* a competitor that could not be read has no spread; the row says so */
        }
        if (!live) return;
        setOut((m) => new Map(m).set(c, { links, total }));
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, key, reload]);
  return out;
}

interface Row {
  site: string;
  you: boolean;
  hasData: boolean;
  referringDomains: number;
  links: number;
  dofollowShare: number | null;
  tools: CompetitorSummary["tools"];
  spamSites: number;
  mix: Mix | null;
  measure: BgSite | null;
  /** The spread, strength and mix come from fewer links than the competitor has. */
  partial: string | null;
  source: string;
}

export function OverviewTab({
  projectId,
  competitors,
  scope,
  reload,
  onOpen,
  onGetLinks,
  onKeepFresh,
  onRefresh,
}: {
  projectId: string;
  competitors: string[];
  scope: Scope | null;
  reload: number;
  onOpen: (competitor: string) => void;
  onGetLinks: (competitor?: string) => void;
  onKeepFresh: () => void;
  onRefresh: () => void;
}) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const ourLinks = useReportLinks(projectId);
  const ourDomains = useDomainEntities(projectId);
  const { classify: ourClassify, ready } = useClassifier(projectId);
  const [summaries, setSummaries] = React.useState<CompetitorSummary[] | null>(null);
  const [error, setError] = React.useState<Said | null>(null);
  React.useEffect(() => {
    let live = true;
    competitorSummaries(projectId).then(
      (s) => live && (setError(null), setSummaries(s)),
      (e) => live && (setError(said("Competitors' links couldn't be read. Reload to try again.", e)), setSummaries([])),
    );
    return () => {
      live = false;
    };
  }, [projectId, reload]);

  const withData = React.useMemo(() => (summaries ?? []).filter((s) => s.links > 0 || s.referringDomains > 0).map((s) => s.competitor), [summaries]);
  const samples = useSamples(projectId, withData, reload);
  const own = project ? projectDomain(project) : undefined;

  const rows = React.useMemo<Row[]>(() => {
    if (summaries === null) return [];
    const out: Row[] = [];
    if (ourLinks) {
      const clean = ourLinks.filter((l) => !l.quarantined);
      const spamDomains = new Set(ourLinks.filter((l) => l.quarantined).map((l) => l.sourceDomainKey));
      const withRel = clean.filter((l) => l.nofollow !== undefined);
      const mix = emptyMix();
      for (const l of clean) mix[ourClassify(l.anchor)]++;
      out.push({
        site: own ?? "this client",
        you: true,
        hasData: true,
        referringDomains: ourDomains.filter((d) => !spamDomains.has(d.domainKey)).length,
        links: clean.length,
        dofollowShare: withRel.length ? withRel.filter((l) => !l.nofollow).length / withRel.length : null,
        tools: undefined,
        spamSites: spamDomains.size,
        mix: clean.length ? mix : null,
        measure: ready ? measureBacklinkSite({ domain: own ?? "this client", hasLinkData: true, classify: ourClassify, links: clean.map((l) => ({ sourceDomain: l.sourceDomainKey, targetUrl: l.targetDisplayUrl ?? (l.targetUrlKey ? `https://${l.targetUrlKey}` : null), anchor: l.anchor, nofollow: l.nofollow ?? null, firstSeen: l.firstSeen ?? null, dr: l.domainRating ?? null, lost: l.linkLive === "lost", spam: false })) }) : null,
        partial: null,
        source: "your own imports",
      });
    }
    const byName = new Map(summaries.map((s) => [s.competitor, s]));
    const names = [...new Set([...competitors, ...summaries.map((s) => s.competitor)])].sort();
    for (const c of names) {
      const s = byName.get(c);
      const spamSites = scope?.spamSitesByCompetitor[c] ?? 0;
      const spamLinks = scope?.spamLinksByCompetitor[c] ?? 0;
      const sample = samples.get(c);
      let mix: Mix | null = null;
      let measure: BgSite | null = null;
      let partial: string | null = null;
      if (sample && ready && sample.links.length) {
        const classify = competitorClassifier(c, ourClassify);
        mix = emptyMix();
        for (const l of sample.links) if (!l.siteOnly) mix[classify(l.anchor)]++;
        measure = measureBacklinkSite({
          domain: c,
          hasLinkData: true,
          classify,
          links: sample.links.map((l) => ({ sourceDomain: l.sourceDomain, targetUrl: l.targetUrl, anchor: l.anchor, nofollow: l.nofollow === undefined ? null : l.nofollow, firstSeen: l.firstSeen, dr: l.dr, rank: l.rank, pageRank: l.pageRank ?? null, placement: l.placement ?? null, lost: l.lost, spam: false, domainOnly: !!l.siteOnly })),
        });
        if (sample.links.length < sample.total) partial = `Worked out from the ${fmtInt(sample.links.length)} strongest of ${fmtInt(sample.total)} links.`;
      }
      out.push({
        site: c,
        you: false,
        hasData: !!s && (s.links > 0 || s.referringDomains > 0),
        referringDomains: Math.max(0, (s?.referringDomains ?? 0) - spamSites),
        links: Math.max(0, (s?.links ?? 0) - spamLinks),
        dofollowShare: s?.dofollowShare ?? null,
        tools: s?.tools,
        spamSites,
        mix,
        measure,
        partial,
        source: s ? s.imports.map((i) => `${i.tool} ${i.report}${i.asOf ? ` (${i.asOf})` : ""}`).join(", ") : "",
      });
    }
    return out;
  }, [summaries, competitors, scope, samples, ready, ourClassify, ourLinks, ourDomains, own]);

  const columns = React.useMemo<ColumnDef<Row, unknown>[]>(
    () => [
      {
        id: "site",
        header: "Site",
        accessorFn: (r) => r.site,
        size: COL_W.text,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className={row.original.you ? "truncate font-medium text-primary" : "truncate font-medium"} title={row.original.site}>
              {row.original.you ? `You (${row.original.site})` : row.original.site}
            </div>
            <div className="truncate text-[11px] text-muted-foreground" title={row.original.source}>
              {row.original.you || row.original.hasData ? (
                row.original.source
              ) : (
                <span className="inline-flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                  no links yet
                  <button type="button" className="text-primary hover:underline" onClick={() => onGetLinks(row.original.site)} aria-label={`Get links for ${row.original.site}`}>
                    Get links
                  </button>
                </span>
              )}
            </div>
          </div>
        ),
        meta: { label: "Site", sticky: true } satisfies ColumnMetaRL,
      },
      { id: "domains", header: "Linking sites", accessorFn: (r) => r.referringDomains, size: COL_W.number, enableSorting: false, cell: ({ row }) => (row.original.hasData ? <span className="tabular-nums">{fmtInt(row.original.referringDomains)}</span> : "—"), meta: { label: "Linking sites", align: "right" } satisfies ColumnMetaRL },
      { id: "links", header: "Links", accessorFn: (r) => r.links, size: COL_W.number, enableSorting: false, cell: ({ row }) => (row.original.links ? <span className="tabular-nums">{fmtInt(row.original.links)}</span> : "—"), meta: { label: "Links", align: "right" } satisfies ColumnMetaRL },
      { id: "followed", header: "Followed", accessorFn: (r) => r.dofollowShare ?? -1, size: COL_W.narrow, enableSorting: false, cell: ({ row }) => (row.original.dofollowShare == null ? "—" : <span className="tabular-nums">{fmtPct(row.original.dofollowShare, 0)}</span>), meta: { label: "Followed share", align: "right", defaultHidden: true, exportAlways: true, exportValue: (r: Row) => (r.dofollowShare == null ? "" : Math.round(r.dofollowShare * 100)) } satisfies ColumnMetaRL },
      {
        id: "pages",
        header: "Pages with links",
        accessorFn: (r) => r.measure?.pagesWithBacklinks?.count ?? -1,
        size: COL_W.number,
        enableSorting: false,
        cell: ({ row }) => {
          const m = row.original.measure;
          return <span className="tabular-nums" title={[spreadText(m), row.original.partial].filter(Boolean).join(" · ") || undefined}>{m?.pagesWithBacklinks ? `${fmtInt(m.pagesWithBacklinks.count)} (${m.pagesWithBacklinks.home} home)` : "—"}</span>;
        },
        meta: { label: "Pages with links", align: "right", defaultHidden: true, exportAlways: true, exportValue: (r: Row) => r.measure?.pagesWithBacklinks?.count ?? "" } satisfies ColumnMetaRL,
      },
      {
        id: "strength",
        header: "Link strength",
        accessorFn: (r) => (r.measure ? Math.round(r.measure.weight.site) : -1),
        size: COL_W.number,
        enableSorting: false,
        cell: ({ row }) => <span className="tabular-nums" title={[STRENGTH_HINT, row.original.partial].filter(Boolean).join(" ")}>{row.original.measure ? fmtInt(Math.round(row.original.measure.weight.site)) : "—"}</span>,
        meta: { label: "Link strength", align: "right", exportValue: (r: Row) => (r.measure ? Math.round(r.measure.weight.site) : "") } satisfies ColumnMetaRL,
      },
      {
        id: "mix",
        header: "Anchor mix",
        accessorFn: (r) => (r.mix ? r.mix.branded / Math.max(1, Object.values(r.mix).reduce((a, b) => a + b, 0)) : -1),
        size: COL_W.text,
        enableSorting: false,
        cell: ({ row }) => <MixBar mix={row.original.mix} />,
        meta: { label: "Anchor mix", exportValue: (r: Row) => (r.mix ? ANCHOR_TYPES.map((t) => `${t.label} ${r.mix![t.type]}`).join("; ") : "") } satisfies ColumnMetaRL,
      },
      {
        id: "tools",
        header: "Found by",
        accessorFn: (r) => (r.tools ?? []).map((t) => t.tool).join(" "),
        size: COL_W.status,
        enableSorting: false,
        cell: ({ row }) => (row.original.you ? <span className="text-muted-foreground">—</span> : <CompetitorToolChips tools={row.original.tools} />),
        meta: { label: "Found by", exportValue: (r: Row) => (r.tools ?? []).map((t) => `${t.tool}${t.asOf ? ` ${t.asOf}` : ""}`).join("; ") } satisfies ColumnMetaRL,
      },
      {
        id: "spam",
        header: "Spam left out",
        accessorFn: (r) => r.spamSites,
        size: COL_W.number,
        enableSorting: false,
        cell: ({ row }) => (row.original.spamSites ? <span className="tabular-nums" title="Linking sites left out of these numbers. See them in Spam.">{fmtInt(row.original.spamSites)}</span> : <span className="text-muted-foreground">—</span>),
        meta: { label: "Spam sites left out", align: "right", defaultHidden: true } satisfies ColumnMetaRL,
      },
    ],
    [onGetLinks],
  );

  const cardTitle = (r: Row) => (
    <>
      <div className={r.you ? "font-medium text-primary [overflow-wrap:anywhere]" : "font-medium [overflow-wrap:anywhere]"}>{r.you ? `You (${r.site})` : r.site}</div>
      <div className="text-[11px] text-muted-foreground [overflow-wrap:anywhere]">{r.hasData || r.you ? r.source : "no links yet"}</div>
    </>
  );
  const cardStats = (r: Row) => [
    { label: "Linking sites", value: <span className="tabular-nums">{r.hasData ? fmtInt(r.referringDomains) : "—"}</span> },
    { label: "Links", value: <span className="tabular-nums">{r.links ? fmtInt(r.links) : "—"}</span> },
    { label: "Followed", value: <span className="tabular-nums">{r.dofollowShare == null ? "—" : fmtPct(r.dofollowShare, 0)}</span> },
    { label: "Pages with links", value: <span className="tabular-nums">{r.measure?.pagesWithBacklinks ? `${fmtInt(r.measure.pagesWithBacklinks.count)} (${r.measure.pagesWithBacklinks.home} home)` : "—"}</span> },
    { label: "Link strength", value: <span className="tabular-nums" title={STRENGTH_HINT}>{r.measure ? fmtInt(Math.round(r.measure.weight.site)) : "—"}</span> },
    { label: "Anchor mix", value: <MixBar mix={r.mix} /> },
    ...(r.you ? [] : [{ label: "Found by", value: <CompetitorToolChips tools={r.tools} /> }]),
    ...(r.spamSites ? [{ label: "Spam left out", value: <span className="tabular-nums">{fmtInt(r.spamSites)}</span> }] : []),
  ];

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="min-w-[12rem] flex-1 text-sm text-muted-foreground">You against each competitor, every link counted once however many tools found it. Click a competitor to see its links.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={() => onGetLinks()}>
          <Plus /> Get links
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onKeepFresh}>
          <CalendarClock /> Keep fresh
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onRefresh}>
          <RefreshCw /> Refresh
        </Button>
      </div>
    </div>
  );

  if (summaries === null) {
    return (
      <div className="space-y-3">
        {header}
        <TableFrame rows={0} loading>
          {null}
        </TableFrame>
      </div>
    );
  }
  const competitorRows = rows.filter((r) => !r.you);
  const empty = { icon: Link2, title: "No competitor links yet", description: "Get links pulls a competitor's backlinks from an API (the price shows first). Or export them from Ahrefs, Semrush or Mangools and use Import backlinks." };
  const shownPartial = competitorRows.some((r) => r.partial);

  return (
    <div className="space-y-3">
      {header}
      {error && (
        <Note tone="bad">
          <span title={error.detail}>{error.text}</span>
        </Note>
      )}
      {scope?.warnings?.[0] && <Note tone="warning">{scope.warnings[0]}</Note>}
      {competitorRows.length === 0 && !error ? (
        <TableFrame rows={0} empty={{ ...empty, action: <Button type="button" onClick={() => onGetLinks()}>Get links</Button> }}>
          {null}
        </TableFrame>
      ) : wide ? (
        <TableFrame rows={rows.length} density="twoLine">
          <DataTable<Row>
            data={rows}
            columns={columns}
            getRowId={(r) => (r.you ? "\u0000you" : r.site)}
            searchText={(r) => r.site}
            searchPlaceholder="Search sites…"
            exportName="ranklens-competitor-comparison"
            density="twoLine"
            filterBar={null}
            onRowClick={(r) => (!r.you && r.hasData ? onOpen(r.site) : undefined)}
          />
        </TableFrame>
      ) : (
        <div className="space-y-2">
          <PhoneCards rows={rows.filter((r) => r.you)} getId={() => "\u0000you"} title={cardTitle} stats={cardStats} />
          <PhoneCards rows={competitorRows} getId={(r) => r.site} title={cardTitle} stats={cardStats} onOpen={(r) => (r.hasData ? onOpen(r.site) : onGetLinks(r.site))} openLabel="See links" />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        Link strength is a rough score of how strong each site's links are. Pages with links counts the pages that get at least one link. Anchors are sorted by the Anchors tab's rules with your keywords; “branded” is each site's own name, and a linking-sites report has no anchors.
        {shownPartial ? " For a competitor with thousands of links, the last three columns use its strongest 4,000 (hover a number)." : ""}
      </p>
    </div>
  );
}
