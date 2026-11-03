// Competitors' backlinks in the server's market store (server/marketApi.mjs, docs/COMPETITOR-PLAN.md Phase 2).
// Never mixed with the client's own backlinks: those stay in the Backlinks tables and their reconcile.

import type { ParsedBacklinkFile, ParsedBacklinkRow } from "@/lib/backlinks/types";

const CHUNK = 4000;

/** Which exports can describe a competitor: a crawler's backlinks or referring domains. Search Console exports are the client's own. */
export function competitorReportOf(f: Pick<ParsedBacklinkFile, "tool" | "reportType">): "backlinks" | "refdomains" | null {
  if (!f.tool || !f.reportType) return null;
  if (f.tool === "gsc" || f.tool === "manual") return null;
  if (f.reportType.endsWith("_backlinks")) return "backlinks";
  if (f.reportType.endsWith("_refdomains")) return "refdomains";
  return null;
}

const rowOut = (r: ParsedBacklinkRow) => ({
  sourceUrl: r.sourceUrlRaw,
  sourceDomain: r.sourceDomainKey,
  targetUrl: r.targetUrlRaw,
  anchor: r.anchor,
  nofollow: r.nofollow,
  linkType: r.linkType,
  firstSeen: r.firstSeen,
  lastSeen: r.lastSeen,
  lost: r.lost,
  domainRating: r.domainRating,
  domainTraffic: r.domainTraffic,
  linkCount: r.linkCount,
  isSpam: r.isSpam,
});

