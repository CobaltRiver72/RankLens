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
export async function uploadCompetitorFile(projectId: string, competitor: string, f: ParsedBacklinkFile, onProgress?: (pct: number) => void): Promise<number> {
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
  await post(`commit?import=${encodeURIComponent(importId)}`);
  return stored;
}

export interface CompetitorSummary {
  competitor: string;
  referringDomains: number;
  links: number;
  dofollowShare: number | null;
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
  dr: number | null;
  firstSeen: string | null;
  lost: boolean;
  /** DataForSEO's 0–1000 rank of the linking page, and where the link sits on it; null = not judged (contract §13.3). */
  pageRank?: number | null;
  placement?: "article" | "sidebar" | "footer" | "menu" | "other" | null;
}

export const competitorSummaries = (projectId: string) => get<{ competitors: CompetitorSummary[] }>(`summary?client=${encodeURIComponent(projectId)}`).then((b) => b.competitors);
export const competitorDomains = (projectId: string, competitor?: string) =>
  get<{ domains: CompetitorDomain[] }>(`domains?client=${encodeURIComponent(projectId)}${competitor ? `&competitor=${encodeURIComponent(competitor)}` : ""}`).then((b) => b.domains);
export const competitorLinks = (projectId: string, competitor: string) =>
  get<{ links: CompetitorLink[] }>(`links?client=${encodeURIComponent(projectId)}&competitor=${encodeURIComponent(competitor)}`).then((b) => b.links);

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
}
export interface PullResult {
  ok: boolean;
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
  const body = (await res.json().catch(() => null)) as (PullResult & { estimate?: PullEstimate }) | null;
  if (!body) throw new Error(`Pull: HTTP ${res.status}`);
  if (!res.ok && !body.stopped) throw new Error(body.message || `Pull: HTTP ${res.status}`);
  return body;
}

/** What a pull would cost. Calls nothing at the provider and spends nothing. */
export const pullEstimate = (projectId: string, competitor: string, source: PullSource, perDomain: boolean, limit: number) => pull(projectId, competitor, source, perDomain, limit, false).then((b) => b.estimate as PullEstimate);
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
