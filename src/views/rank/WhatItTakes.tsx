// ---------------------------------------------------------------------------
// "What it takes" in a keyword's Competitors panel (lib/market/whatItTakes.ts):
// the target page against the chosen competitors that rank above it — real
// (spam-free) linking sites to the ranking page and the whole site, strong
// ones, dofollow, pace, anchors — then how many links close the gap, at what
// pace, with which anchors, from which sites first, and one click to put them
// in the Link Plan (each with its reason; adding twice adds nothing).
// Worked out on request (it reads every chosen competitor's links).
// ---------------------------------------------------------------------------

import * as React from "react";
import { Loader2 } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import type { Project, TrackedKeyword } from "@/lib/db";
import { competitorDomains, competitorLinks, competitorSummaries, pullEstimate, pullNow, pullSources, type CompetitorDomain, type PullSource } from "@/lib/market/backlinks";
import { latestMapsChecks, type MarketCheck } from "@/lib/market/client";
import { mapsPositionOf } from "@/lib/market/competitorsView";
import { rosterKey } from "@/lib/rank/types";
import { competitorClassifier } from "@/lib/market/competitorAnchors";
import { useCompetitorSpam } from "@/lib/market/useCompetitorSpam";
import { whatItTakes, type Mix, type WhatItTakes as Result, type WitSite } from "@/lib/market/whatItTakes";
import { addLinkPlanItem } from "@/lib/linkplan/store";
import { useTrackingLock } from "@/lib/onboarding/useOnboarding";
import { positionOf } from "@/lib/rank/competitors";
import { projectDomain } from "@/lib/projectDomain";
import { useClassifier, useReportLinks } from "@/views/backlinks/Anchors";
import { OpenInBacklinks } from "@/views/backlinks/competitors/OpenInBacklinks";
import { readableUrl } from "@/components/ResultLink";
import { safeHref } from "@/lib/safeHref";
import { DataTable, type ColumnMetaRL } from "@/components/DataTable";
import type { ColumnDef } from "@tanstack/react-table";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { ConfirmCost } from "@/components/ui/confirm-cost";
import { Input } from "@/components/ui/input";
import { Note } from "@/components/ui/note";
import { PhoneCards } from "@/components/ui/phone-cards";
import { Select } from "@/components/ui/field";
import { TableFrame } from "@/components/ui/table-frame";
import { cn, fmtInt } from "@/lib/utils";
import { fmtMoney, fmtDateTime } from "@/lib/ui/format";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { COL_W, TABLE_MEDIA } from "@/lib/ui/sizes";

const ANCHOR_LABEL: Record<string, string> = { branded: "branded", naked: "naked URL", exact: "exact match", partial: "partial match", generic: "generic", other: "other" };
const pct = (x: number | null | undefined) => (x == null ? "—" : `${Math.round(x * 100)}%`);
const topMix = (m: Mix | null) =>
  m
    ? (Object.entries(m) as [keyof Mix, number][])
        .filter(([, v]) => v >= 0.1)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([k, v]) => `${ANCHOR_LABEL[k]} ${Math.round(v * 100)}%`)
        .join(" · ")
    : "—";

/** The page a domain ranks with in a check: its best organic result's URL. */
function rankingUrl(check: MarketCheck, domain: string): string | null {
  const d = domain.replace(/^www\./, "");
  const hit = [...check.items]
    .filter((i) => i.type === "organic" && i.url && (i.domain ?? "").replace(/^www\./, "").endsWith(d))
    .sort((a, b) => (a.rankGroup ?? 99) - (b.rankGroup ?? 99))[0];
  return hit?.url ?? null;
}

const SOURCE_LABEL: Record<PullSource, string> = { dataforseo: "DataForSEO", ahrefs: "Ahrefs", semrush: "Semrush", mangools: "Mangools" };

