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
import { positionOf } from "@/lib/rank/competitors";
import { projectDomain } from "@/lib/projectDomain";
import { useClassifier, useReportLinks } from "@/views/backlinks/Anchors";
import { ResultLink } from "@/components/ResultLink";
import { Button } from "@/components/ui/button";
import { cn, fmtInt } from "@/lib/utils";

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

const SOURCE_LABEL: Record<PullSource, string> = { dataforseo: "DataForSEO", ahrefs: "Ahrefs", semrush: "Semrush" };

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
    void pullSources().then(
      (s) => {
        setSources(s);
        setSource((["dataforseo", "ahrefs", "semrush"] as const).find((x) => s[x]) ?? null);
      },
      () => setSources(null),
    );
  }, []);
  React.useEffect(() => setEstimate(null), [source, domains.join(",")]);
  if (!sources) return null;
  if (!source) return <p className="text-muted-foreground">No backlink API key saved yet (Imports → API connections), so their links can only be imported from an export.</p>;

  async function go() {
    if (!source) return;
    setNote(null);
    try {
      if (!estimate) {
        setBusy("Estimating…");
        const all = await Promise.all(domains.map((d) => pullEstimate(projectId, d, source, false, 1000)));
        const usd = all.reduce((n, e) => n + (e.dataforseoUsd ?? 0), 0);
        const units = all.reduce((n, e) => n + (e.ahrefsUnits ?? e.semrushUnits ?? 0), 0);
        setEstimate(source === "dataforseo" ? `up to $${usd.toFixed(2)}` : `up to ${fmtInt(units)} ${SOURCE_LABEL[source]} units`);
        return;
      }
      const done: string[] = [];
      const failed: string[] = [];
      for (const [i, d] of domains.entries()) {
        setBusy(`Pulling ${d} (${i + 1} of ${domains.length})…`);
        try {
          const r = await pullNow(projectId, d, source, false, 1000);
          if (r.ok) done.push(`${d} ${fmtInt(r.rows ?? 0)}`);
          else failed.push(`${d}: ${r.stopped ?? r.message ?? "refused"}`);
        } catch (e) {
          failed.push(`${d}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      setEstimate(null);
      setNote({ ok: !failed.length, text: [done.length ? `Pulled links: ${done.join(", ")}.` : "", failed.length ? `Not pulled: ${failed.join("; ")}.` : ""].filter(Boolean).join(" ") });
      if (done.length) onPulled();
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-1.5 rounded-md border border-amber-300/60 bg-amber-50/60 p-3 dark:border-amber-800/60 dark:bg-amber-950/20">
      <p>
        <strong>{domains.length === 1 ? "1 competitor above you has" : `${domains.length} competitors above you have`} no link data yet</strong> ({domains.join(", ")}). Pull up to 1,000 links each to compare.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select value={source} onChange={(e) => setSource(e.target.value as PullSource)} className="h-8 min-w-0 max-w-full rounded-md border bg-background px-2" aria-label="API">
          {(Object.keys(SOURCE_LABEL) as PullSource[]).map((x) => (
            <option key={x} value={x} disabled={!sources[x]}>
              {SOURCE_LABEL[x]}
              {sources[x] ? "" : " (no key)"}
            </option>
          ))}
        </select>
        <Button size="sm" variant={estimate ? "default" : "outline"} onClick={() => void go()} disabled={!!busy}>
          {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
          {busy ?? (estimate ? `Yes, pull ${domains.length} (${estimate})` : `Estimate pulling ${domains.length === 1 ? "it" : `all ${domains.length}`}`)}
        </Button>
        {estimate && !busy && (
          <Button size="sm" variant="ghost" onClick={() => setEstimate(null)}>
            Cancel
          </Button>
        )}
      </div>
      {note && <p className={note.ok ? "text-emerald-700 dark:text-emerald-300" : "text-rose-600"}>{note.text}</p>}
    </div>
  );
}

function SiteRow({ s, you, target, mapsChecked }: { s: WitSite | { domain: string; pageDomains: number; strongPageDomains: number; siteDomains: number; dofollowShare: number | null; perMonth: number; pageMix: Mix | null; position?: number | null; mapsPosition?: number | null; page?: string | null; hasLinkData?: boolean }; you?: boolean; target?: boolean; mapsChecked?: boolean }) {
  const has = !("hasLinkData" in s) || s.hasLinkData !== false;
  return (
    <tr className={cn("border-t align-top", you && "bg-emerald-50/50 dark:bg-emerald-950/20", target && "bg-muted/50 font-medium")}>
      <td className="px-2 py-1.5">
        <div className="[overflow-wrap:anywhere]">{target ? "Target (the competitors above you)" : you ? `You (${s.domain})` : s.domain}</div>
        {!target && (
          <div className="text-[10px] text-muted-foreground">
            {"position" in s && s.position != null ? `${mapsChecked ? "organic " : ""}#${s.position}` : mapsChecked ? "not in the organic results" : "not in the results"}
            {mapsChecked ? ` · ${"mapsPosition" in s && s.mapsPosition != null ? `Google Maps #${s.mapsPosition}` : "not on Google Maps"}` : ""}
            {"hasLinkData" in s && s.hasLinkData === false ? " · no link data" : ""}
          </div>
        )}
        {!target && "page" in s && s.page && <ResultLink url={s.page} className="text-[10px]" />}
      </td>
      <td className="px-2 py-1.5 text-right tabular-nums">{num(s.pageDomains, has)}</td>
      <td className="px-2 py-1.5 text-right tabular-nums">{num(s.strongPageDomains, has)}</td>
      <td className="px-2 py-1.5 text-right tabular-nums">{num(s.siteDomains, has)}</td>
      <td className="px-2 py-1.5 text-right tabular-nums">{pct(s.dofollowShare)}</td>
      <td className="px-2 py-1.5 text-right tabular-nums">{num(s.perMonth, has)}</td>
      <td className="px-2 py-1.5 text-[11px] text-muted-foreground">{topMix(s.pageMix)}</td>
    </tr>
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
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const listId = `wit-pages-${keyword.id}`;
  return (
    <div className="space-y-1.5">
      <p>
        <strong>First, choose the page that should rank for "{keyword.query}".</strong> The links in this plan point at it.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input list={listId} value={value} onChange={(e) => setValue(e.target.value)} placeholder="Pick a page or type its address" className="h-8 min-w-0 flex-1 rounded-md border bg-background px-2" aria-label="Target page" />
        <datalist id={listId}>
          {(pages ?? []).map(([url, name]) => (
            <option key={url} value={url}>
              {name}
            </option>
          ))}
        </datalist>
        <Button size="sm" onClick={() => void save()} disabled={!value.trim()}>
          Save target page
        </Button>
      </div>
      {error && <p className="text-rose-600">{error}</p>}
    </div>
  );
}

const num = (n: number, has: boolean) => (has ? fmtInt(n) : "—");

export function WhatItTakesPanel({ project, keyword, check }: { project: Project; keyword: TrackedKeyword; check: MarketCheck | null }) {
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
  // Where the numbers came from and when: the Google check, the map pack check, and each competitor's link import.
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
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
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
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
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
        await addLinkPlanItem({ projectId: project.id, month: p.month, targetPage: target, anchorType: p.anchorType, ...(p.vendorDomain ? { vendorDomain: p.vendorDomain } : {}), notes: `What it takes — ${p.why}`, dedupeKey: `wit|${keyword.id}|${i}` });
        n++;
      }
      setAdded(n);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  if (!check) return <p className="text-xs text-muted-foreground">Needs a Google check of this keyword first.</p>;
  if (!(keyword.competitors ?? []).length) return <p className="text-xs text-muted-foreground">Choose competitors above first.</p>;
  if (!result)
    return (
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">Compares this keyword's target page with the chosen competitors that rank above it (real links only, spam left out), and works out the links that would close the gap.</p>
        <Button size="sm" variant="outline" onClick={() => void start()} disabled={busy}>
          {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Work it out
        </Button>
        {error && <p className="text-xs text-rose-600">{error}</p>}
      </div>
    );

  const r = result;
  const mapsChecked = !!r.mapPack;
  const missing = r.competitors
    .filter((c) => !c.hasLinkData && ((c.position != null && (r.client.position == null || c.position < r.client.position)) || (mapsChecked && c.mapsPosition != null && (r.client.mapsPosition == null || c.mapsPosition < r.client.mapsPosition))))
    .map((c) => c.domain);
  return (
    <div className="space-y-3 text-xs">
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full min-w-[38rem]">
          <thead className="bg-muted/40 text-muted-foreground">
            <tr>
              <th className="px-2 py-1.5 text-left font-medium">Site</th>
              <th className="px-2 py-1.5 text-right font-medium" title="Referring domains linking to the page that ranks (for you: the target page)">To the page</th>
              <th className="px-2 py-1.5 text-right font-medium" title="Of those, DR 40 or more">Strong</th>
              <th className="px-2 py-1.5 text-right font-medium" title="Referring domains linking anywhere on the site">Whole site</th>
              <th className="px-2 py-1.5 text-right font-medium">Dofollow</th>
              <th className="px-2 py-1.5 text-right font-medium" title="New referring domains a month, last 90 days">New / month</th>
              <th className="px-2 py-1.5 text-left font-medium">Anchors to the page</th>
            </tr>
          </thead>
          <tbody>
            <SiteRow s={r.client} you mapsChecked={mapsChecked} />
            {r.competitors.map((c) => (
              <SiteRow key={c.domain} s={c} mapsChecked={mapsChecked} />
            ))}
            {r.target && <SiteRow target s={{ domain: "", ...r.target, pageMix: r.target.mix }} />}
          </tbody>
        </table>
      </div>
      {r.basis.length > 0 && <p className="text-muted-foreground">Worked out from {r.basis.join(", ")}: {r.basis.length === 1 ? "the chosen competitor ranking above you that has" : "the chosen competitors ranking above you that have"} link data.</p>}

      {missing.length > 0 && <PullMissing projectId={project.id} domains={missing} onPulled={() => void start()} />}

      {r.need && r.need.pageDomains > 0 && (
        <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-3">
          <p className="text-sm">
            <strong>About {fmtInt(r.need.pageDomains)} more sites linking to your page</strong> — {r.need.perMonth} a month for {r.need.months} month{r.need.months === 1 ? "" : "s"}.
          </p>
          <p>
            Anchors for them:{" "}
            {Object.entries(r.anchorPlan)
              .filter(([, n]) => n)
              .map(([t, n]) => `${n} ${ANCHOR_LABEL[t]}`)
              .join(" · ")}
            . Exact match stays within the Link Plan's rule (20% of the page's linking sites from 5 of them; below that, one a month).
          </p>
          {r.anchorIdeas.length > 0 && (
            <p>
              Keyword anchors that worked for them:{" "}
              {r.anchorIdeas.map((i) => (
                <span key={i.anchor} className="mr-1.5 inline-block rounded bg-background px-1.5 py-0.5">
                  {i.anchor} <span className="text-muted-foreground">({i.sites})</span>
                </span>
              ))}
            </p>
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
            <Button size="sm" onClick={() => void addToPlan()} disabled={added !== null}>
              {added !== null ? `Added ${added} to Link Plan` : `Add ${r.plan.length} to Link Plan`}
            </Button>
            <span className="text-muted-foreground">Planned items for {targetPage}, with the reason in their notes and the site to ask first. Adding again adds nothing.</span>
          </div>
          )}
          {error && <p className="text-rose-600">{error}</p>}
        </div>
      )}

      {r.sitesFirst.length > 0 && (
        <div className="space-y-1">
          <h5 className="font-medium">Sites first</h5>
          <ul className="space-y-0.5">
            {r.sitesFirst.map((s) => (
              <li key={s.domain} className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">{s.domain}</span>
                <span className="text-muted-foreground">
                  {s.dr != null ? `DR ${s.dr} · ` : ""}links to {s.linksTo.join(", ")}
                  {s.toRankingPage ? " (the ranking page)" : ""}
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
      {sources && (
        <p className="text-[11px] text-muted-foreground">
          Source: Google check of {new Date(sources.checkedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
          {sources.mapsAt ? `, map pack check of ${new Date(sources.mapsAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : ""}
          {sources.links.length ? `. Links: ${sources.links.join("; ")}` : ""}.
        </p>
      )}
      <p className="text-[11px] text-muted-foreground">Indicative: links are one input. The page itself, the map pack and reviews matter too.</p>
    </div>
  );
}
