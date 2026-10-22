// ---------------------------------------------------------------------------
// "Backlink gap" in a keyword's Competitors panel (lib/market/backlinkGap.ts, contract §14.1): the client's target page against each
// chosen competitor's ranking page, from the links that are stored (nothing is pulled here, nothing is spent): linking domains,
// dofollow share, the anchor mix, the page spread and the weight (External Authority v0, an ESTIMATE, with its inputs), then the median
// of the competitors, how far behind the client is, and the sites that link to them and not to the client, ranked by weight.
// Site cards (a phone shows them without sideways scrolling) and one table for the sites to ask (cards below 1100 px).
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2 } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import type { Project, TrackedKeyword } from "@/lib/db";
import { competitorDomains, competitorInternal, competitorLinks, competitorSummaries, type CompetitorDomain } from "@/lib/market/backlinks";
import type { MarketCheck } from "@/lib/market/client";
import { competitorClassifier } from "@/lib/market/competitorAnchors";
import { useCompetitorSpam } from "@/lib/market/useCompetitorSpam";
import { backlinkGap, type AnchorShares, type BacklinkGap, type BgSite } from "@/lib/market/backlinkGap";
import { internalSide, type InternalPost } from "@/lib/market/internalLinks";
import { clientDomainSet } from "@/lib/market/linkGap";
import { rankingPageOf } from "@/lib/market/whatItTakes";
import { lenientUrlKey } from "@/lib/backlinks/urlKey";
import type { PageKind } from "@/lib/schema/pageKinds";
import { positionOf } from "@/lib/rank/competitors";
import { projectDomain } from "@/lib/projectDomain";
import { useDomainEntities } from "@/lib/useBacklinks";
import { useClassifier, useReportLinks } from "@/views/backlinks/Anchors";
import { ResultLink } from "@/components/ResultLink";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import type { ColumnDef } from "@tanstack/react-table";
import { Button } from "@/components/ui/button";
import { OpenInBacklinks } from "@/views/backlinks/competitors/OpenInBacklinks";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { TableFrame } from "@/components/ui/table-frame";
import { cn, fmtInt } from "@/lib/utils";
import { fmtDateTime } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";

const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);
/** A number to `digits` places without trailing zeros and with thousands separators: "12.5", "1,240". */
function nd(x: number | null | undefined, digits = 1): string {
  if (x == null || !Number.isFinite(x)) return "—";
  const f = 10 ** digits;
  const r = Math.round(x * f) / f;
  const whole = Math.trunc(r);
  const frac = Math.round(Math.abs(r - whole) * f);
  const sign = r < 0 && whole === 0 ? "-" : "";
  return `${sign}${fmtInt(whole + 0)}${frac ? `.${String(frac).padStart(digits, "0").replace(/0+$/, "")}` : ""}`;
}
const n1 = (x: number | null | undefined) => nd(x, 1);
const LABEL: Record<keyof AnchorShares, string> = { branded: "branded", naked: "naked URL", exact: "exact", partial: "partial", generic: "generic", other: "other", empty: "empty" };
const topMix = (m: AnchorShares | null) =>
  m
    ? (Object.entries(m) as [keyof AnchorShares, number][])
        .filter(([, v]) => v >= 0.1)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([k, v]) => `${LABEL[k]} ${Math.round(v * 100)}%`)
        .join(" · ") || "—"
    : "—";

function Stat({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="min-w-0" title={hint}>
      <div className="text-[11px] text-muted-foreground">{label}</div>
      <div className="tabular-nums [overflow-wrap:anywhere]">{value}</div>
    </div>
  );
}

