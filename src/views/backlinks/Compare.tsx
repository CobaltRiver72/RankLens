// ---------------------------------------------------------------------------
// Backlinks → Compare: this client's links against its competitors'
// (docs/COMPETITOR-PLAN.md, Phase 2).
//
// One row per site: referring domains, links, dofollow share and the anchor
// mix, every site's anchors classified by the SAME rules as the Anchors tab
// (this client's keywords; "branded" is each site's own name), and the spam
// pointed at made-up pages.
//
// 2026-10-22 (docs/BACKLINKS-PLAN.md step 3): the pull form (Get links, Keep
// fresh) and the link gap moved to Backlinks → Competitors
// (src/views/backlinks/competitors/), which also counts every link once across
// tools. This tab goes when the regroup (step 4) lands.
// ---------------------------------------------------------------------------

import * as React from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useLiveQuery } from "dexie-react-hooks";
import { Link2 } from "lucide-react";
import { db } from "@/lib/db";
import { ANCHOR_TYPES, type AnchorType } from "@/lib/backlinks/anchors";
import { competitorClassifier } from "@/lib/market/competitorAnchors";
import { useCompetitorSpam } from "@/lib/market/useCompetitorSpam";
import { measureBacklinkSite, type BgSite } from "@/lib/market/backlinkGap";
import { lenientUrlKey } from "@/lib/backlinks/urlKey";
import type { PageKind } from "@/lib/schema/pageKinds";
import { competitorDomains, competitorLinks, competitorSummaries, type CompetitorDomain, type CompetitorSummary } from "@/lib/market/backlinks";
import { setDomainFlag } from "@/lib/backlinks/quarantine";
import type { CompetitorLink } from "@/lib/market/backlinks";
import { injectedDomains, type InjectedDomain } from "@/lib/backlinks/injected";
import { liveStatus } from "@/lib/gsc/live";
import { projectDomain } from "@/lib/projectDomain";
import { useDomainEntities } from "@/lib/useBacklinks";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { CheckRow } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Section } from "@/components/ui/section";
import { TableFrame } from "@/components/ui/table-frame";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { fmtInt, fmtPct } from "@/lib/utils";
import { TYPE_COLOR, useClassifier, useReportLinks } from "./Anchors";
import { StackedBar } from "@/components/charts/BarTip";

type Mix = Record<AnchorType, number>;
interface SiteRow {
  site: string;
  you: boolean;
  referringDomains: number;
  links: number;
  dofollowShare: number | null;
  mix: Mix | null;
  source: string;
}


const spreadText = (m: BgSite | null) => (m?.pagesWithBacklinks ? `Home ${m.pagesWithBacklinks.home} · service ${m.pagesWithBacklinks.service} · city ${m.pagesWithBacklinks.city} · blog ${m.pagesWithBacklinks.blog} · other ${m.pagesWithBacklinks.other}` : undefined);

const emptyMix = (): Mix => ({ branded: 0, naked: 0, exact: 0, partial: 0, generic: 0, empty: 0, other: 0 });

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

/** What "link strength" means, in the words a shop owner uses (the estimate itself is lib/market/backlinkGap.ts). */
const STRENGTH_HINT = "A rough score of how strong each site's links are: stronger links count more, followed links count in full, nofollow links a little, spam and lost links not at all.";

/** A failure in a sentence a shop owner reads; the reason the call gave stays in the hover text. */
interface Said {
  text: string;
  detail: string;
}
const said = (text: string, e: unknown): Said => ({ text, detail: e instanceof Error ? e.message : String(e) });

