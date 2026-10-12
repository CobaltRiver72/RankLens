// ---------------------------------------------------------------------------
// "Backlink gap" in a keyword's Competitors panel (lib/market/backlinkGap.ts, contract §14.1): the client's target page against each
// chosen competitor's ranking page, from the links that are stored (nothing is pulled here, nothing is spent): linking domains,
// dofollow share, the anchor mix, the page spread and the weight (External Authority v0, an ESTIMATE, with its inputs), then the median
// of the competitors, how far behind the client is, and the sites that link to them and not to the client, ranked by weight.
// Cards, not a table: a phone shows it without sideways scrolling.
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
import { Button } from "@/components/ui/button";
import { cn, fmtInt } from "@/lib/utils";

const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const n1 = (x: number | null | undefined) => (x == null ? "—" : x.toLocaleString(undefined, { maximumFractionDigits: 1 }));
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
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="tabular-nums [overflow-wrap:anywhere]">{value}</div>
    </div>
  );
}

function SiteCard({ s, you, internal }: { s: BgSite; you?: boolean; internal?: ReturnType<typeof internalSide> }) {
  const spread = s.pagesWithBacklinks;
  const noPages = s.linkLevel !== "links";
  return (
    <div className={cn("min-w-0 space-y-2 rounded-md border p-3", you && "border-emerald-300/60 bg-emerald-50/50 dark:border-emerald-800/60 dark:bg-emerald-950/20")}>
      <div className="min-w-0">
        <div className="font-medium [overflow-wrap:anywhere]">{you ? `You (${s.domain})` : s.domain}</div>
        <div className="text-[11px] text-muted-foreground">
          {s.position != null ? `organic #${s.position}` : "not in the organic results"}
          {s.linkLevel === "none" ? " · no link data" : s.linkLevel === "domains" ? " · referring domains only" : ""}
          {s.asOf ? ` · links as of ${s.asOf}${s.source ? ` (${s.source})` : ""}` : ""}
        </div>
        {s.page && <ResultLink url={s.page} className="text-[11px]" />}
      </div>
      {s.linkLevel !== "none" && (
        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 sm:grid-cols-3">
          <Stat label="To the page" value={s.pageLinkingDomains == null ? "—" : fmtInt(s.pageLinkingDomains)} hint="Referring domains linking to the page that ranks (for you: the target page)" />
          <Stat label="Whole site" value={fmtInt(s.linkingDomains)} hint="Referring domains linking anywhere on the site" />
          <Stat label="Strong" value={fmtInt(s.strongDomains)} hint="DR 40+ or DataForSEO rank 400+" />
          <Stat label="Dofollow" value={pct(s.pageDofollowShare ?? s.dofollowShare)} hint="Of the linking domains that say it, the share with a followed link" />
          <Stat label="Weight (page)" value={n1(s.weight.page)} hint="External Authority v0, an estimate: see how it was worked out below" />
          <Stat label="Weight (site)" value={n1(s.weight.site)} />
          {!noPages && spread && <Stat label="Pages with links" value={`${fmtInt(spread.count)}`} hint={`Home ${spread.home}, service ${spread.service}, city ${spread.city}, blog ${spread.blog}, other ${spread.other}`} />}
          {!noPages && spread && <Stat label="Home / inner" value={`${spread.home} / ${spread.count - spread.home}`} />}
        </div>
      )}
      {!noPages && spread && (
        <p className="text-[11px] text-muted-foreground">
          Pages by kind: home {spread.home} · service {spread.service} · city {spread.city} · blog {spread.blog} · other {spread.other}
        </p>
      )}
      {!noPages && (
        <p className="text-[11px] text-muted-foreground">
          Anchors to the page: {topMix(s.anchorMix)}
          {!s.anchorMix ? "" : s.siteAnchorMix ? ` · whole site: ${topMix(s.siteAnchorMix)}` : ""}
        </p>
      )}
      {s.alongside.page && s.alongside.page.links > 0 && (
        <p className="text-[11px] text-muted-foreground">
          Beside the weight: page rank known for {s.alongside.page.withPageRank} of {s.alongside.page.links} links to the page; placement known for {s.alongside.page.withPlacement}
          {Object.keys(s.alongside.page.placements).length ? ` (${Object.entries(s.alongside.page.placements).map(([k, v]) => `${v} ${k}`).join(", ")})` : ""}. Unknown is "not judged", not zero.
        </p>
      )}
      {internal && (
        <p className="text-[11px] text-muted-foreground">
          LinkMap, {internal.crawledAt?.slice(0, 10)}: {internal.pagesCrawled != null ? `${fmtInt(internal.pagesCrawled)} pages crawled` : `${internal.pages.length} pages read`}
          {internal.rankingPage ? `; the ranking page has ${fmtInt(internal.rankingPage.inContent)} in-content and ${fmtInt(internal.rankingPage.inMenuFooter)} menu / footer internal links${internal.rankingPage.linkingPages != null ? ` from ${fmtInt(internal.rankingPage.linkingPages)} pages` : ""}${internal.rankingPage.clickDepth != null ? `, ${internal.rankingPage.clickDepth} click${internal.rankingPage.clickDepth === 1 ? "" : "s"} deep` : ""}` : ""}.
        </p>
      )}
      {s.excluded.spam + s.excluded.lost > 0 && <p className="text-[11px] text-muted-foreground">Left out: {s.excluded.spam} spam, {s.excluded.lost} lost links.</p>}
      {s.weightInputs.page.length + s.weightInputs.site.length > 0 && (
        <details className="text-[11px]">
          <summary className="cursor-pointer text-muted-foreground">How the weight was worked out</summary>
          <p className="mt-1 text-muted-foreground">
            Per linking domain: its best link × (1 + log10 of its links). A link = confirmation {s.weight.confirmation} × rel (dofollow 1, nofollow 0.15, unknown 1); redirects are not judged. Heaviest domains {s.page ? "to the page" : "on the site"}:
          </p>
          <ul className="mt-1 space-y-0.5">
            {(s.weightInputs.page.length ? s.weightInputs.page : s.weightInputs.site).slice(0, 8).map((d) => (
              <li key={d.domain} className="[overflow-wrap:anywhere]">
                {d.domain}: {d.weight} = {d.best.toFixed(2)} × {d.multiplicity} ({d.links} link{d.links === 1 ? "" : "s"}, {d.inputs.rel})
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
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
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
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
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    })();
  }, [pending, domains, ourLinks, ready, check, spamOf, keyword, project, ourClassify, sitePages, ourDomains]);

  if (!check) return <p className="text-xs text-muted-foreground">Needs a Google check of this keyword first.</p>;
  if (!(keyword.competitors ?? []).length) return <p className="text-xs text-muted-foreground">Choose competitors above first.</p>;
  if (!result)
    return (
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">Your target page against each chosen competitor's ranking page, from the links already stored: linking domains, dofollow, anchors, which pages get links, an estimated weight, and the sites to ask. Nothing is pulled or paid for.</p>
        <Button size="sm" variant="outline" onClick={() => void start()} disabled={busy}>
          {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Show the backlink gap
        </Button>
        {error && <p className="text-xs text-rose-600">{error}</p>}
      </div>
    );

  const r = result;
  const sum = r.internalSum;
  const b = r.behind;
  return (
    <div className="space-y-3 text-xs">
      <div className="grid gap-2 sm:grid-cols-2">
        <SiteCard s={r.client} you internal={internalSide(sum, keyword.query, { client: true }, r.client.page)} />
        {r.competitors.map((c) => (
          <SiteCard key={c.domain} s={c} internal={internalSide(sum, keyword.query, { domain: c.domain }, c.page)} />
        ))}
      </div>

      {r.median.basis.length > 0 && (
        <div className="space-y-1 rounded-md border border-primary/30 bg-primary/5 p-3">
          <p className="text-sm">
            <strong>
              The median of {r.median.basis.join(", ")}: {n1(r.median.pageLinkingDomains)} linking domains to the page, weight {n1(r.median.weightPage)}.
            </strong>
          </p>
          {b && (
            <p>
              {b.pageLinkingDomains != null ? (b.pageLinkingDomains > 0 ? `You are ${n1(b.pageLinkingDomains)} linking domains behind` : `You are ${n1(-b.pageLinkingDomains)} linking domains ahead`) : "Linking domains: not comparable"}
              {b.weightPct != null ? `; your weight is ${b.weightPct}% of theirs` : ""}
              {b.dofollowPoints != null ? `; dofollow ${b.dofollowPoints > 0 ? `${b.dofollowPoints} points lower` : b.dofollowPoints < 0 ? `${-b.dofollowPoints} points higher` : "level"}` : ""}.
            </p>
          )}
          {b?.mixPoints && r.median.mix && (
            <p className="text-muted-foreground">
              Anchor mix, their median against yours (points): branded + naked {b.mixPoints.branded > 0 ? "+" : ""}{b.mixPoints.branded}, partial {b.mixPoints.partial > 0 ? "+" : ""}{b.mixPoints.partial}, generic {b.mixPoints.generic > 0 ? "+" : ""}{b.mixPoints.generic}, exact {b.mixPoints.exact > 0 ? "+" : ""}{b.mixPoints.exact}. A positive number is where they have more than you.
            </p>
          )}
        </div>
      )}

      {r.gapSites.items.length > 0 && (
        <div className="space-y-1">
          <h5 className="font-medium">
            Sites linking to them, not to you ({fmtInt(r.gapSites.total)}, by weight, {r.gapSites.scope === "page" ? "to the competitors' ranking pages" : "to their sites"})
          </h5>
          <ul className="space-y-1">
            {r.gapSites.items.map((g) => (
              <li key={g.domain} className="min-w-0 rounded border px-2 py-1">
                <span className="font-medium [overflow-wrap:anywhere]">{g.domain}</span>{" "}
                <span className="text-muted-foreground">
                  weight {n1(g.weight)} ({pct(g.share)} of the missing weight, {pct(g.cumulativeShare)} so far){g.dr != null ? ` · DR ${g.dr}` : g.dataforseoRank != null ? ` · rank ${g.dataforseoRank}` : ""} · links to {g.linksTo.map((t) => t.competitor).join(", ")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {r.notes.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
          {r.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      <p className="text-[11px] text-muted-foreground">
        The weight is External Authority v0 ({r.weightVersion}), our estimate: a pattern, not proof. Spam and lost links count 0. Both sides are scored as crawler-confirmed links, so Search Console doesn't lift yours. Page rank and placement are shown beside the weight, not in it.
        {sum ? ` LinkMap's internal-link summary is from ${new Date(sum.crawledAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}.` : " LinkMap hasn't sent an internal-link summary for this keyword."}
      </p>
    </div>
  );
}