async function post<T>(q: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/market/backlinks/${q}`, { method: "POST", headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const out = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string } & T) | null;
  if (!res.ok || !out?.ok) throw new Error(out?.message || `Market store: HTTP ${res.status}`);
  return out;
}
async function get<T>(q: string): Promise<T> {
  const res = await fetch(`/api/market/backlinks/${q}`, { cache: "no-store" });
  const out = (await res.json().catch(() => null)) as ({ ok?: boolean; message?: string } & T) | null;
  if (!res.ok || !out?.ok) throw new Error(out?.message || `Market store: HTTP ${res.status}`);
  return out;
}

/** Upload one parsed export as a competitor's links. Returns the rows stored. */
/** `anyway`: the person confirmed a file that looks like another site's links (the server refuses it otherwise: whose.ts). */
export async function uploadCompetitorFile(projectId: string, competitor: string, f: ParsedBacklinkFile, onProgress?: (pct: number) => void, anyway = false): Promise<number> {
  const report = competitorReportOf(f);
  if (!report) throw new Error(`${f.fileName}: only Ahrefs, Semrush or Mangools backlinks / referring-domains exports can describe a competitor.`);
  const qs = new URLSearchParams({ client: projectId, competitor, tool: f.tool ?? "file", report, fileName: f.fileName, ...(f.asOf ? { asOf: f.asOf } : {}) });
  const { importId } = await post<{ importId: string }>(`import?${qs}`);
  const rows = f.rows ?? [];
  let stored = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    stored += (await post<{ stored: number }>(`rows?import=${encodeURIComponent(importId)}`, { rows: rows.slice(i, i + CHUNK).map(rowOut) })).stored;
    onProgress?.(Math.round(((i + CHUNK) / Math.max(1, rows.length)) * 100));
  }
  await post(`commit?import=${encodeURIComponent(importId)}${anyway ? "&anyway=1" : ""}`);
  return stored;
}

export type BacklinkTool = "ahrefs" | "semrush" | "mangools" | "dataforseo" | (string & {});
/** A tool that found a competitor's links: its newest current import's date and the rows it holds. */
export interface CompetitorTool {
  tool: BacklinkTool;
  asOf: string | null;
  rows: number;
}
export interface CompetitorSummary {
  competitor: string;
  /** Linking sites, each once. */
  referringDomains: number;
  /** Links, each ONCE across tools (a link Ahrefs and DataForSEO both found counts once). */
  links: number;
  dofollowShare: number | null;
  /** One entry per tool that has data for this competitor. */
  tools?: CompetitorTool[];
  imports: { id: string; tool: string; report: string; rows: number; asOf: string | null; at: number; fileName: string | null; source: string }[];
}
export interface CompetitorDomain {
  domain: string;
  dr: number | null;
  /** DataForSEO's own 0–1000 rank, when the links came from a DataForSEO pull. */
  rank?: number | null;
  /** 0–100 from the export / API (Ahrefs "Is spam" = 100, DataForSEO's spam score). */
  spam?: number | null;
  firstSeen: string | null;
  competitors: {
    domain: string;
    links: number;
    dofollow: number;
    anchors: { anchor: string; links: number }[];
    targets: string[];
    /** Where on this competitor's site the linking site points: up to 5 pages, most links first, each with its top anchors. */
    pages?: { url: string; links: number; anchors: { anchor: string; links: number }[] }[];
    /** How many different pages (more than `pages` lists). */
    pageCount?: number;
    /** False when the links carry no target page: a referring-domains report, or a backlinks file without the column. */
    pagesKnown?: boolean;
    /** Only a referring-domains report is stored for this competitor: no target pages exist. */
    refdomainsOnly?: boolean;
  }[];
}
export interface CompetitorLink {
  sourceDomain: string;
  sourceUrl: string | null;
  targetUrl: string | null;
  anchor: string;
  nofollow?: boolean;
  linkType?: string | null;
  dr: number | null;
  /** The tool's own numbers (the plain call is one row per import, so a link two tools found is two rows, each with its `tool`). */
  traffic?: number | null;
  /** DataForSEO's 0–1000 rank of the linking domain. */
  rank?: number | null;
  /** 0–100 from the tool (Ahrefs "Is spam" = 100, DataForSEO's spam score). */
  spamScore?: number | null;
  tool?: BacklinkTool;
  firstSeen: string | null;
  lastSeen?: string | null;
  lost: boolean;
  /** DataForSEO's 0–1000 rank of the linking page, and where the link sits on it; null = not judged (contract §13.3). */
  pageRank?: number | null;
  placement?: "article" | "sidebar" | "footer" | "menu" | "other" | null;
}

/** Why a linking site is spam (lib/spam/engine.ts's rule, run on the server for the links routes). */
export interface LinkSpam {
  is: boolean;
  reason: import("@/lib/spam/engine").CompetitorSpamReason | null;
  /** Plain words for the reason. */
  label?: string;
}
/** One competitor link, merged across tools (GET …/links with merge=1). */
export interface MergedCompetitorLink {
  competitor: string;
  sourceDomain: string;
  /** Null for a link only a referring-domains report knows (`siteOnly`). */
  sourceUrl: string | null;
  targetUrl: string | null;
  anchor: string;
  nofollow?: boolean;
  linkType: string | null;
  /** Earliest any tool saw it / latest any tool saw it. */
  firstSeen: string | null;
  lastSeen: string | null;
  /** True only when every tool that has the link says it is lost. */
  lost: boolean;
  /** The best any tool gave. */
  dr: number | null;
  traffic: number | null;
  rank: number | null;
  spamScore: number | null;
  pageRank: number | null;
  placement: "article" | "sidebar" | "footer" | "menu" | "other" | null;
  siteOnly?: boolean;
  /** For a site-only row: how many links the referring-domains report counts from the site. */
  linksFromSite?: number | null;
  /** Links the filtered list has from this site. */
  siteLinks?: number;
  /** Who found it, and when each tool's import was made. */
  tools: { tool: BacklinkTool; asOf: string | null }[];
  /** The same linking site also links to the client (decided as the link gap decides); null when the client's links could not be read. */
  clientHasLink: boolean | null;
  spam: LinkSpam;
}
/** A linking site with its links to the competitor(s) (view=sites). */
export interface LinkSite {
  sourceDomain: string;
  links: number;
  followed: number;
  bestDr: number | null;
  traffic: number | null;
  rank: number | null;
  spamScore: number | null;
  firstSeen: string | null;
  lastSeen: string | null;
  lost: boolean;
  anchors: { anchor: string; links: number }[];
  targets: { url: string; links: number }[];
  targetCount: number;
  competitors: { competitor: string; links: number }[];
  competitorsLinked: number;
  tools: { tool: BacklinkTool; asOf: string | null }[];
  clientHasLink: boolean | null;
  spam: LinkSpam;
}
export interface LinkQuery {
  /** A competitor's domain; left out or "all": every competitor of the client, one combined list. */
  competitor?: string;
  view?: "links" | "sites";
  /** Show spam links / sites (default: hidden; the answer says how many). */
  includeSpam?: boolean;
  /** Only the spam ones. */
  spamOnly?: boolean;
  tool?: BacklinkTool;
  /** true = dofollow only, false = nofollow only. */
  followed?: boolean;
  minDr?: number;
  maxDr?: number;
  /** The competitor page the link points to contains this text. */
  target?: string;
  /** First seen in the last N days. */
  newDays?: number;
  /** true = only lost, false = no lost. */
  lost?: boolean;
  /** Only sites the client has no link from: the link gap. */
  notToClient?: boolean;
  sort?: "dr" | "firstSeen" | "lastSeen" | "anchor" | "links";
  dir?: "asc" | "desc";
  /** 1–1000, default 200. */
  limit?: number;
  cursor?: string;
}
export interface LinkPage<T> {
  view: "links" | "sites";
  /** "all" or the one competitor. */
  competitor: string;
  /** The competitors in scope: the client's list plus any with stored links; `listed` = on the client's list, `hasData` = links are stored. */
  competitors: { competitor: string; listed: boolean; hasData: boolean; tools: CompetitorTool[] }[];
  /** After the filters, spam as asked. */
  total: number;
  nextCursor: string | null;
  includeSpam: boolean;
  /** Spam left out of this list (0 when it is included). */
  hiddenSpam: number;
  /** Spam in the filtered set whether shown or not. */
  spamInList: number;
  spamLinksByCompetitor: Record<string, number>;
  spamSitesByCompetitor: Record<string, number>;
  spamSitesByReason: Record<string, number>;
  items: T[];
  /** Set when the spam marks or "client has a link" could not be read (they are then left out, not guessed). */
  warnings?: string[];
}
/** A competitor import, as the Imports list shows it. */
export interface CompetitorImportRow {
  id: string;
  competitor: string;
  tool: BacklinkTool;
  report: "backlinks" | "refdomains";
  rows: number;
  asOf: string | null;
  /** When it was made (ms). */
  at: number;
  /** "api" = pulled from the tool's API; "file" = an uploaded export. */
  source: string;
  fileName: string | null;
  /** The totals count it. An older one of the same competitor + tool + report is history. */
  current: boolean;
}

export const competitorSummaries = (projectId: string) => get<{ competitors: CompetitorSummary[] }>(`summary?client=${encodeURIComponent(projectId)}`).then((b) => b.competitors);
export const competitorDomains = (projectId: string, competitor?: string) =>
  get<{ domains: CompetitorDomain[] }>(`domains?client=${encodeURIComponent(projectId)}${competitor ? `&competitor=${encodeURIComponent(competitor)}` : ""}`).then((b) => b.domains);
export const competitorLinks = (projectId: string, competitor: string) =>
  get<{ links: CompetitorLink[] }>(`links?client=${encodeURIComponent(projectId)}&competitor=${encodeURIComponent(competitor)}`).then((b) => b.links);

function linkQs(projectId: string, q: LinkQuery): string {
  const qs = new URLSearchParams({ client: projectId, merge: "1" });
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") qs.set(k, typeof v === "boolean" ? (v ? "1" : "0") : String(v));
  return qs.toString();
}
/** Competitor links merged across tools, one page (use `nextCursor` for the next). Pass `view: "sites"` to group by linking site. */
export const competitorLinkPage = (projectId: string, q: LinkQuery = {}) => get<LinkPage<MergedCompetitorLink>>(`links?${linkQs(projectId, { ...q, view: "links" })}`);
export const competitorSitePage = (projectId: string, q: LinkQuery = {}) => get<LinkPage<LinkSite>>(`links?${linkQs(projectId, { ...q, view: "sites" })}`);
/** Every complete competitor import of the client, newest first (read-only). */
export const competitorImports = (projectId: string, competitor?: string) =>
  get<{ imports: CompetitorImportRow[] }>(`imports?client=${encodeURIComponent(projectId)}${competitor ? `&competitor=${encodeURIComponent(competitor)}` : ""}`).then((b) => b.imports);

/** The newest internal-link summary LinkMap sent (contract §14.2), for one keyword or any; null when none. */
export const competitorInternal = (projectId: string, keyword?: string) =>
  get<{ summary: { crawledAt: number; body: import("@/lib/market/internalLinks").InternalPost } | null }>(`internal?client=${encodeURIComponent(projectId)}${keyword ? `&keyword=${encodeURIComponent(keyword)}` : ""}`).then((b) => b.summary);

/**
 * The link gap: referring domains that link to at least `min` of the competitors and not to the client
 * (`ours` = the client's referring domains, registrable form). Most competitors first, then DR.
 */
export function linkGap(domains: readonly CompetitorDomain[], ours: ReadonlySet<string>, min = 2): CompetitorDomain[] {
  return domains.filter((d) => d.competitors.length >= min && !ours.has(d.domain) && !ours.has(d.domain.replace(/^www\./, "")));
}

// --- Phase 3: pulling from DataForSEO / Ahrefs / Semrush / Mangools (server/backlinkPull.mjs) ----------------

export type PullSource = "dataforseo" | "ahrefs" | "semrush" | "mangools";
export interface PullEstimate {
  rows: number;
  label: string;
  dataforseoUsd?: number;
  ahrefsUnits?: number;
  semrushUnits?: number;
  /** Mangools: the Backlink rows a pull can use (pages of 500), and what the plan has left this month when it could be read. No dollars. */
  mangoolsRows?: number;
  rowsLeft?: number | null;
  enough?: boolean;
  /** Set when this competitor was already pulled from this API in the last 24 hours (one paid pull a day): the button must not be offered. */
  pulledToday?: PulledToday;
  /** A pull of this competitor from this API is running on the server right now. */
  pullRunning?: boolean;
}
/** The server's once-a-day lock (server/marketApi.mjs): when the last pull was, and when the next one opens. */
export interface PulledToday {
  lastPulledAt: string;
  rows: number;
  nextPullAt: string;
  message: string;
}
export interface PullResult {
  ok: boolean;
  /** "pulled-today" (the once-a-day rule) or "pull-running" (the same pull is still running): refused before anything was bought. */
  code?: string;
  nextPullAt?: string;
  /** The pull was paid for and stored, but not made current because a bigger import already is (stopped at the ceiling, a sample, one link per site). */
  keptAsPartial?: boolean;
  rows?: number;
  /** How many the provider says exist (DataForSEO), when it says. */
  total?: number | null;
  pages?: number;
  /** Rows one request returns on this plan (Ahrefs), when seen. */
  pageCap?: number | null;
  report?: string;
  stopped?: string;
  message?: string;
  spent?: { dataforseoUsd?: number | null; ahrefsUnits?: number | null; semrushUnits?: number | null; mangoolsRows?: number | null };
}

export const pullSources = () => get<{ sources: Record<PullSource, boolean> }>("sources").then((b) => b.sources);

async function pull(projectId: string, competitor: string, source: PullSource, perDomain: boolean, limit: number, confirm: boolean) {
  const qs = new URLSearchParams({ client: projectId, competitor, source, limit: String(limit), ...(perDomain ? { perDomain: "1" } : {}), ...(confirm ? { confirm: "1" } : {}) });
  const res = await fetch(`/api/market/backlinks/pull?${qs}`, { method: "POST" });
  const body = (await res.json().catch(() => null)) as (PullResult & { estimate?: PullEstimate; pulledToday?: PulledToday; pullRunning?: boolean }) | null;
  if (!body) throw new Error(`Pull: HTTP ${res.status}`);
  // The two refusals made before anything is bought are answers, not failures: the dialog says what they mean.
  if (!res.ok && !body.stopped && body.code !== "pulled-today" && body.code !== "pull-running") throw new Error(body.message || `Pull: HTTP ${res.status}`);
  return body;
}

/** What a pull would cost, and whether one is already allowed today (`pulledToday`). Calls nothing at the provider and spends nothing. */
export const pullEstimate = (projectId: string, competitor: string, source: PullSource, perDomain: boolean, limit: number) =>
  pull(projectId, competitor, source, perDomain, limit, false).then((b) => ({ ...(b.estimate as PullEstimate), ...(b.pulledToday ? { pulledToday: b.pulledToday } : {}), ...(b.pullRunning ? { pullRunning: true } : {}) }) as PullEstimate);
/**
 * What a pull that bought nothing means, in words for the person at the dialog; null when it did buy links. The server's own refusals
 * (already pulled today, still running) say so, and a stop at the daily ceiling says that: none of them is an API key problem.
 */
export function pullRefusal(r: PullResult): { text: string; detail?: string } | null {
  if (r.ok) return null;
  if ((r.code === "pulled-today" || r.code === "pull-running") && r.message) return { text: r.message };
  if (r.stopped && /ceiling/i.test(r.stopped)) return { text: "Nothing was pulled: today's spending limit for this tool is used up. Try again tomorrow.", detail: r.stopped };
  return { text: "Nothing was pulled. Check the API key in Imports, then try again.", detail: String(r.stopped ?? r.message ?? "refused") };
}
/** Progress of a background pull (Mangools): pages read of the most expected, and the links so far. */
export interface PullProgress {
  pages: number;
  expectedPages: number;
  rows: number;
}
const POLL_MS = 3000;
/** The longest a page waits on one background pull: 40 pages at 11 seconds is under 8 minutes. */
const POLL_GIVE_UP_MS = 30 * 60_000;

/**
 * Pull now. SPENDS (inside the server's daily ceiling). Mangools runs in the background on the server (one request every 11 seconds):
 * the answer is a job, which is read every few seconds until it has finished, `onProgress` told how far it is. The other sources answer at once.
 */
export async function pullNow(projectId: string, competitor: string, source: PullSource, perDomain: boolean, limit: number, onProgress?: (p: PullProgress) => void): Promise<PullResult> {
  const first = (await pull(projectId, competitor, source, perDomain, limit, true)) as PullResult & { started?: boolean; jobId?: string; job?: PullProgress };
  if (!first.jobId) return first;
  const started = Date.now();
  for (;;) {
    const res = await fetch(`/api/market/backlinks/pull-status?job=${encodeURIComponent(first.jobId)}`, { cache: "no-store" });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; message?: string; job?: PullProgress & { state: string }; result?: PullResult } | null;
    if (!res.ok || !body?.ok || !body.job) throw new Error(body?.message || `Pull: HTTP ${res.status}`);
    if (body.job.state !== "running") return body.result ?? { ok: false, message: "The pull ended without an answer." };
    onProgress?.(body.job);
    if (Date.now() - started > POLL_GIVE_UP_MS) throw new Error("The pull is still running on the server; check Backlinks → Compare in a few minutes.");
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}
