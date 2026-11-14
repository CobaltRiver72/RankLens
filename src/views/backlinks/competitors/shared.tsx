// ---------------------------------------------------------------------------
// Backlinks → Competitors: the parts the five tabs share (docs/BACKLINKS-PLAN.md §2.B).
//
// The scope (which competitors, what tools hold their links, how much spam), the client's pages for "your matching page", the competitor
// picker, the spam mark, Plan a link, and the G·A·S·M·D chips for a competitor's tools. Competitors' links are read from the server's merged
// answer (src/lib/market/backlinks.ts: competitorLinkPage / competitorSitePage), each link once however many tools found it.
// ---------------------------------------------------------------------------

import * as React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "@/lib/db";
import { buildClientIndex, displayPage, homeUrlOf, matchClientPage, type ClientIndex, type PageMatch } from "@/lib/backlinks/matchPage";
import { clearDomainFlag, setDomainFlag } from "@/lib/backlinks/quarantine";
import { addLinkPlanItem } from "@/lib/linkplan/store";
import { flushSync } from "@/lib/vault";
import { competitorSitePage, type BacklinkTool, type LinkPage, type LinkSite, type MergedCompetitorLink, type LinkSpam } from "@/lib/market/backlinks";
import { competitorsOf, type PullSourceId } from "@/lib/market/pullSchedule";
import { projectDomain } from "@/lib/projectDomain";
import { Field, Select } from "@/components/ui/field";
import { ToolChips } from "@/views/backlinks/badges";
import { fmtInt } from "@/lib/utils";

/** The tools a competitor's links can come from, and what each costs (Mangools has no dollars: it draws on the plan's monthly Backlink rows). */
export const SOURCE_LABEL: Record<PullSourceId, string> = { dataforseo: "DataForSEO", ahrefs: "Ahrefs", semrush: "Semrush", mangools: "Mangools" };
export const SOURCE_PRICE: Record<PullSourceId, string> = { dataforseo: "about $0.06 per 1,000 rows", ahrefs: "about 6 units a row", semrush: "40 units a line", mangools: "plan rows, no dollars" };
export const SOURCE_IDS = Object.keys(SOURCE_LABEL) as PullSourceId[];

/** A failure in a sentence a shop owner reads; the reason the call gave stays in the hover text. */
export interface Said {
  text: string;
  detail: string;
}
export const said = (text: string, e: unknown): Said => ({ text, detail: e instanceof Error ? e.message : String(e) });

export const linksWord = (n: number) => `${fmtInt(n)} link${n === 1 ? "" : "s"}`;

/** The tools of a link or site as the five round letters (competitor data never comes from Search Console). */
export function CompetitorToolChips({ tools }: { tools: readonly { tool: BacklinkTool; asOf: string | null }[] | undefined }) {
  const has = (t: string) => tools?.find((x) => x.tool === t);
  return (
    <ToolChips
      gsc="none"
      inAhrefs={!!has("ahrefs")}
      inSemrush={!!has("semrush")}
      inMangools={!!has("mangools")}
      inDataforseo={!!has("dataforseo")}
      ahrefsAsOf={has("ahrefs")?.asOf ?? undefined}
      semrushAsOf={has("semrush")?.asOf ?? undefined}
      mangoolsAsOf={has("mangools")?.asOf ?? undefined}
      dataforseoAsOf={has("dataforseo")?.asOf ?? undefined}
    />
  );
}

// --- the scope: who the competitors are, what we hold for each, how much spam ------------------------------------------------------------

export type Scope = Pick<LinkPage<LinkSite>, "competitors" | "spamSitesByCompetitor" | "spamLinksByCompetitor" | "spamSitesByReason" | "warnings">;

/** The competitors in scope and their spam counts: one small read of the merged answer (nothing paged), reloaded when `reload` changes. */
export function useScope(projectId: string, reload: number): { scope: Scope | null; error: Said | null } {
  const [scope, setScope] = React.useState<Scope | null>(null);
  const [error, setError] = React.useState<Said | null>(null);
  React.useEffect(() => {
    let live = true;
    competitorSitePage(projectId, { competitor: "all", limit: 1 }).then(
      (p) => {
        if (!live) return;
        setError(null);
        setScope({ competitors: p.competitors, spamSitesByCompetitor: p.spamSitesByCompetitor, spamLinksByCompetitor: p.spamLinksByCompetitor, spamSitesByReason: p.spamSitesByReason, warnings: p.warnings });
      },
      (e) => {
        if (!live) return;
        setError(said("Competitors' links couldn't be read. Reload to try again.", e));
        setScope((s) => s ?? { competitors: [], spamSitesByCompetitor: {}, spamLinksByCompetitor: {}, spamSitesByReason: {}, warnings: undefined });
      },
    );
    return () => {
      live = false;
    };
  }, [projectId, reload]);
  return { scope, error };
}

/** One list of competitors: the server's (the client's list plus any with stored links) and this app's `competitorsOf`, each once. */
export function useCompetitorList(projectId: string, scope: Scope | null): string[] {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const keywords = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).toArray(), [projectId]);
  return React.useMemo(() => {
    const own = project && keywords ? competitorsOf(project, keywords) : [];
    return [...new Set([...own, ...(scope?.competitors ?? []).map((c) => c.competitor)])].sort();
  }, [project, keywords, scope]);
}

// --- the picker --------------------------------------------------------------------------------------------------------------------------

export const ALL = "all";

