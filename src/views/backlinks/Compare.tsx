// ---------------------------------------------------------------------------
// Backlinks → Compare: this client's links against its competitors'
// (docs/COMPETITOR-PLAN.md, Phase 2).
//
// One row per site: referring domains, links, dofollow share and the anchor
// mix, every site's anchors classified by the SAME rules as the Anchors tab
// (this client's keywords; "branded" is each site's own name). Then the link
// gap: sites that link to two or more competitors and not to this client —
// the outreach and paid-PR shortlist, each one click from a Link Plan item.
//
// Competitors' links come from the server's market store (imported from
// Ahrefs / Semrush / Mangools exports with "Whose links are these?"), never
// from this client's own tables. Reads only, except "Plan a link".
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Loader2 } from "lucide-react";
import { db } from "@/lib/db";
import { ANCHOR_TYPES, makeAnchorClassifier, type AnchorType } from "@/lib/backlinks/anchors";
import { competitorDomains, competitorLinks, competitorSummaries, linkGap, pullEstimate, pullNow, pullSources, type CompetitorDomain, type CompetitorSummary, type PullEstimate, type PullSource } from "@/lib/market/backlinks";
import { addLinkPlanItem } from "@/lib/linkplan/store";
import { SPAM_REASON_LABEL, buildSpamContext, competitorSpamReason, type CompetitorSpamReason } from "@/lib/market/spam";
import { clearDomainFlag, domainFlagMap, setDomainFlag } from "@/lib/backlinks/quarantine";
import { verdictMap } from "@/lib/backlinks/verdict";
import type { CompetitorLink } from "@/lib/market/backlinks";
import { injectedDomains, type InjectedDomain } from "@/lib/backlinks/injected";
import { liveStatus } from "@/lib/gsc/live";
import { DEFAULT_PULL_SCHEDULE, competitorsToPull, monthlyPullCost, normalizePullSchedule, type CompetitorPullSchedule } from "@/lib/market/pullSchedule";
import type { Project } from "@/lib/db";
import { projectDomain } from "@/lib/projectDomain";
import { useDomainEntities } from "@/lib/useBacklinks";
import { Button } from "@/components/ui/button";
import { cn, fmtInt } from "@/lib/utils";
import { TYPE_COLOR, useClassifier, useReportLinks } from "./Anchors";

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

const emptyMix = (): Mix => ({ branded: 0, naked: 0, exact: 0, partial: 0, generic: 0, empty: 0, other: 0 });

/** "naplesautoarmour.com" → matches "naples auto armour", "NaplesAutoArmour", the domain itself. */
function brandOf(domain: string) {
  const label = domain.replace(/^www\./, "").split(".")[0].replace(/[^a-z0-9]/gi, "").toLowerCase();
  return (text: string) => {
    const t = text.toLowerCase();
    return t.includes(domain) || (label.length >= 4 && t.replace(/[^a-z0-9]/g, "").includes(label));
  };
}

function MixBar({ mix }: { mix: Mix | null }) {
  if (!mix) return <span className="text-[11px] text-muted-foreground">—</span>;
  const total = Object.values(mix).reduce((a, b) => a + b, 0);
  if (!total) return <span className="text-[11px] text-muted-foreground">no anchors</span>;
  return (
    <div className="space-y-1">
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted" role="img" aria-label={ANCHOR_TYPES.map((t) => `${t.label} ${Math.round((mix[t.type] / total) * 100)}%`).join(", ")}>
        {ANCHOR_TYPES.map((t) => (mix[t.type] ? <div key={t.type} className={TYPE_COLOR[t.type]} style={{ width: `${(mix[t.type] / total) * 100}%` }} title={`${t.label}: ${Math.round((mix[t.type] / total) * 100)}%`} /> : null))}
      </div>
      <div className="flex flex-wrap gap-x-2 text-[10px] text-muted-foreground">
        {ANCHOR_TYPES.filter((t) => mix[t.type] / total >= 0.05).map((t) => (
          <span key={t.type}>
            {t.label} {Math.round((mix[t.type] / total) * 100)}%
          </span>
        ))}
      </div>
    </div>
  );
}