export function Compare({ projectId }: { projectId: string }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const ourLinks = useReportLinks(projectId);
  const ourDomains = useDomainEntities(projectId);
  const { classify: ourClassify, ready } = useClassifier(projectId);
  const [summaries, setSummaries] = React.useState<CompetitorSummary[] | null>(null);
  const [domains, setDomains] = React.useState<CompetitorDomain[] | null>(null);
  const [error, setError] = React.useState<Said | null>(null);
  const [reload, setReload] = React.useState(0);
  const [compLinks, setCompLinks] = React.useState<Map<string, CompetitorLink[]>>(new Map());
  // Spam is hidden unless asked for: the same flags, verdicts and Ahrefs marks the client's own links use,
  // plus the competitor data's own spam signals (lib/market/spam.ts).
  const [hideSpam, setHideSpam] = React.useState(true);
  // Links to pages this client's site doesn't have (lib/backlinks/injected.ts): every page Search Console has
  // ever shown, plus its service pages and crawled site pages, is a page it has.
  const servicePages = useLiveQuery(() => db.servicePage.where("projectId").equals(projectId).toArray(), [projectId]);
  const sitePages = useLiveQuery(() => db.sitePage.where("projectId").equals(projectId).toArray(), [projectId]);
  const [gscPages, setGscPages] = React.useState<string[] | null>(null);
  const [marking, setMarking] = React.useState(false);
  const [showInjected, setShowInjected] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const wide = useMediaQuery(TABLE_MEDIA);
  const alive = React.useRef(true);
  React.useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  React.useEffect(() => {
    let live = true;
    void (async () => {
      const c = (await liveStatus(true)).byProject.get(projectId);
      if (!c?.stored?.firstDay || !c.stored.lastDay) return live && setGscPages([]);
      const res = await fetch(`/api/gsc/pages?${new URLSearchParams({ client: projectId, start: c.stored.firstDay, end: c.stored.lastDay, limit: "500000" })}`, { cache: "no-store" });
      const rows = res.ok ? (((await res.json()) as { rows?: { page: string }[] }).rows ?? []) : [];
      if (live) setGscPages(rows.map((r) => r.page));
    })().catch(() => live && setGscPages([]));
    return () => {
      live = false;
    };
  }, [projectId]);

  React.useEffect(() => {
    let live = true;
    setError(null);
    Promise.all([competitorSummaries(projectId), competitorDomains(projectId)]).then(
      ([s, d]) => live && (setSummaries(s), setDomains(d)),
      (e) => live && (setError(said("Competitors' links couldn't be read. Reload to try again.", e)), setSummaries([]), setDomains([])),
    );
    return () => {
      live = false;
    };
  }, [projectId, reload]);

  // Each competitor's links (for the anchor mix), read once per refresh.
  React.useEffect(() => {
    if (!summaries?.length) return;
    let live = true;
    void (async () => {
      const out = new Map<string, CompetitorLink[]>();
      for (const s of summaries) if (s.links) out.set(s.competitor, await competitorLinks(projectId, s.competitor).catch(() => []));
      if (live) setCompLinks(out);
    })();
    return () => {
      live = false;
    };
  }, [summaries, projectId]);

  // Why each competitor's referring domain is spam (null = not).
  const spamOf = useCompetitorSpam(projectId, domains);
  const isSpam = (domain: string) => hideSpam && spamOf.has(domain);

  // Each competitor's anchor mix, with this client's keywords and the competitor's own name as "branded".
  const mixes = React.useMemo(() => {
    const out = new Map<string, Mix>();
    if (!ready) return out;
    for (const [competitor, links] of compLinks) {
      const classify = competitorClassifier(competitor, ourClassify);
      const mix = emptyMix();
      for (const l of links) {
        if (isSpam(l.sourceDomain)) continue;
        mix[classify(l.anchor)]++; // their own name is branded; keyword types by this client's keywords (lib/market/competitorAnchors.ts)
      }
      out.set(competitor, mix);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compLinks, ready, ourClassify, spamOf, hideSpam]);

  const own = project ? projectDomain(project) : undefined;
  // Only once Search Console's pages are read: without them every page would look made-up.
  const injected: InjectedDomain[] = React.useMemo(() => {
    if (!ourLinks || gscPages === null || !servicePages || !sitePages || gscPages.length === 0) return [];
    const known = [...gscPages, ...servicePages.map((p) => p.url ?? ""), ...sitePages.map((p) => p.url), ...sitePages.map((p) => p.urlKey)];
    return injectedDomains(ourLinks.filter((l) => !l.quarantined), known, { clientDomain: own });
  }, [ourLinks, gscPages, servicePages, sitePages, own]);
  const injectedSet = React.useMemo(() => new Set(injected.map((d) => d.domain)), [injected]);
  const injectedLinks = injected.reduce((n, d) => n + d.links, 0);
  async function markInjected() {
    // The mark is global: every client and competitor that has a link from these sites sees it in the Spam tab. Asked first (ConfirmCost).
    setMarking(true);
    setProblem(null);
    try {
      for (const d of injected) await setDomainFlag(d.domain, "spam", "links to pages the client's site doesn't have (Compare)");
    } catch {
      if (alive.current) setProblem("Couldn't mark all of them as spam. Try again.");
    } finally {
      if (alive.current) setMarking(false);
    }
  }
  const ourRow: SiteRow | null = React.useMemo(() => {
    if (!ourLinks) return null;
    const clean = ourLinks.filter((l) => !l.quarantined && !(hideSpam && injectedSet.has(l.sourceDomainKey)));
    const spamDomains = new Set(ourLinks.filter((l) => l.quarantined).map((l) => l.sourceDomainKey));
    const withRel = clean.filter((l) => l.nofollow !== undefined);
    const mix = emptyMix();
    for (const l of clean) mix[ourClassify(l.anchor)]++;
    return {
      site: own ?? "this client",
      you: true,
      // Without the quarantined (spam) domains, like the links: the same footing as the competitors' rows.
      referringDomains: ourDomains.filter((d) => !spamDomains.has(d.domainKey) && !(hideSpam && injectedSet.has(d.domainKey))).length,
      links: clean.length,
      dofollowShare: withRel.length ? withRel.filter((l) => !l.nofollow).length / withRel.length : null,
      mix: clean.length ? mix : null,
      source: "this client's imports",
    };
  }, [ourLinks, ourDomains, ourClassify, own, hideSpam, injectedSet]);

  const rows: SiteRow[] = [
    ...(ourRow ? [ourRow] : []),
    ...(summaries ?? []).map((s) => {
      // Counted from the referring domains, so hiding spam changes every number on the row.
      const mine = (domains ?? []).filter((d) => !isSpam(d.domain)).map((d) => d.competitors.find((c) => c.domain === s.competitor)).filter((c): c is CompetitorDomain["competitors"][number] => !!c);
      const links = mine.reduce((n, c) => n + c.links, 0);
      const followed = mine.reduce((n, c) => n + c.dofollow, 0);
      return {
      site: s.competitor,
      you: false,
      referringDomains: domains ? mine.length : s.referringDomains,
      links: domains ? links : s.links,
      dofollowShare: s.links && links ? followed / links : s.links ? 0 : null,
      mix: mixes.get(s.competitor) ?? null,
      source: s.imports.map((i) => `${i.tool} ${i.report}${i.asOf ? ` (${i.asOf})` : ""}`).join(", "),
      };
    }),
  ];
  // The page spread and the weight (lib/market/backlinkGap.ts, External Authority v0): each site's links, spam and lost counted 0.
  // Site-wide here; a keyword's Competitors panel → Backlink gap compares one page against one page.
  const measures = React.useMemo(() => {
    const out = new Map<string, BgSite>();
    if (!ready) return out;
    const byDomain = new Map((domains ?? []).map((d) => [d.domain, d]));
    if (ourLinks) {
      const kinds = new Map<string, PageKind>();
      for (const sp of sitePages ?? []) {
        const k = sp.url ? lenientUrlKey(sp.url) : null;
        if (k && sp.kind) kinds.set(k, sp.kind);
      }
      out.set("\u0000you", measureBacklinkSite({ domain: own ?? "this client", hasLinkData: true, classify: ourClassify, kinds, links: ourLinks.map((l) => ({ sourceDomain: l.sourceDomainKey, targetUrl: l.targetDisplayUrl ?? (l.targetUrlKey ? `https://${l.targetUrlKey}` : null), anchor: l.anchor, nofollow: l.nofollow ?? null, firstSeen: l.firstSeen ?? null, dr: l.domainRating ?? null, lost: l.linkLive === "lost", spam: !!l.quarantined || (hideSpam && injectedSet.has(l.sourceDomainKey)) })) }));
    }
    for (const [competitor, links] of compLinks) {
      out.set(competitor, measureBacklinkSite({ domain: competitor, hasLinkData: true, classify: competitorClassifier(competitor, ourClassify), links: links.map((l) => ({ sourceDomain: l.sourceDomain, targetUrl: l.targetUrl, anchor: l.anchor, nofollow: l.nofollow === undefined ? null : l.nofollow, firstSeen: l.firstSeen, dr: l.dr, rank: byDomain.get(l.sourceDomain)?.rank ?? null, pageRank: l.pageRank ?? null, placement: l.placement ?? null, lost: l.lost, spam: isSpam(l.sourceDomain) })) }));
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compLinks, domains, ourLinks, ready, ourClassify, sitePages, spamOf, hideSpam, injectedSet, own]);
  const measureOf = (r: SiteRow) => measures.get(r.you ? "\u0000you" : r.site) ?? null;

  const siteColumns = React.useMemo<ColumnDef<SiteRow, unknown>[]>(
    () => [
      {
        id: "site",
        header: "Site",
        accessorFn: (r) => r.site,
        size: COL_W.primary,
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className={row.original.you ? "truncate font-medium text-primary" : "truncate font-medium"} title={row.original.site}>
              {row.original.you ? `You (${row.original.site})` : row.original.site}
            </div>
            <div className="truncate text-[11px] text-muted-foreground" title={row.original.source}>
              {row.original.source}
            </div>
          </div>
        ),
        meta: { label: "Site" } satisfies ColumnMetaRL,
      },
      { id: "domains", header: "Linking sites", accessorFn: (r) => r.referringDomains, size: COL_W.number, cell: ({ getValue }) => fmtInt(getValue() as number), meta: { label: "Linking sites", align: "right" } satisfies ColumnMetaRL },
      { id: "links", header: "Links", accessorFn: (r) => r.links, size: COL_W.number, cell: ({ getValue }) => ((getValue() as number) ? fmtInt(getValue() as number) : "—"), meta: { label: "Links", align: "right" } satisfies ColumnMetaRL },
      {
        id: "followed",
        header: "Followed",
        accessorFn: (r) => r.dofollowShare ?? -1,
        size: COL_W.narrow,
        cell: ({ row }) => (row.original.dofollowShare == null ? "—" : fmtPct(row.original.dofollowShare, 0)),
        meta: { label: "Followed share", align: "right", exportValue: (r: SiteRow) => (r.dofollowShare == null ? "" : Math.round(r.dofollowShare * 100)) } satisfies ColumnMetaRL,
      },
      {
        id: "pages",
        header: "Pages with links",
        accessorFn: (r) => measureOf(r)?.pagesWithBacklinks?.count ?? -1,
        size: COL_W.number,
        cell: ({ row }) => {
          const m = measureOf(row.original);
          return <span title={spreadText(m)}>{m?.pagesWithBacklinks ? `${fmtInt(m.pagesWithBacklinks.count)} (${m.pagesWithBacklinks.home} home)` : "—"}</span>;
        },
        meta: { label: "Pages with links", align: "right", exportValue: (r: SiteRow) => measureOf(r)?.pagesWithBacklinks?.count ?? "" } satisfies ColumnMetaRL,
      },
      {
        id: "strength",
        header: "Link strength",
        accessorFn: (r) => (measureOf(r) ? Math.round(measureOf(r)!.weight.site) : -1),
        size: COL_W.number,
        cell: ({ row }) => {
          const m = measureOf(row.original);
          return <span title={STRENGTH_HINT}>{m ? fmtInt(Math.round(m.weight.site)) : "—"}</span>;
        },
        meta: { label: "Link strength", align: "right", exportValue: (r: SiteRow) => (measureOf(r) ? Math.round(measureOf(r)!.weight.site) : "") } satisfies ColumnMetaRL,
      },
      {
        id: "mix",
        header: "Anchor mix",
        accessorFn: (r) => (r.mix ? r.mix.branded / Math.max(1, Object.values(r.mix).reduce((a, b) => a + b, 0)) : -1),
        size: COL_W.text,
        cell: ({ row }) => <MixBar mix={row.original.mix} />,
        meta: { label: "Anchor mix", exportValue: (r: SiteRow) => (r.mix ? ANCHOR_TYPES.map((t) => `${t.label} ${r.mix![t.type]}`).join("; ") : "") } satisfies ColumnMetaRL,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [measures],
  );

  const spamTotal = domains ? domains.filter((d) => spamOf.has(d.domain)).length : 0;

  const injectedColumns = React.useMemo<ColumnDef<InjectedDomain, unknown>[]>(
    () => [
    {
      id: "site",
      header: "Site",
      accessorFn: (d) => d.domain,
      size: COL_W.primary,
      cell: ({ row }) => (
        <span className="block truncate font-medium" title={row.original.domain}>
          {row.original.domain}
        </span>
      ),
      meta: { label: "Site" } satisfies ColumnMetaRL,
    },
    { id: "links", header: "Links", accessorFn: (d) => d.links, size: COL_W.narrow, cell: ({ getValue }) => fmtInt(getValue() as number), meta: { label: "Links", align: "right" } satisfies ColumnMetaRL },
    { id: "pages", header: "Made-up pages", accessorFn: (d) => d.missingPages, size: COL_W.number, cell: ({ getValue }) => fmtInt(getValue() as number), meta: { label: "Made-up pages", align: "right" } satisfies ColumnMetaRL },
    {
      id: "example",
      header: "For example",
      accessorFn: (d) => d.examples[0] ?? "",
      size: COL_W.text,
      cell: ({ row }) => (
        <span className="block truncate font-mono text-xs text-muted-foreground" title={row.original.examples[0]}>
          {row.original.examples[0] ?? "—"}
        </span>
      ),
      meta: { label: "For example" } satisfies ColumnMetaRL,
    },
  ],
    [],
  );

  if (summaries === null) {
    return (
      <TableFrame rows={0} loading>
        {null}
      </TableFrame>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <Note tone="bad">
          <span title={error.detail}>{error.text}</span>
        </Note>
      )}
      {problem && <Note tone="bad">{problem}</Note>}

      <Section
        title="You vs your competitors"
        actions={
          <>
            {spamTotal > 0 && (
              <CheckRow
                checked={hideSpam}
                onChange={setHideSpam}
                label={`Hide spam (${fmtInt(spamTotal)} linking site${spamTotal === 1 ? "" : "s"})`}
                className="shrink-0"
              />
            )}
            <Button type="button" variant="ghost" size="sm" onClick={() => setReload((n) => n + 1)}>
              Refresh
            </Button>
          </>
        }
      >
        {!summaries.length ? (
          <EmptyState
            compact
            icon={Link2}
            title="No competitor links yet"
            description="Export a competitor's backlinks or linking sites from Ahrefs, Semrush or Mangools, then use Import backlinks and choose “Whose links are these?” and the competitor."
          />
        ) : (
          <>
            {wide ? (
              <TableFrame rows={rows.length} density="twoLine">
                <DataTable<SiteRow>
                  data={rows}
                  columns={siteColumns}
                  getRowId={(r) => r.site}
                  searchText={(r) => r.site}
                  searchPlaceholder="Search sites…"
                  exportName="ranklens-competitor-comparison"
                  density="twoLine"
                />
              </TableFrame>
            ) : (
              <PhoneCards
                rows={rows}
                getId={(r) => r.site}
                title={(r) => (
                  <>
                    <div className={r.you ? "font-medium text-primary [overflow-wrap:anywhere]" : "font-medium [overflow-wrap:anywhere]"}>{r.you ? `You (${r.site})` : r.site}</div>
                    <div className="text-[11px] text-muted-foreground [overflow-wrap:anywhere]">{r.source}</div>
                  </>
                )}
                stats={(r) => {
                  const m = measureOf(r);
                  return [
                    { label: "Linking sites", value: <span className="tabular-nums">{fmtInt(r.referringDomains)}</span> },
                    { label: "Links", value: <span className="tabular-nums">{r.links ? fmtInt(r.links) : "—"}</span> },
                    { label: "Followed", value: <span className="tabular-nums">{r.dofollowShare == null ? "—" : fmtPct(r.dofollowShare, 0)}</span> },
                    { label: "Pages with links", value: <span className="tabular-nums">{m?.pagesWithBacklinks ? `${fmtInt(m.pagesWithBacklinks.count)} (${m.pagesWithBacklinks.home} home)` : "—"}</span> },
                    { label: "Link strength", value: <span className="tabular-nums" title={STRENGTH_HINT}>{m ? fmtInt(Math.round(m.weight.site)) : "—"}</span> },
                    { label: "Anchor mix", value: <MixBar mix={r.mix} /> },
                  ];
                }}
              />
            )}
            <p className="text-xs text-muted-foreground">
              Link strength is a rough score of how strong each site's links are. Pages with links counts the pages that get at least one link. Anchors are sorted by the Anchors tab's rules with this client's keywords; “branded” is each site's own name, and a list of linking sites has no anchors, so its mix is empty. For one page against one page, open a keyword's Competitors panel and its Backlink gap.
            </p>
          </>
        )}
      </Section>

      {injected.length > 0 && (
        <Section title="Spam pointed at this site">
          <Note
            tone="warning"
            actions={
              <>
                <ConfirmCost label={`Mark all ${fmtInt(injected.length)} as spam`} variant="destructive" size="sm" busy={marking} onConfirm={() => markInjected()} />
                <Button type="button" variant="ghost" size="sm" onClick={() => setShowInjected((v) => !v)}>
                  {showInjected ? "Hide the list" : "Show them"}
                </Button>
              </>
            }
          >
            <p>
              <strong>
                {fmtInt(injected.length)} site{injected.length === 1 ? "" : "s"} send {fmtInt(injectedLinks)} links to pages this site doesn't have
              </strong>{" "}
              (made-up addresses like <span className="font-mono">{injected[0].examples[0]}</span>, often with random anchors). Search Console has never shown those pages: it's spam pointed at the site (negative SEO, or what an old hack left).{" "}
              {hideSpam ? "They are left out of your row above." : "Tick Hide spam to leave them out of your row."}
            </p>
            <p className="mt-1 text-xs">The mark applies to every client and competitor: their links move to the Spam tab everywhere, and each one can be taken back there.</p>
          </Note>
          {showInjected &&
            (wide ? (
              <TableFrame rows={injected.length} density="compact">
                <DataTable<InjectedDomain>
                  data={injected}
                  columns={injectedColumns}
                  getRowId={(d) => d.domain}
                  searchText={(d) => `${d.domain} ${d.examples[0] ?? ""}`}
                  searchPlaceholder="Search sites…"
                  exportName="ranklens-made-up-page-links"
                  density="compact"
                />
              </TableFrame>
            ) : (
              <PhoneCards
                rows={injected}
                getId={(d) => d.domain}
                title={(d) => <span className="block truncate font-medium">{d.domain}</span>}
                stats={(d) => [
                  { label: "Links", value: <span className="tabular-nums">{fmtInt(d.links)}</span> },
                  { label: "Made-up pages", value: <span className="tabular-nums">{fmtInt(d.missingPages)}</span> },
                  { label: "For example", value: <span className="block truncate font-mono text-xs" title={d.examples[0]}>{d.examples[0] ?? "—"}</span> },
                ]}
              />
            ))}
        </Section>
      )}
    </div>
  );
}