/** "All competitors" or one: the same control on Links, Link gap, Spam and Imports. Its choice is the address's `&competitor=`. */
export function CompetitorPicker({ value, onChange, competitors, hint }: { value: string; onChange: (c: string) => void; competitors: readonly string[]; hint?: (c: string) => string | undefined }) {
  const options = value !== ALL && !competitors.includes(value) ? [...competitors, value] : competitors;
  return (
    <Field label="Competitor">
      <Select size="sm" value={value} onChange={(e) => onChange(e.target.value)} className="max-w-[16rem]">
        <option value={ALL}>All competitors</option>
        {options.map((c) => (
          <option key={c} value={c}>
            {c}
            {hint?.(c) ? ` (${hint(c)})` : ""}
          </option>
        ))}
      </Select>
    </Field>
  );
}

// --- the client's own pages, for "your matching page" ----------------------------------------------------------------------------------

export interface PageMatcher {
  index: ClientIndex;
  home: string;
  /** The client's page that matches a competitor page (its slug, then the anchor). */
  match: (theirUrl: string | null | undefined, anchors?: readonly string[]) => PageMatch;
}

export function useClientPages(projectId: string): PageMatcher | null {
  const project = useLiveQuery(() => db.project.get(projectId), [projectId]);
  const sitePages = useLiveQuery(() => db.sitePage.where("projectId").equals(projectId).toArray(), [projectId]);
  const servicePages = useLiveQuery(() => db.servicePage.where("projectId").equals(projectId).toArray(), [projectId]);
  const keywords = useLiveQuery(() => db.trackedKeyword.where("projectId").equals(projectId).toArray(), [projectId]);
  return React.useMemo(() => {
    if (!project || !sitePages || !servicePages || !keywords) return null;
    const own = projectDomain(project);
    const home = homeUrlOf(project.client, own);
    const index = buildClientIndex({ home, sitePages, services: servicePages, keywords });
    return {
      index,
      home,
      match: (theirUrl, anchors) => matchClientPage({ url: theirUrl ?? "", anchors }, index),
    };
  }, [project, sitePages, servicePages, keywords]);
}

/** The match a link row shows: nothing when the competitor page is not known (a referring-domains report), never a guess. */
export function matchOf(m: PageMatcher | null, l: Pick<MergedCompetitorLink, "targetUrl" | "anchor">): PageMatch | null {
  if (!m || !l.targetUrl) return null;
  return m.match(l.targetUrl, l.anchor ? [l.anchor] : []);
}

/** The competitor's page a link points to, as "host/path". */
export const theirPage = (url: string | null | undefined) => (url ? displayPage(url) : null);

export function YourPageCell({ match }: { match: PageMatch | null }) {
  if (!match) return <span className="text-muted-foreground">—</span>;
  return (
    <div className="min-w-0" title={match.reason}>
      {match.home ? <div className="truncate text-muted-foreground">home (no matching page)</div> : <div className="truncate font-medium">{match.path}</div>}
      <div className="truncate text-[11px] text-muted-foreground">{match.home ? match.reason.replace(/^home \(no matching page\): /, "") : [match.city, match.service].filter(Boolean).join(" · ")}</div>
    </div>
  );
}

// --- spam: the mark, and Plan a link -----------------------------------------------------------------------------------------------------

/** "Mark as spam" / "Not spam": the one global domain mark (every client and competitor sees it). A mark of yours is taken back; the rule's call is overruled with "clean". */
export async function toggleSpam(domain: string, spam: LinkSpam): Promise<void> {
  if (spam.is) await (spam.reason === "override" ? clearDomainFlag(domain) : setDomainFlag(domain, "clean"));
  else await setDomainFlag(domain, "spam", "marked in Backlinks → Competitors");
  // The server decides what is spam from the vault: the mark must be saved there before the list is read again.
  await flushSync().catch(() => false);
}

export interface PlanFrom {
  domain: string;
  /** The competitor page the link points to and the anchor used (when known). */
  theirUrl: string | null;
  anchor?: string | null;
  competitor: string;
}

/** Link Plan item for a linking site, aimed at the client's page that matches the competitor page it links to (the home page when none does). */
export async function planLink(projectId: string, m: PageMatcher, from: PlanFrom): Promise<void> {
  const month = new Date().toISOString().slice(0, 7);
  const match = from.theirUrl ? m.match(from.theirUrl, from.anchor ? [from.anchor] : []) : null;
  const shown = from.theirUrl ? displayPage(from.theirUrl) : null;
  const notes = shown
    ? `From Backlinks → Competitors. ${from.competitor} has this link on ${shown}${from.anchor ? `, anchor "${from.anchor}" (a model to write from, not to copy)` : ""}. Aimed at ${match && !match.home ? match.path : "your home page: no matching page"}: ${match?.reason ?? "no matching page"}.`
    : "From Backlinks → Competitors. The page they link to on the competitor's site is not known, so it is aimed at your home page.";
  // Keyed by month and site: a second click (or a visit later this month) finds the planned link instead of adding another.
  await addLinkPlanItem({ projectId, month, pointsTo: "website", targetPage: match?.url || m.home, anchorType: "branded", vendorDomain: from.domain, notes, dedupeKey: `compare:${month}:${from.domain}` });
}

/** What Plan a link will do, for the button's hover. */
export const planTitle = (match: PageMatch | null) => `Adds a planned link from this site to ${!match || match.home ? "your home page (no page of yours matches)" : `${match.path} (${match.reason})`}, branded anchor, this month. Change the page in Link Plan.`;

/** A link's key in a list: the same linking page can point to two pages, or two competitors. */
export const linkKey = (l: MergedCompetitorLink) => `${l.competitor}|${l.sourceUrl ?? l.sourceDomain}|${l.targetUrl ?? ""}|${l.anchor}`;