/**
 * The competitors above the client that have no link data yet, pulled from here in one go: the estimate for
 * all of them first, a second click spends (each pull inside the server's daily ceiling), then it works it
 * out again. 1,000 links each covers a local business's whole profile; Backlinks → Compare pulls more.
 */
function PullMissing({ projectId, domains, onPulled }: { projectId: string; domains: string[]; onPulled: () => void }) {
  const [sources, setSources] = React.useState<Record<PullSource, boolean> | null>(null);
  const [source, setSource] = React.useState<PullSource | null>(null);
  const [estimate, setEstimate] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [note, setNote] = React.useState<{ ok: boolean; text: string } | null>(null);
  React.useEffect(() => {
    let live = true;
    void pullSources().then(
      (s) => {
        if (!live) return;
        setSources(s);
        setSource((["dataforseo", "ahrefs", "semrush", "mangools"] as const).find((x) => s[x]) ?? null);
      },
      () => live && setSources(null),
    );
    return () => {
      live = false;
    };
  }, []);
  React.useEffect(() => setEstimate(null), [source, domains.join(",")]);
  if (!sources) return null;
  if (!source) return <p className="text-muted-foreground">No backlink API key saved yet (Imports → Keys and tokens → API connections), so their links can only be imported from an export.</p>;

  // Free: the price of pulling all of them. Nothing is spent until the confirm after it.
  async function getPrice() {
    if (!source) return;
    setNote(null);
    try {
      setBusy("Working out the price…");
      const all = await Promise.all(domains.map((d) => pullEstimate(projectId, d, source, false, 1000)));
      const usd = all.reduce((n, e) => n + (e.dataforseoUsd ?? 0), 0);
      const units = all.reduce((n, e) => n + (e.ahrefsUnits ?? e.semrushUnits ?? 0), 0);
      const rows = all.reduce((n, e) => n + (e.mangoolsRows ?? 0), 0);
      setEstimate(source === "dataforseo" ? `up to ${fmtMoney(usd)}` : source === "mangools" ? `up to ${fmtInt(rows)} Mangools backlink rows (no dollars)` : `up to ${fmtInt(units)} ${SOURCE_LABEL[source]} units`);
    } catch {
      setNote({ ok: false, text: "Couldn't get the price. Try again in a minute." });
    } finally {
      setBusy(null);
    }
  }

  async function pullAll() {
    if (!source) return;
    setNote(null);
    try {
      const done: string[] = [];
      const failed: string[] = [];
      for (const [i, d] of domains.entries()) {
        setBusy(`Pulling ${d} (${i + 1} of ${domains.length})…`);
        try {
          const r = await pullNow(projectId, d, source, false, 1000);
          if (r.ok) done.push(`${d} ${fmtInt(r.rows ?? 0)}`);
          else failed.push(`${d}: ${r.stopped ?? r.message ?? "refused"}`);
        } catch {
          failed.push(`${d}: it didn't answer`);
        }
      }
      setEstimate(null);
      setNote({ ok: !failed.length, text: [done.length ? `Pulled links: ${done.join(", ")}.` : "", failed.length ? `Not pulled: ${failed.join("; ")}.` : ""].filter(Boolean).join(" ") });
      if (done.length) onPulled();
    } catch {
      setNote({ ok: false, text: "Couldn't pull the links. Try again." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-2">
      <Note
        tone="warning"
        actions={
          <>
            <Select size="sm" value={source} onChange={(e) => setSource(e.target.value as PullSource)} aria-label="API">
              {(Object.keys(SOURCE_LABEL) as PullSource[]).map((x) => (
                <option key={x} value={x} disabled={!sources[x]}>
                  {SOURCE_LABEL[x]}
                  {sources[x] ? "" : " (no key)"}
                </option>
              ))}
            </Select>
            {busy ? (
              <Button size="sm" variant="outline" disabled>
                <Loader2 className="animate-spin" aria-hidden />
                {busy}
              </Button>
            ) : estimate ? (
              <ConfirmCost size="sm" label={`Pull links for ${domains.length === 1 ? "it" : `all ${domains.length}`}`} cost={estimate} onConfirm={pullAll} />
            ) : (
              <Button size="sm" variant="outline" onClick={() => void getPrice()}>
                See the price
              </Button>
            )}
          </>
        }
      >
        <span className="font-medium">{domains.length === 1 ? "1 competitor above you has" : `${domains.length} competitors above you have`} no link data yet</span> ({domains.join(", ")}). Pull up to 1,000 links each to compare.
      </Note>
      {note && <Note tone={note.ok ? "good" : "bad"}>{note.text}</Note>}
    </div>
  );
}

/** One line of the comparison: the client, a competitor, or the target the plan aims at. */
type SiteLike = Pick<WitSite, "domain" | "pageDomains" | "siteDomains" | "strongPageDomains" | "dofollowShare" | "perMonth" | "pageMix"> & Partial<Pick<WitSite, "position" | "mapsPosition" | "page" | "hasLinkData">>;
interface SiteData {
  id: string;
  kind: "you" | "competitor" | "target";
  s: SiteLike;
}

const num = (n: number, has: boolean) => (has ? fmtInt(n) : "—");
const hasData = (s: SiteLike) => s.hasLinkData !== false;

/** The ranking page as one truncated line (ResultLink wraps, which a table row cannot hold). */
function PageLink({ url }: { url: string }) {
  const href = safeHref(url);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" title={href} className="block truncate text-[11px] text-primary underline-offset-4 hover:underline" onClick={(e) => e.stopPropagation()}>
      {readableUrl(href)}
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

function SiteCell({ r, mapsChecked }: { r: SiteData; mapsChecked: boolean }) {
  const { s } = r;
  if (r.kind === "target") return <div className="truncate font-medium">Target (the competitors above you)</div>;
  const name = r.kind === "you" ? `You (${s.domain})` : s.domain;
  const line = [
    s.position != null ? `${mapsChecked ? "organic " : ""}#${s.position}` : mapsChecked ? "not in the organic results" : "not in the results",
    ...(mapsChecked ? [s.mapsPosition != null ? `Google Maps #${s.mapsPosition}` : "not on Google Maps"] : []),
    ...(s.hasLinkData === false ? ["no link data"] : []),
  ].join(" · ");
  return (
    <div className="min-w-0">
      <div className={cn("truncate", r.kind === "you" && "font-medium")} title={name}>
        {name}
      </div>
      <div className="truncate text-[11px] text-muted-foreground" title={line}>
        {line}
      </div>
      {s.page && <PageLink url={s.page} />}
    </div>
  );
}

/** The comparison table from 1100 px, cards below. Not sortable: the client stays first and the target last. */
function SitesTable({ rows, mapsChecked }: { rows: SiteData[]; mapsChecked: boolean }) {
  const wide = useMediaQuery(TABLE_MEDIA);
  const bold = (r: SiteData, node: React.ReactNode) => (r.kind === "competitor" ? node : <span className="font-medium">{node}</span>);
  const columns = React.useMemo<ColumnDef<SiteData, unknown>[]>(
    () => [
      {
        id: "site",
        header: "Site",
        size: COL_W.text,
        enableSorting: false,
        accessorFn: (r) => r.s.domain,
        cell: ({ row }) => <SiteCell r={row.original} mapsChecked={mapsChecked} />,
        meta: { label: "Site", sticky: true } satisfies ColumnMetaRL,
      },
      {
        id: "page",
        header: () => <span title="Referring domains linking to the page that ranks (for you: the target page)">To the page</span>,
        size: COL_W.number,
        enableSorting: false,
        accessorFn: (r) => r.s.pageDomains,
        cell: ({ row }) => bold(row.original, num(row.original.s.pageDomains, hasData(row.original.s))),
        meta: { label: "To the page", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "strong",
        header: () => <span title="Of those, Domain Rating 40 or more">Strong</span>,
        size: COL_W.narrow,
        enableSorting: false,
        accessorFn: (r) => r.s.strongPageDomains,
        cell: ({ row }) => bold(row.original, num(row.original.s.strongPageDomains, hasData(row.original.s))),
        meta: { label: "Strong (Domain Rating 40 or more)", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "site-wide",
        header: () => <span title="Referring domains linking anywhere on the site">Whole site</span>,
        size: COL_W.number,
        enableSorting: false,
        accessorFn: (r) => r.s.siteDomains,
        cell: ({ row }) => bold(row.original, num(row.original.s.siteDomains, hasData(row.original.s))),
        meta: { label: "Whole site", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "dofollow",
        header: "Dofollow",
        size: COL_W.number,
        enableSorting: false,
        accessorFn: (r) => r.s.dofollowShare ?? -1,
        cell: ({ row }) => bold(row.original, pct(row.original.s.dofollowShare)),
        meta: { label: "Dofollow", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "pace",
        header: () => <span title="New referring domains a month, last 90 days">New / month</span>,
        size: COL_W.number,
        enableSorting: false,
        accessorFn: (r) => r.s.perMonth,
        cell: ({ row }) => bold(row.original, num(row.original.s.perMonth, hasData(row.original.s))),
        meta: { label: "New / month", align: "right" } satisfies ColumnMetaRL,
      },
      {
        id: "anchors",
        header: "Anchors to the page",
        size: COL_W.text,
        enableSorting: false,
        accessorFn: (r) => topMix(r.s.pageMix),
        cell: ({ row }) => (
          <span className="text-xs text-muted-foreground" title={topMix(row.original.s.pageMix)}>
            {topMix(row.original.s.pageMix)}
          </span>
        ),
        meta: { label: "Anchors to the page" } satisfies ColumnMetaRL,
      },
    ],
    [mapsChecked],
  );
  if (!wide) {
    return (
      <PhoneCards
        rows={rows}
        getId={(r) => r.id}
        title={(r) => <SiteCell r={r} mapsChecked={mapsChecked} />}
        stats={(r) => [
          { label: "To the page", value: num(r.s.pageDomains, hasData(r.s)) },
          { label: "Strong", value: num(r.s.strongPageDomains, hasData(r.s)) },
          { label: "Whole site", value: num(r.s.siteDomains, hasData(r.s)) },
          { label: "Dofollow", value: pct(r.s.dofollowShare) },
          { label: "New / month", value: num(r.s.perMonth, hasData(r.s)) },
          { label: "Anchors to the page", value: topMix(r.s.pageMix) },
        ]}
      />
    );
  }
  return (
    <TableFrame rows={rows.length} density="twoLine">
      <DataTable<SiteData> data={rows} columns={columns} getRowId={(r) => r.id} searchText={(r) => r.s.domain} searchPlaceholder="Filter sites…" exportName="ranklens-what-it-takes" density="twoLine" />
    </TableFrame>
  );
}

/**
 * Choosing the page a keyword should win, right where it's needed: the plan is links TO that page.
 * Offers the client's service pages first, then its crawled site pages; any URL on the site can be typed.
 */
function TargetPagePicker({ project, keyword, onSaved }: { project: Project; keyword: TrackedKeyword; onSaved: (url: string) => void }) {
  const pages = useLiveQuery(async () => {
    const [services, site] = await Promise.all([db.servicePage.where("projectId").equals(project.id).toArray(), db.sitePage.where("projectId").equals(project.id).toArray()]);
    const out = new Map<string, string>();
    for (const sp of services) if (sp.url) out.set(sp.url, sp.name);
    for (const p of site) if (!out.has(p.url)) out.set(p.url, "");
    return [...out];
  }, [project.id]);
  const [value, setValue] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const own = projectDomain(project);

  async function save() {
    setError(null);
    let url = value.trim();
    if (url.startsWith("/") && own) url = `https://${own}${url}`;
    let host = "";
    try {
      host = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return setError("Enter the page's full address, or a path like /auto-detailing/.");
    }
    if (own && host !== own.replace(/^www\./, "")) return setError(`That page isn't on ${own}.`);
    try {
      await db.trackedKeyword.update(keyword.id, { pageUrl: url, updatedAt: Date.now() });
      onSaved(url);
    } catch {
      setError("Couldn't save the target page. Try again.");
    }
  }

  const listId = `wit-pages-${keyword.id}`;
  return (
    <div className="space-y-2">
      <p>
        <span className="font-medium">First, choose the page that should rank for "{keyword.query}".</span> The links in this plan point at it.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Input list={listId} value={value} onChange={(e) => setValue(e.target.value)} placeholder="Pick a page or type its address" className="min-w-[12rem] flex-1" aria-label="Target page" />
        <datalist id={listId}>
          {(pages ?? []).map(([url, name]) => (
            <option key={url} value={url}>
              {name}
            </option>
          ))}
        </datalist>
        <Button onClick={() => void save()} disabled={!value.trim()}>
          Save target page
        </Button>
      </div>
      {error && <Note tone="bad">{error}</Note>}
    </div>
  );
}

export function WhatItTakesPanel({ project, keyword, check }: { project: Project; keyword: TrackedKeyword; check: MarketCheck | null }) {
  const tracking = useTrackingLock(project.id);
  const ourLinks = useReportLinks(project.id);
  const { classify: ourClassify, ready } = useClassifier(project.id);
  const [domains, setDomains] = React.useState<CompetitorDomain[] | null>(null);
  const spamOf = useCompetitorSpam(project.id, domains);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<Result | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [added, setAdded] = React.useState<number | null>(null);
  const [pending, setPending] = React.useState(false);
  // The keyword's latest map pack check, when the map pack is tracked: map positions count too.
  const [mapsCheck, setMapsCheck] = React.useState<MarketCheck | null>(null);
  // A target page chosen here, before the keyword row comes back from the database.
  const [chosenPage, setChosenPage] = React.useState<string | null>(null);
  const targetPage = keyword.pageUrl ?? chosenPage;
  // Where the numbers came from and when: the SERP check, the map pack check, and each competitor's link import.
  const [sources, setSources] = React.useState<{ checkedAt: number; mapsAt: number | null; links: string[] } | null>(null);
  const chosenKey = (keyword.competitors ?? []).map((c) => c.domain).sort().join(",");

  // A result belongs to one keyword, one check and one set of chosen competitors: change any and it is stale (it used to
  // stay on screen with no way to work it out again).
  React.useEffect(() => {
    setResult(null);
    setSources(null);
    setAdded(null);
    setError(null);
    setChosenPage(null);
  }, [keyword.id, check?.id, chosenKey]);

  // Step 1: read the competitors' link data (the spam rule needs it too).
  async function start() {
    setBusy(true);
    setError(null);
    try {
      const maps = await latestMapsChecks(project.id, 20).catch(() => [] as MarketCheck[]);
      setMapsCheck(maps.filter((c) => c.keyword === rosterKey(keyword.query)).sort((a, b) => b.checkedAt - a.checkedAt)[0] ?? null);
      setDomains(await competitorDomains(project.id));
      setPending(true);
    } catch {
      setError("Couldn't read the competitors' links. Try again.");
      setBusy(false);
    }
  }

  // Step 2, once the spam rule has run on that data: work it out.
  React.useEffect(() => {
    if (!pending || !domains || !ourLinks || !ready || !check) return;
    setPending(false);
    void (async () => {
      try {
        const own = projectDomain(project) ?? "";
        const summaries = await competitorSummaries(project.id);
        const withData = new Set(summaries.map((s) => s.competitor));
        const chosen = (keyword.competitors ?? []).map((c) => c.domain);
        const competitors = [];
        for (const d of chosen) {
          const raw = withData.has(d) ? await competitorLinks(project.id, d) : [];
          competitors.push({
            domain: d,
            position: positionOf(check.items, d),
            mapsPosition: mapsCheck ? mapsPositionOf(mapsCheck.items, d) : null,
            page: rankingUrl(check, d),
            hasLinkData: withData.has(d),
            classify: competitorClassifier(d, ourClassify),
            links: raw.filter((l) => !spamOf.has(l.sourceDomain)).map((l) => ({ sourceDomain: l.sourceDomain, targetUrl: l.targetUrl, anchor: l.anchor, nofollow: l.nofollow, firstSeen: l.firstSeen, dr: l.dr })),
          });
        }
        const clientLinks = ourLinks
          .filter((l) => !l.quarantined)
          .map((l) => ({ sourceDomain: l.sourceDomainKey, targetUrl: l.targetDisplayUrl ?? (l.targetUrlKey ? `https://${l.targetUrlKey}` : null), anchor: l.anchor, nofollow: l.nofollow, firstSeen: l.firstSeen ?? null, dr: l.domainRating ?? null }));
        setSources({
          checkedAt: check.checkedAt,
          mapsAt: mapsCheck?.checkedAt ?? null,
          links: summaries
            .filter((x) => chosen.includes(x.competitor))
            .map((x) => `${x.competitor}: ${[...new Set(x.imports.map((i) => i.tool))].join("+")}${x.imports[0]?.asOf ? `, as of ${x.imports[0].asOf}` : ""}`),
        });
        setResult(
          whatItTakes({
            keyword: keyword.query,
            today: new Date().toISOString().slice(0, 10),
            mapsChecked: !!mapsCheck,
            client: { domain: own, position: own ? positionOf(check.items, own) : null, mapsPosition: mapsCheck && own ? mapsPositionOf(mapsCheck.items, own, [project.name]) : null, page: targetPage ?? (own ? rankingUrl(check, own) : null), hasLinkData: true, classify: ourClassify, links: clientLinks },
            competitors,
          }),
        );
      } catch {
        setError("Couldn't work it out. Try again.");
      } finally {
        setBusy(false);
      }
    })();
  }, [pending, domains, ourLinks, ready, check, mapsCheck, spamOf, keyword, project, ourClassify, targetPage]);

  async function addToPlan() {
    if (!result) return;
    const target = targetPage;
    if (!target) return setError("Choose the target page first.");
    setError(null);
    try {
      let n = 0;
      for (const [i, p] of result.plan.entries()) {
        await addLinkPlanItem({ projectId: project.id, month: p.month, pointsTo: "website", targetPage: target, anchorType: p.anchorType, ...(p.vendorDomain ? { vendorDomain: p.vendorDomain } : {}), notes: `What it takes — ${p.why}`, dedupeKey: `wit|${keyword.id}|${i}` });
        n++;
      }
      setAdded(n);
    } catch (e) {
      setError(e instanceof Error && /^Tracking isn't ready/.test(e.message) ? e.message : "Couldn't add them to the Link Plan. Try again.");
    }
  }

  if (!check) return <p className="text-xs text-muted-foreground">Needs a SERP check of this keyword first.</p>;
  if (!(keyword.competitors ?? []).length) return <p className="text-xs text-muted-foreground">Choose competitors above first.</p>;
  if (!result)
    return (
      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">Compares this keyword's target page with the chosen competitors that rank above it (real links only, spam left out), and works out the links that would close the gap.</p>
        <Button size="sm" variant="outline" onClick={() => void start()} disabled={busy}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}Work it out
        </Button>
        {error && <Note tone="bad">{error}</Note>}
      </div>
    );

  const r = result;
  const mapsChecked = !!r.mapPack;
  const missing = r.competitors
    .filter((c) => !c.hasLinkData && ((c.position != null && (r.client.position == null || c.position < r.client.position)) || (mapsChecked && c.mapsPosition != null && (r.client.mapsPosition == null || c.mapsPosition < r.client.mapsPosition))))
    .map((c) => c.domain);
  const siteRows: SiteData[] = [
    { id: "you", kind: "you", s: r.client },
    ...r.competitors.map((c): SiteData => ({ id: c.domain, kind: "competitor", s: c })),
    ...(r.target ? [{ id: "target", kind: "target", s: { domain: "", ...r.target, pageMix: r.target.mix } } as SiteData] : []),
  ];
  return (
    <div className="space-y-3 text-sm">
      <SitesTable rows={siteRows} mapsChecked={mapsChecked} />
      {r.basis.length > 0 && <p className="text-xs text-muted-foreground">Worked out from {r.basis.join(", ")}: {r.basis.length === 1 ? "the chosen competitor ranking above you that has" : "the chosen competitors ranking above you that have"} link data.</p>}

      {missing.length > 0 && <PullMissing projectId={project.id} domains={missing} onPulled={() => void start()} />}

      {r.need && r.need.pageDomains > 0 && (
        <div className="space-y-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
          <p>
            <span className="font-medium">About {fmtInt(r.need.pageDomains)} more sites linking to your page</span> — {r.need.perMonth} a month for {r.need.months} month{r.need.months === 1 ? "" : "s"}.
          </p>
          <p>
            Anchors for them:{" "}
            {Object.entries(r.anchorPlan)
              .filter(([, n]) => n)
              .map(([t, n]) => `${n} ${ANCHOR_LABEL[t]}`)
              .join(" · ")}
            . Exact-match anchors are kept within the Link Plan's limit.
          </p>
          {r.anchorIdeas.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span>Keyword anchors that worked for them:</span>
              {r.anchorIdeas.map((i) => (
                <Chip key={i.anchor} variant="tag">
                  {i.anchor} ({i.sites})
                </Chip>
              ))}
            </div>
          )}
          {!targetPage ? (
            <TargetPagePicker
              project={project}
              keyword={keyword}
              onSaved={(url) => {
                setChosenPage(url);
                void start();
              }}
            />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => void addToPlan()} disabled={added !== null || tracking.locked} title={tracking.locked ? "Tracking isn't ready for this client yet: finish its setup first (Client → Setup)." : undefined}>
                {added !== null ? `Added ${added} to Link Plan` : `Add ${r.plan.length} to Link Plan`}
              </Button>
              <span className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">Planned items for {targetPage}, with the reason in their notes and the site to ask first. Adding again adds nothing.</span>
            </div>
          )}
          {error && <Note tone="bad">{error}</Note>}
        </div>
      )}

      {r.sitesFirst.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-sm font-semibold">Sites first</h4>
          <ul className="space-y-1">
            {r.sitesFirst.map((s) => (
              <li key={s.domain} className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">{s.domain}</span>
                <span className="text-xs text-muted-foreground">
                  {s.dr != null ? `Domain Rating ${s.dr} · ` : ""}links to {s.linksTo.join(", ")}
                  {s.toRankingPage ? " (the ranking page)" : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {r.notes.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
          {r.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      <div>
        <OpenInBacklinks competitors={(keyword.competitors ?? []).map((c) => c.domain)} />
      </div>
      {sources && (
        <p className="text-xs text-muted-foreground">
          Source: SERP check of {fmtDateTime(sources.checkedAt)}
          {sources.mapsAt ? `, Google Maps check of ${fmtDateTime(sources.mapsAt)}` : ""}
          {sources.links.length ? `. Links: ${sources.links.join("; ")}` : ""}.
        </p>
      )}
      <p className="text-xs text-muted-foreground">Indicative: links are one input. The page itself, Google Maps and reviews matter too.</p>
    </div>
  );
}