/** One site's numbers and one line of anchors; the rest (who knows what, what was left out, the working) sits under "More detail". */
function SiteCard({ s, you, internal }: { s: BgSite; you?: boolean; internal?: ReturnType<typeof internalSide> }) {
  const spread = s.pagesWithBacklinks;
  const noPages = s.linkLevel !== "links";
  const beside = s.alongside.page && s.alongside.page.links > 0 ? s.alongside.page : null;
  const left = s.excluded.spam + s.excluded.lost;
  const weighed = s.weightInputs.page.length + s.weightInputs.site.length > 0;
  return (
    <div className={cn("min-w-0 space-y-3 rounded-xl border bg-card p-4 shadow-soft", you && "border-good/30 bg-good-soft")}>
      <div className="min-w-0">
        <div className="text-sm font-medium [overflow-wrap:anywhere]">{you ? `You (${s.domain})` : s.domain}</div>
        <div className="text-xs text-muted-foreground">
          {s.position != null ? `organic #${s.position}` : "not in the organic results"}
          {s.linkLevel === "none" ? " · no link data" : s.linkLevel === "domains" ? " · referring domains only" : ""}
          {s.asOf ? ` · links as of ${s.asOf}${s.source ? ` (${s.source})` : ""}` : ""}
        </div>
        {s.page && <ResultLink url={s.page} />}
      </div>
      {s.linkLevel !== "none" && (
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm sm:grid-cols-3">
          <Stat label="To the page" value={s.pageLinkingDomains == null ? "—" : fmtInt(s.pageLinkingDomains)} hint="Referring domains linking to the page that ranks (for you: the target page)" />
          <Stat label="Whole site" value={fmtInt(s.linkingDomains)} hint="Referring domains linking anywhere on the site" />
          <Stat label="Strong" value={fmtInt(s.strongDomains)} hint="Domain Rating 40+ or DataForSEO rank 400+" />
          <Stat label="Dofollow" value={pct(s.pageDofollowShare ?? s.dofollowShare)} hint="Of the linking domains that say it, the share with a followed link" />
          <Stat label="Weight (page)" value={n1(s.weight.page)} hint="Our estimate: see How the weight works, below" />
          <Stat label="Weight (site)" value={n1(s.weight.site)} />
          {!noPages && spread && <Stat label="Pages with links" value={`${fmtInt(spread.count)} (${spread.home} home)`} hint={`Home ${spread.home}, service ${spread.service}, city ${spread.city}, blog ${spread.blog}, other ${spread.other}`} />}
        </div>
      )}
      {!noPages && (
        <p className="text-xs text-muted-foreground">
          Anchors to the page: {topMix(s.anchorMix)}
          {!s.anchorMix ? "" : s.siteAnchorMix ? ` · whole site: ${topMix(s.siteAnchorMix)}` : ""}
        </p>
      )}
      {(beside || internal || left > 0 || weighed) && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">More detail</summary>
          <div className="mt-2 space-y-1.5 text-muted-foreground">
            {beside && (
              <p>
                Links to the page: how strong the linking page is is known for {beside.withPageRank} of {beside.links}; where the link sits on its page for {beside.withPlacement}
                {Object.keys(beside.placements).length ? ` (${Object.entries(beside.placements).map(([k, v]) => `${v} ${k}`).join(", ")})` : ""}. Unknown means not judged, not zero.
              </p>
            )}
            {internal && (
              <p>
                LinkMap, {fmtDateTime(internal.crawledAt)}: {internal.pagesCrawled != null ? `${fmtInt(internal.pagesCrawled)} pages crawled` : `${internal.pages.length} pages read`}
                {internal.rankingPage ? `; the ranking page has ${fmtInt(internal.rankingPage.inContent)} in-content and ${fmtInt(internal.rankingPage.inMenuFooter)} menu / footer internal links${internal.rankingPage.linkingPages != null ? ` from ${fmtInt(internal.rankingPage.linkingPages)} pages` : ""}${internal.rankingPage.clickDepth != null ? `, ${internal.rankingPage.clickDepth} click${internal.rankingPage.clickDepth === 1 ? "" : "s"} deep` : ""}` : ""}.
              </p>
            )}
            {left > 0 && <p>Left out: {s.excluded.spam} spam, {s.excluded.lost} lost links.</p>}
            {weighed && (
              <>
                <p>Heaviest sites {s.page ? "to the page" : "on the site"}:</p>
                <ul className="space-y-0.5">
                  {(s.weightInputs.page.length ? s.weightInputs.page : s.weightInputs.site).slice(0, 8).map((d) => (
                    <li key={d.domain} className="[overflow-wrap:anywhere]">
                      {d.domain}: {d.weight} = {nd(d.best, 2)} × {d.multiplicity} ({d.links} link{d.links === 1 ? "" : "s"}, {d.inputs.rel})
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </details>
      )}
    </div>
  );
}

type GapRow = BacklinkGap["gapSites"]["items"][number];
const ratingOf = (g: GapRow) => (g.dr != null ? String(g.dr) : g.dataforseoRank != null ? `rank ${g.dataforseoRank}` : "—");

/** The sites that link to the competitors and not to the client: a table from 1100 px, cards below. */
function GapTable({ items }: { items: GapRow[] }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const columns = React.useMemo<ColumnDef<GapRow, unknown>[]>(
    () => [
      {
        id: "site",
        header: "Site",
        size: COL_W.text,
        accessorFn: (g) => g.domain,
        cell: ({ row }) => (
          <span className="block truncate font-medium" title={row.original.domain}>
            {row.original.domain}
          </span>
        ),
        meta: { label: "Site", sticky: true } satisfies ColumnMetaRL,
      },
      {
        id: "weight",
        header: "Weight",
        size: COL_W.number,
        accessorFn: (g) => g.weight,
        cell: ({ row }) => n1(row.original.weight),
        meta: { label: "Weight", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "share",
        header: () => <span title="Its share of the weight you are missing">Share</span>,
        size: COL_W.number,
        accessorFn: (g) => g.share,
        cell: ({ row }) => pct(row.original.share),
        meta: { label: "Share of the missing weight", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "sofar",
        header: () => <span title="The share of the missing weight from this site and every one above it">So far</span>,
        size: COL_W.number,
        accessorFn: (g) => g.cumulativeShare,
        cell: ({ row }) => pct(row.original.cumulativeShare),
        meta: { label: "Share so far", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "rating",
        header: () => <span title="Domain Rating, or DataForSEO's rank when there is none">Rating</span>,
        size: COL_W.number,
        accessorFn: (g) => g.dr ?? g.dataforseoRank ?? -1,
        cell: ({ row }) => ratingOf(row.original),
        meta: { label: "Rating", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "links",
        header: "Links to",
        size: COL_W.text,
        accessorFn: (g) => g.linksTo.map((t) => t.competitor).join(", "),
        cell: ({ row }) => {
          const text = row.original.linksTo.map((t) => t.competitor).join(", ");
          return (
            <span className="block truncate text-xs text-muted-foreground" title={text}>
              {text}
            </span>
          );
        },
        meta: { label: "Links to" } satisfies ColumnMetaRL,
      },
    ],
    [],
  );
  if (!wide) {
    return (
      <PhoneCards
        rows={items}
        getId={(g) => g.domain}
        title={(g) => <span className="block font-medium [overflow-wrap:anywhere]">{g.domain}</span>}
        stats={(g) => [
          { label: "Weight", value: n1(g.weight) },
          { label: "Share", value: pct(g.share) },
          { label: "So far", value: pct(g.cumulativeShare) },
          { label: "Rating", value: ratingOf(g) },
          { label: "Links to", value: <span className="[overflow-wrap:anywhere]">{g.linksTo.map((t) => t.competitor).join(", ")}</span> },
        ]}
      />
    );
  }
  return (
    <TableFrame rows={items.length}>
      <DataTable<GapRow> data={items} columns={columns} getRowId={(g) => g.domain} searchText={(g) => `${g.domain} ${g.linksTo.map((t) => t.competitor).join(" ")}`} searchPlaceholder="Filter sites…" exportName="ranklens-backlink-gap-sites" />
    </TableFrame>
  );
}

export function BacklinkGapPanel({ project, keyword, check }: { project: Project; keyword: TrackedKeyword; check: MarketCheck | null }) {
  const ourLinks = useReportLinks(project.id);
  const { classify: ourClassify, ready } = useClassifier(project.id);
  const ourDomains = useDomainEntities(project.id);
  const sitePages = useLiveQuery(() => db.sitePage.where("projectId").equals(project.id).toArray(), [project.id]);
  const [domains, setDomains] = React.useState<CompetitorDomain[] | null>(null);
  const spamOf = useCompetitorSpam(project.id, domains);
  const [busy, setBusy] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<(BacklinkGap & { internalSum: { crawledAt: number; body: InternalPost } | null }) | null>(null);
  const chosenKey = (keyword.competitors ?? []).map((c) => c.domain).sort().join(",");

  React.useEffect(() => {
    setResult(null);
    setError(null);
  }, [keyword.id, check?.id, chosenKey, keyword.pageUrl]);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      setDomains(await competitorDomains(project.id));
      setPending(true);
    } catch {
      setError("Couldn't read the competitors' links. Try again.");
      setBusy(false);
    }
  }

  React.useEffect(() => {
    if (!pending || !domains || !ourLinks || !ready || !check) return;
    setPending(false);
    void (async () => {
      try {
        const own = projectDomain(project) ?? "";
        const summaries = await competitorSummaries(project.id);
        const summaryOf = new Map(summaries.map((s) => [s.competitor, s]));
        const byDomain = new Map(domains.map((d) => [d.domain, d]));
        const competitors = [];
        for (const d of (keyword.competitors ?? []).map((c) => c.domain)) {
          const s = summaryOf.get(d);
          const raw = s?.links ? await competitorLinks(project.id, d) : [];
          const seen = new Set(raw.map((l) => l.sourceDomain));
          const links = [
            ...raw.map((l) => ({ sourceDomain: l.sourceDomain, targetUrl: l.targetUrl, anchor: l.anchor, nofollow: l.nofollow === undefined ? null : l.nofollow, firstSeen: l.firstSeen, dr: l.dr, rank: byDomain.get(l.sourceDomain)?.rank ?? null, pageRank: l.pageRank ?? null, placement: l.placement ?? null, lost: l.lost, spam: spamOf.has(l.sourceDomain) })),
            ...domains.filter((x) => !seen.has(x.domain) && s && x.competitors.some((c) => c.domain === d)).map((x) => ({ sourceDomain: x.domain, domainOnly: true, dr: x.dr, rank: x.rank ?? null, spam: spamOf.has(x.domain) })),
          ];
          const at = Math.max(0, ...(s?.imports ?? []).map((i) => i.at ?? 0));
          competitors.push({ domain: d, position: positionOf(check.items, d), page: rankingPageOf(check.items, d), hasLinkData: !!s, links, classify: competitorClassifier(d, ourClassify), asOf: at ? new Date(at).toISOString().slice(0, 10) : null, source: [...new Set((s?.imports ?? []).map((i) => (i.source === "api" ? i.tool : "import")))].join(", ") || null });
        }
        const clientLinks = ourLinks.map((l) => ({ sourceDomain: l.sourceDomainKey, targetUrl: l.targetDisplayUrl ?? (l.targetUrlKey ? `https://${l.targetUrlKey}` : null), anchor: l.anchor, nofollow: l.nofollow ?? null, firstSeen: l.firstSeen ?? null, dr: l.domainRating ?? null, lost: l.linkLive === "lost", spam: !!l.quarantined }));
        const kinds = new Map<string, PageKind>();
        for (const sp of sitePages ?? []) {
          const k = sp.url ? lenientUrlKey(sp.url) : null;
          if (k && sp.kind) kinds.set(k, sp.kind);
        }
        const g = backlinkGap({
          keyword: keyword.query,
          client: { domain: own, position: own ? positionOf(check.items, own) : null, page: keyword.pageUrl ?? (own ? rankingPageOf(check.items, own) : null), hasLinkData: ourLinks.length > 0, links: clientLinks, classify: ourClassify, kinds },
          competitors,
          ours: clientDomainSet(ourDomains),
          maxGapSites: 15,
        });
        const internalSum = await competitorInternal(project.id, keyword.query).catch(() => null);
        setResult({ ...g, internalSum });
      } catch {
        setError("Couldn't work out the gap. Try again.");
      } finally {
        setBusy(false);
      }
    })();
  }, [pending, domains, ourLinks, ready, check, spamOf, keyword, project, ourClassify, sitePages, ourDomains]);

  if (!check) return <p className="text-xs text-muted-foreground">Needs a SERP check of this keyword first.</p>;
  if (!(keyword.competitors ?? []).length) return <p className="text-xs text-muted-foreground">Choose competitors above first.</p>;
  if (!result)
    return (
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">Your target page against each chosen competitor's ranking page, from the links already stored: linking domains, dofollow, anchors, which pages get links, an estimated weight, and the sites to ask. Nothing is pulled or paid for.</p>
        <Button size="sm" variant="outline" onClick={() => void start()} disabled={busy}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}Show the backlink gap
        </Button>
        {error && <Note tone="bad">{error}</Note>}
      </div>
    );

  const r = result;
  const sum = r.internalSum;
  const b = r.behind;
  return (
    <div className="space-y-4 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        <SiteCard s={r.client} you internal={internalSide(sum, keyword.query, { client: true }, r.client.page)} />
        {r.competitors.map((c) => (
          <SiteCard key={c.domain} s={c} internal={internalSide(sum, keyword.query, { domain: c.domain }, c.page)} />
        ))}
      </div>

      {r.median.basis.length > 0 && (
        <div className="space-y-1 rounded-lg border border-primary/30 bg-primary/5 p-3">
          <p className="font-medium">
            The median of {r.median.basis.join(", ")}: {n1(r.median.pageLinkingDomains)} linking domains to the page, weight {n1(r.median.weightPage)}.
          </p>
          {b && (
            <p>
              {b.pageLinkingDomains != null ? (b.pageLinkingDomains > 0 ? `You are ${n1(b.pageLinkingDomains)} linking domains behind` : `You are ${n1(-b.pageLinkingDomains)} linking domains ahead`) : "Linking domains: not comparable"}
              {b.weightPct != null ? `; your weight is ${b.weightPct}% of theirs` : ""}
              {b.dofollowPoints != null ? `; dofollow ${b.dofollowPoints > 0 ? `${b.dofollowPoints} points lower` : b.dofollowPoints < 0 ? `${-b.dofollowPoints} points higher` : "level"}` : ""}.
            </p>
          )}
          {b?.mixPoints && r.median.mix && (
            <p className="text-xs text-muted-foreground">
              Anchor mix, their median against yours (points): branded + naked {b.mixPoints.branded > 0 ? "+" : ""}{b.mixPoints.branded}, partial {b.mixPoints.partial > 0 ? "+" : ""}{b.mixPoints.partial}, generic {b.mixPoints.generic > 0 ? "+" : ""}{b.mixPoints.generic}, exact {b.mixPoints.exact > 0 ? "+" : ""}{b.mixPoints.exact}. A positive number is where they have more than you.
            </p>
          )}
        </div>
      )}

      {r.gapSites.items.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h4 className="text-sm font-semibold">Sites linking to them, not to you</h4>
              <p className="text-xs text-muted-foreground">
                {fmtInt(r.gapSites.total)} sites, by weight, {r.gapSites.scope === "page" ? "to the competitors' ranking pages" : "to their sites"}
                {r.gapSites.total > r.gapSites.items.length ? `. The top ${r.gapSites.items.length} are shown.` : "."}
              </p>
            </div>
            <OpenInBacklinks competitors={(keyword.competitors ?? []).map((c) => c.domain)} />
          </div>
          <GapTable items={r.gapSites.items} />
        </div>
      )}
      {r.notes.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
          {r.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground">How the weight works</summary>
        <p className="mt-1 text-muted-foreground">
          The weight is our estimate of what a site's links are worth ({r.weightVersion}): a pattern, not proof. Each linking site counts by its best link, and a little more for every extra link. A followed link counts in full, a nofollow link about 15%, and spam and lost links not at all. Both sides are scored the same way, as links a crawler confirmed, so Search Console doesn't lift yours. How strong the linking page is and where the link sits are shown beside the weight, not in it.
        </p>
      </details>
      <p className="text-xs text-muted-foreground">{sum ? `LinkMap's internal-link summary is from ${fmtDateTime(sum.crawledAt)}.` : "LinkMap hasn't sent an internal-link summary for this keyword."}</p>
    </div>
  );
}