const SOURCE_LABEL: Record<PullSource, string> = { dataforseo: "DataForSEO", ahrefs: "Ahrefs", semrush: "Semrush" };

/**
 * Pull one competitor's backlinks from an API (Phase 3). The estimate shows first; a second click spends,
 * inside the server's daily ceiling. A source without a key on the server is listed and disabled.
 */
function PullPanel({ projectId, competitors, onPulled }: { projectId: string; competitors: string[]; onPulled: () => void }) {
  const [sources, setSources] = React.useState<Record<PullSource, boolean> | null>(null);
  const [competitor, setCompetitor] = React.useState(competitors[0] ?? "");
  const [source, setSource] = React.useState<PullSource>("dataforseo");
  const [perDomain, setPerDomain] = React.useState(false);
  const [limit, setLimit] = React.useState(1000);
  const [estimate, setEstimate] = React.useState<PullEstimate | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState<{ ok: boolean; text: string } | null>(null);
  React.useEffect(() => {
    void pullSources().then(setSources, () => setSources(null));
  }, []);
  React.useEffect(() => {
    if (!competitor && competitors[0]) setCompetitor(competitors[0]);
  }, [competitors, competitor]);
  React.useEffect(() => setEstimate(null), [competitor, source, perDomain, limit]);

  async function go() {
    setNote(null);
    setBusy(true);
    try {
      if (!estimate) {
        setEstimate(await pullEstimate(projectId, competitor, source, perDomain, limit));
        return;
      }
      const r = await pullNow(projectId, competitor, source, perDomain, limit);
      setEstimate(null);
      if (!r.ok) setNote({ ok: false, text: `Not pulled: ${r.stopped ?? r.message ?? "refused"}.` });
      else {
        const spent = r.spent?.dataforseoUsd != null ? `$${r.spent.dataforseoUsd.toFixed(3)}` : r.spent?.ahrefsUnits != null ? `${r.spent.ahrefsUnits} Ahrefs units` : r.spent?.semrushUnits != null ? `${r.spent.semrushUnits} Semrush units` : "cost not reported";
        const of = r.total != null ? ` of ${fmtInt(r.total)} it knows about` : r.pageCap ? `, ${fmtInt(r.pageCap)} a request on this plan, fetched page by page` : "";
        setNote({ ok: true, text: `${fmtInt(r.rows ?? 0)} ${r.report === "refdomains" ? "referring domains" : "links"} from ${SOURCE_LABEL[source]} for ${competitor} (${spent}${of}).${r.stopped ? ` Stopped early: ${r.stopped}.` : ""}` });
        onPulled();
      }
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  }

  if (!competitors.length) return <p className="text-xs text-muted-foreground">Choose competitors first (Rank Tracker → a keyword's Competitors, or import one here) to pull their links from an API.</p>;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-medium">Pull from an API:</span>
        <select value={competitor} onChange={(e) => setCompetitor(e.target.value)} className="h-8 min-w-0 max-w-[14rem] rounded-md border bg-background px-2" aria-label="Competitor to pull">
          {competitors.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        <select value={source} onChange={(e) => setSource(e.target.value as PullSource)} className="h-8 min-w-0 max-w-full rounded-md border bg-background px-2" aria-label="API">
          {(Object.keys(SOURCE_LABEL) as PullSource[]).map((s) => (
            <option key={s} value={s} disabled={sources ? !sources[s] : false}>
              {SOURCE_LABEL[s]}
              {sources && !sources[s] ? " (no key yet: Imports → API connections)" : ""}
            </option>
          ))}
        </select>
        <select value={limit} onChange={(e) => setLimit(Number(e.target.value))} className="h-8 rounded-md border bg-background px-2" aria-label="Rows">
          {[250, 1000, 2500, 5000, 10000, 20000].map((n) => (
            <option key={n} value={n}>
              up to {fmtInt(n)} rows
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={perDomain} onChange={(e) => setPerDomain(e.target.checked)} className="h-4 w-4" />
          one per referring domain
        </label>
        <Button size="sm" variant={estimate ? "default" : "outline"} onClick={() => void go()} disabled={busy || !competitor || (sources ? !sources[source] : false)}>
          {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
          {estimate ? `Yes, pull (${estimate.label})` : "Estimate"}
        </Button>
        {estimate && (
          <Button size="sm" variant="ghost" onClick={() => setEstimate(null)}>
            Cancel
          </Button>
        )}
      </div>
      {note && <p className={cn("text-xs", note.ok ? "text-emerald-700 dark:text-emerald-300" : "text-rose-600")}>{note.text}</p>}
    </div>
  );
}

/**
 * Keep competitors fresh: a monthly re-pull of the competitors chosen on this client's active keywords
 * (lib/market/pullSchedule.ts), run by the server inside the daily spend limit. Off until switched on;
 * switching on shows the most a month can cost and takes a second click.
 */
function AutoPulls({ project }: { project: Project }) {
  const keywords = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(project.id).toArray(), [project.id]);
  const saved = project.competitorPulls ?? DEFAULT_PULL_SCHEDULE;
  const [draft, setDraft] = React.useState<CompetitorPullSchedule>(saved);
  const [confirming, setConfirming] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const savedKey = JSON.stringify(project.competitorPulls ?? null);
  React.useEffect(() => {
    setDraft(project.competitorPulls ?? DEFAULT_PULL_SCHEDULE);
    setConfirming(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);
  if (!keywords) return null;
  const competitors = competitorsToPull(project.id, keywords);
  const cost = monthlyPullCost({ ...draft, cadence: "monthly" }, competitors.length);
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const turningOn = draft.cadence === "monthly" && (saved.cadence !== "monthly" || changed);

  async function save() {
    setError(null);
    if (turningOn && !confirming) return setConfirming(true);
    try {
      await db.project.update(project.id, { competitorPulls: normalizePullSchedule(draft), updatedAt: Date.now() });
      setConfirming(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="space-y-1.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Keep competitors fresh:</span>
        <select value={draft.cadence} onChange={(e) => (setDraft((d) => ({ ...d, cadence: e.target.value as "off" | "monthly" })), setConfirming(false))} className="h-8 rounded-md border bg-background px-2" aria-label="Automatic pulls">
          <option value="off">Off</option>
          <option value="monthly">Monthly</option>
        </select>
        {draft.cadence === "monthly" && (
          <>
            <select value={draft.source} onChange={(e) => (setDraft((d) => ({ ...d, source: e.target.value as CompetitorPullSchedule["source"] })), setConfirming(false))} className="h-8 min-w-0 max-w-full rounded-md border bg-background px-2" aria-label="API for automatic pulls">
              {(Object.keys(SOURCE_LABEL) as PullSource[]).map((x) => (
                <option key={x} value={x}>
                  {SOURCE_LABEL[x]}
                </option>
              ))}
            </select>
            <select value={draft.limit} onChange={(e) => (setDraft((d) => ({ ...d, limit: Number(e.target.value) })), setConfirming(false))} className="h-8 rounded-md border bg-background px-2" aria-label="Rows per competitor">
              {[250, 1000, 2500, 5000].map((n) => (
                <option key={n} value={n}>
                  up to {fmtInt(n)} rows each
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1">
              <input type="checkbox" className="h-4 w-4" checked={draft.perDomain} onChange={(e) => (setDraft((d) => ({ ...d, perDomain: e.target.checked })), setConfirming(false))} />
              one per referring domain
            </label>
          </>
        )}
        {changed && (
          <Button size="sm" variant={confirming ? "default" : "outline"} onClick={() => void save()}>
            {confirming ? `Yes, ${cost.label}` : "Save"}
          </Button>
        )}
        {confirming && (
          <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        )}
      </div>
      <p className="text-muted-foreground">
        {draft.cadence === "monthly"
          ? `Once a month the server re-pulls the ${competitors.length} competitor${competitors.length === 1 ? "" : "s"} chosen on this client's keywords (${cost.label}), inside the daily spend limit.`
          : `Off. Switch on to re-pull the ${competitors.length} competitor${competitors.length === 1 ? "" : "s"} chosen on this client's keywords once a month.`}
        {!competitors.length ? " Choose competitors in Rank Tracker → a keyword's Competitors first." : ""}
      </p>
      {error && <p className="text-rose-600">{error}</p>}
    </div>
  );
}

/** The client's home page as a URL: the site field is sometimes saved without https:// ("acme.com"). */
function homePage(client: string | undefined, own: string | undefined): string {
  const raw = (client || own || "").trim();
  if (!raw) return "";
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw.replace(/^\/+/, "")}${raw.includes("/") ? "" : "/"}`;
}

export function Compare({ projectId }: { projectId: string }) {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const ourLinks = useReportLinks(projectId);
  const ourDomains = useDomainEntities(projectId);
  const { classify: ourClassify, ready } = useClassifier(projectId);
  const [summaries, setSummaries] = React.useState<CompetitorSummary[] | null>(null);
  const [domains, setDomains] = React.useState<CompetitorDomain[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [min, setMin] = React.useState(2);
  const [planned, setPlanned] = React.useState<Set<string>>(new Set());
  const [reload, setReload] = React.useState(0);
  const [compLinks, setCompLinks] = React.useState<Map<string, CompetitorLink[]>>(new Map());
  // Spam is hidden unless asked for: the same flags, verdicts and Ahrefs marks the client's own links use,
  // plus the competitor data's own spam signals (lib/market/spam.ts).
  const [hideSpam, setHideSpam] = React.useState(true);
  const flags = useLiveQuery(() => domainFlagMap(), []);
  const domainVerdicts = useLiveQuery(() => verdictMap(projectId, "domain"), [projectId]);
  // Links to pages this client's site doesn't have (lib/backlinks/injected.ts): every page Search Console has
  // ever shown, plus its service pages and crawled site pages, is a page it has.
  const servicePages = useLiveQuery(() => db.servicePage.where("projectId").equals(projectId).toArray(), [projectId]);
  const sitePages = useLiveQuery(() => db.sitePage.where("projectId").equals(projectId).toArray(), [projectId]);
  const [gscPages, setGscPages] = React.useState<string[] | null>(null);
  const [marking, setMarking] = React.useState(false);
  const [showInjected, setShowInjected] = React.useState(false);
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
      (e) => live && (setError(e instanceof Error ? e.message : String(e)), setSummaries([]), setDomains([])),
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
  const spamOf = React.useMemo(() => {
    const out = new Map<string, CompetitorSpamReason>();
    if (!domains) return out;
    const ctx = buildSpamContext(domains, {
      flags: new Map([...(flags ?? new Map()).entries()].map(([k, v]) => [k, v.flag])),
      toxic: [...(domainVerdicts ?? new Map()).entries()].filter(([, v]) => v === "toxic").map(([k]) => k),
      ahrefsSpam: ourDomains.filter((d) => (d.spamLinks ?? 0) > 0).map((d) => d.domainKey),
    });
    for (const d of domains) {
      const r = competitorSpamReason(d, ctx);
      if (r) out.set(d.domain, r);
    }
    return out;
  }, [domains, flags, domainVerdicts, ourDomains]);
  const isSpam = (domain: string) => hideSpam && spamOf.has(domain);

  // Each competitor's anchor mix, with this client's keywords and the competitor's own name as "branded".
  const mixes = React.useMemo(() => {
    const out = new Map<string, Mix>();
    if (!ready) return out;
    for (const [competitor, links] of compLinks) {
      const c = makeAnchorClassifier({ isBranded: brandOf(competitor), keywords: [] });
      const mix = emptyMix();
      for (const l of links) {
        if (isSpam(l.sourceDomain)) continue;
        const t = c(l.anchor);
        if (t !== "other") {
          mix[t]++; // empty, naked URL, their own name (branded) or generic
          continue;
        }
        // Keyword types come from this client's classifier (its Search Console keywords and services);
        // this client's own brand inside a competitor's anchor is not the competitor's brand.
        const k = ourClassify(l.anchor);
        mix[k === "branded" ? "other" : k]++;
      }
      out.set(competitor, mix);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compLinks, ready, ourClassify, spamOf, hideSpam]);

  const own = project ? projectDomain(project) : undefined;
  const ours = React.useMemo(() => new Set(ourDomains.map((d) => d.domainKey)), [ourDomains]);
  // Only once Search Console's pages are read: without them every page would look made-up.
  const injected: InjectedDomain[] = React.useMemo(() => {
    if (!ourLinks || gscPages === null || !servicePages || !sitePages || gscPages.length === 0) return [];
    const known = [...gscPages, ...servicePages.map((p) => p.url ?? ""), ...sitePages.map((p) => p.url), ...sitePages.map((p) => p.urlKey)];
    return injectedDomains(ourLinks.filter((l) => !l.quarantined), known, { clientDomain: own });
  }, [ourLinks, gscPages, servicePages, sitePages, own]);
  const injectedSet = React.useMemo(() => new Set(injected.map((d) => d.domain)), [injected]);
  const injectedLinks = injected.reduce((n, d) => n + d.links, 0);
  async function markInjected() {
    setMarking(true);
    try {
      for (const d of injected) await setDomainFlag(d.domain, "spam", "links to pages the client's site doesn't have (Compare)");
    } finally {
      setMarking(false);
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
  const fullGap = domains ? linkGap(domains, ours, min) : null;
  const gap = fullGap ? fullGap.filter((d) => !isSpam(d.domain)) : null;
  const spamTotal = domains ? domains.filter((d) => spamOf.has(d.domain)).length : 0;
  const spamInGap = fullGap ? fullGap.filter((d) => spamOf.has(d.domain)).length : 0;

  async function plan(d: CompetitorDomain) {
    if (!project) return;
    const month = new Date().toISOString().slice(0, 7);
    await addLinkPlanItem({ projectId, month, targetPage: homePage(project.client, own), anchorType: "branded", vendorDomain: d.domain });
    setPlanned((p) => new Set(p).add(d.domain));
  }

  if (summaries === null) {
    return (
      <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Reading competitors' links…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && <p className="text-xs text-rose-600">Competitors' links couldn't be read: {error}</p>}
      <section className="space-y-2 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold">You vs your competitors</h2>
          <div className="flex flex-wrap items-center gap-3">
            {spamTotal > 0 && (
              <label className="flex items-center gap-1.5 text-xs" title="Your spam marks, toxic verdicts and Ahrefs' flags, plus link networks and SEO-sales links in the competitors' data">
                <input type="checkbox" className="h-4 w-4" checked={hideSpam} onChange={(e) => setHideSpam(e.target.checked)} />
                Hide spam ({fmtInt(spamTotal)} referring domain{spamTotal === 1 ? "" : "s"})
              </label>
            )}
            <button type="button" className="text-xs text-muted-foreground underline-offset-4 hover:underline" onClick={() => setReload((n) => n + 1)}>
              Refresh
            </button>
          </div>
        </div>
        {!summaries.length && (
          <p className="text-sm text-muted-foreground">
            No competitor links yet. Export a competitor's backlinks or referring domains from Ahrefs, Semrush or Mangools, then <strong>Import backlinks</strong> and choose <strong>Whose links are these? → the competitor</strong>.
          </p>
        )}
        {rows.length > 0 && (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full min-w-[40rem] text-xs">
              <thead className="bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-2 py-1.5 text-left font-medium">Site</th>
                  <th className="px-2 py-1.5 text-right font-medium">Referring domains</th>
                  <th className="px-2 py-1.5 text-right font-medium">Links</th>
                  <th className="px-2 py-1.5 text-right font-medium">Dofollow</th>
                  <th className="w-[38%] px-2 py-1.5 text-left font-medium">Anchor mix</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.site} className={cn("border-t align-top", r.you && "bg-emerald-50/50 dark:bg-emerald-950/20")}>
                    <td className="px-2 py-1.5">
                      <div className={cn("max-w-[14rem] truncate font-medium", r.you && "text-emerald-700 dark:text-emerald-300")} title={r.site}>
                        {r.you ? `You (${r.site})` : r.site}
                      </div>
                      <div className="max-w-[14rem] truncate text-[10px] text-muted-foreground" title={r.source}>
                        {r.source}
                      </div>
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{fmtInt(r.referringDomains)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{r.links ? fmtInt(r.links) : "—"}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{r.dofollowShare == null ? "—" : `${Math.round(r.dofollowShare * 100)}%`}</td>
                    <td className="px-2 py-1.5">
                      <MixBar mix={r.mix} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-[11px] text-muted-foreground">Anchors are sorted by the Anchors tab's rules with this client's keywords; "branded" is each site's own name. A referring-domains export has no anchors, so its mix is empty.</p>
        {injected.length > 0 && (
          <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
            <p>
              <strong>{fmtInt(injected.length)} site{injected.length === 1 ? "" : "s"} send {fmtInt(injectedLinks)} links to pages this site doesn't have</strong> (made-up addresses like{" "}
              <span className="break-all font-mono">{injected[0].examples[0]}</span>, often with random anchors). Search Console has never shown those pages: it's spam pointed at the site (negative SEO, or what an old hack left). {hideSpam ? "They are left out of your row above." : "Tick Hide spam to leave them out of your row."}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => void markInjected()} disabled={marking}>
                {marking && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}Mark all {fmtInt(injected.length)} as spam
              </Button>
              <button type="button" className="underline-offset-4 hover:underline" onClick={() => setShowInjected((v) => !v)}>
                {showInjected ? "Hide the list" : "Show them"}
              </button>
              <span className="text-amber-800/80 dark:text-amber-200/70">Marking uses the Spam tab's mark: every screen leaves them out, for every client. Undo any one in the Spam tab.</span>
            </div>
            {showInjected && (
              <div className="max-h-64 overflow-auto rounded border border-amber-200 bg-background text-foreground dark:border-amber-900">
                <table className="w-full min-w-[30rem] text-[11px]">
                  <thead className="sticky top-0 bg-muted text-muted-foreground">
                    <tr>
                      <th className="px-2 py-1 text-left font-medium">Site</th>
                      <th className="px-2 py-1 text-right font-medium">Links</th>
                      <th className="px-2 py-1 text-right font-medium">Made-up pages</th>
                      <th className="px-2 py-1 text-left font-medium">For example</th>
                    </tr>
                  </thead>
                  <tbody>
                    {injected.map((d) => (
                      <tr key={d.domain} className="border-t align-top">
                        <td className="px-2 py-1 font-medium">{d.domain}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{fmtInt(d.links)}</td>
                        <td className="px-2 py-1 text-right tabular-nums">{fmtInt(d.missingPages)}</td>
                        <td className="max-w-[16rem] break-all px-2 py-1 font-mono text-muted-foreground">{d.examples[0]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
        <div className="space-y-3 border-t pt-3">
          <PullPanel projectId={projectId} competitors={project?.competitorDomains ?? []} onPulled={() => setReload((n) => n + 1)} />
          {project && <AutoPulls project={project} />}
        </div>
      </section>

      {summaries.length > 0 && (
        <section className="space-y-2 rounded-lg border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Link gap</h2>
              <p className="text-xs text-muted-foreground">
                Sites that link to competitors and not to you: who to ask, or where to buy.
                {hideSpam && spamInGap > 0 ? ` ${fmtInt(spamInGap)} spam site${spamInGap === 1 ? "" : "s"} hidden.` : ""}
              </p>
            </div>
            <label className="flex items-center gap-1.5 text-xs">
              Linking to at least
              <select value={min} onChange={(e) => setMin(Number(e.target.value))} className="h-8 rounded-md border bg-background px-2">
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n} competitor{n === 1 ? "" : "s"}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!gap ? null : !gap.length ? (
            <p className="text-sm text-muted-foreground">Nothing at this level{min > 1 && summaries.length < min ? ` (only ${summaries.length} competitor${summaries.length === 1 ? "" : "s"} imported)` : ""}.</p>
          ) : (
            <div className="max-h-[28rem] overflow-auto rounded-md border">
              <table className="w-full min-w-[36rem] text-xs">
                <thead className="sticky top-0 bg-muted text-muted-foreground">
                  <tr>
                    <th className="px-2 py-1.5 text-left font-medium">Site</th>
                    <th className="px-2 py-1.5 text-right font-medium" title="Ahrefs DR (0–100); when there is none, DataForSEO's rank (0–1000)">DR</th>
                    <th className="px-2 py-1.5 text-left font-medium">Links to</th>
                    <th className="px-2 py-1.5 text-left font-medium">Anchors used</th>
                    <th className="px-2 py-1.5" />
                  </tr>
                </thead>
                <tbody>
                  {gap.slice(0, 300).map((d) => (
                    <tr key={d.domain} className="border-t align-top">
                      <td className="max-w-[12rem] truncate px-2 py-1.5 font-medium" title={d.domain}>
                        {d.domain}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums" title={d.dr == null && d.rank != null ? `No Ahrefs DR on file. DataForSEO rank ${Math.round(d.rank)} of 1000${d.rank === 0 ? ": no authority at all" : ""}.` : undefined}>
                        {d.dr ?? (d.rank ? <span className="text-muted-foreground">rank {Math.round(d.rank)}</span> : "—")}
                      </td>
                      <td className="px-2 py-1.5">{d.competitors.map((c) => c.domain).join(", ")}</td>
                      <td className="max-w-[14rem] px-2 py-1.5 text-muted-foreground">
                        <div className="truncate" title={d.competitors.flatMap((c) => c.anchors.map((a) => a.anchor)).join(" · ")}>
                          {d.competitors.flatMap((c) => c.anchors.map((a) => a.anchor)).slice(0, 3).join(" · ") || "—"}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-2 py-1.5 text-right">
                        {spamOf.has(d.domain) ? (
                          <span className="mr-2 inline-flex items-center gap-1 text-[11px] text-rose-700 dark:text-rose-300" title={SPAM_REASON_LABEL[spamOf.get(d.domain) as CompetitorSpamReason]}>
                            spam: {SPAM_REASON_LABEL[spamOf.get(d.domain) as CompetitorSpamReason]}
                            <button type="button" className="ml-1 text-muted-foreground underline-offset-4 hover:underline" onClick={() => void (spamOf.get(d.domain) === "override" ? clearDomainFlag(d.domain) : setDomainFlag(d.domain, "clean"))}>
                              Not spam
                            </button>
                          </span>
                        ) : (
                          <button type="button" className="mr-2 text-[11px] text-muted-foreground underline-offset-4 hover:underline" onClick={() => void setDomainFlag(d.domain, "spam")} title="Marks this domain spam for every client and competitor (the same mark as the Spam tab)">
                            Spam
                          </button>
                        )}
                        {planned.has(d.domain) ? (
                          <span className="text-[11px] text-emerald-700">In Link Plan</span>
                        ) : (
                          <Button size="sm" variant="outline" onClick={() => void plan(d)} aria-label={`Plan a link from ${d.domain}`} title="Adds a planned link from this site to your home page, branded anchor, this month. Edit it in Link Plan.">
                            Plan a link
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {gap && gap.length > 300 && <p className="text-[11px] text-muted-foreground">Showing 300 of {fmtInt(gap.length)}. Raise the bar to see the strongest.</p>}
        </section>
      )}
    </div>
  );
}
