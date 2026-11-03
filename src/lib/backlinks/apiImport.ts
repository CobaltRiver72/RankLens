// ---------------------------------------------------------------------------
// The CLIENT's own backlinks fetched from an API (DataForSEO, Ahrefs, Semrush)
// and imported exactly like an export file: the same parsed rows, the same
// import record, the same reconcile. The server does the paid fetch inside its
// daily ceiling (server/backlinkPull.mjs) and hands the rows back; this file
// turns them into a ParsedBacklinkImport and commits it.
//
// Ahrefs rows count as Ahrefs (the same data an Ahrefs export carries),
// Semrush as Semrush, DataForSEO as its own tool.
// ---------------------------------------------------------------------------

import { keysForDomain, keysForUrl } from "@/lib/backlinks/canonical";
import { commitParsedBacklinks } from "@/lib/backlinks/importer";
import type { BacklinkImportSummary, BacklinkReportType, BacklinkTool, ParsedBacklinkFile, ParsedBacklinkRow } from "@/lib/backlinks/types";

export type ApiSource = "dataforseo" | "ahrefs" | "semrush";

/** One row as the server returns it (backlinkPull.mjs). */
interface ApiRow {
  sourceUrl?: string;
  sourceDomain?: string;
  targetUrl?: string;
  anchor?: string;
  nofollow?: boolean;
  linkType?: string;
  firstSeen?: string | null;
  lastSeen?: string | null;
  lost?: boolean;
  domainRating?: number | null;
  linkCount?: number | null;
  spamScore?: number | null;
}

export interface ApiFetchResult {
  ok: boolean;
  rows: ApiRow[];
  total: number | null;
  pages: number;
  pageCap?: number | null;
  stopped: string | null;
  report: "backlinks" | "refdomains";
  spent: { dataforseoUsd?: number | null; ahrefsUnits?: number | null; semrushUnits?: number | null };
  estimate: { rows: number; label: string };
  message?: string;
}

async function call(target: string, source: ApiSource, perDomain: boolean, limit: number, confirm: boolean, projectId?: string): Promise<ApiFetchResult & { dryRun?: boolean }> {
  // The client goes with the pull so its cost is that client's (Costs, per-client API usage), never the agency's shared costs.
  const qs = new URLSearchParams({ target, source, limit: String(limit), ...(perDomain ? { perDomain: "1" } : {}), ...(confirm ? { confirm: "1" } : {}), ...(projectId ? { client: projectId } : {}) });
  const res = await fetch(`/api/market/backlinks/fetch?${qs}`, { method: "POST" });
  const body = (await res.json().catch(() => null)) as (ApiFetchResult & { dryRun?: boolean }) | null;
  if (!body) throw new Error(`Fetch: HTTP ${res.status}`);
  if (!res.ok && !body.stopped) throw new Error(body.message || `Fetch: HTTP ${res.status}`);
  return body;
}

/** What fetching would cost at most. Calls nothing at the provider. */
export const ownFetchEstimate = (target: string, source: ApiSource, perDomain: boolean, limit: number) => call(target, source, perDomain, limit, false).then((b) => b.estimate);

const TOOL_REPORT: Record<ApiSource, { tool: BacklinkTool; links: BacklinkReportType; domains: BacklinkReportType }> = {
  dataforseo: { tool: "dataforseo", links: "dataforseo_backlinks", domains: "dataforseo_refdomains" },
  ahrefs: { tool: "ahrefs", links: "ahrefs_backlinks", domains: "ahrefs_refdomains" },
  semrush: { tool: "semrush", links: "semrush_backlinks", domains: "semrush_refdomains" },
};

/** A server row as the parsed row an export would have made (canonical keys included), or null when its URL can't be read. */
export function toParsedRow(r: ApiRow, granularity: "link" | "domain"): ParsedBacklinkRow | null {
  const out: ParsedBacklinkRow = { granularity };
  if (granularity === "domain") {
    const raw = r.sourceDomain ?? "";
    const dk = keysForDomain(raw);
    if (!dk.domainKey) return null;
    out.sourceUrlRaw = raw;
    out.sourceDomainKey = dk.domainKey;
    out.sourceRegDomain = dk.regDomain;
    if (r.linkCount != null) out.linkCount = r.linkCount;
  } else {
    const src = r.sourceUrl ? keysForUrl(r.sourceUrl) : null;
    if (!src) return null;
    out.sourceUrlRaw = r.sourceUrl;
    out.sourceUrlKey = src.urlKey;
    out.sourceUrlLenient = src.lenient;
    out.sourceDomainKey = src.domainKey;
    out.sourceRegDomain = src.regDomain;
    const tgt = r.targetUrl ? keysForUrl(r.targetUrl) : null;
    if (tgt) {
      out.targetUrlRaw = r.targetUrl;
      out.targetUrlKey = tgt.urlKey;
      out.linkKey = `${src.urlKey} ${tgt.urlKey}`;
    }
    if (r.anchor) out.anchor = r.anchor;
    if (r.nofollow !== undefined) out.nofollow = r.nofollow;
    if (r.linkType) out.linkType = r.linkType;
    if (r.lost) out.lost = true;
  }
  if (r.firstSeen) out.firstSeen = r.firstSeen;
  if (r.lastSeen) out.lastSeen = r.lastSeen;
  if (typeof r.domainRating === "number") out.domainRating = r.domainRating;
  if (typeof r.spamScore === "number") out.isSpam = r.spamScore >= 50;
  return out;
}

/** The links were fetched and PAID FOR, but saving them in this browser failed: `fetched` still holds them so saving can be tried again at no cost. */
export class BoughtNotSavedError extends Error {
  constructor(
    readonly fetched: ApiFetchResult,
    readonly target: string,
    readonly source: ApiSource,
    cause: unknown,
  ) {
    super(`${fetched.rows.length.toLocaleString("en-US")} links were bought but not saved (${cause instanceof Error ? cause.message : String(cause)}).`);
    this.name = "BoughtNotSavedError";
  }
}

/** Turn what the server fetched into an import file and commit it (no network, no cost): the second half of importOwnFromApi, also the retry of a save that failed. */
export async function saveFetchedOwn(projectId: string, target: string, source: ApiSource, fetched: ApiFetchResult): Promise<BacklinkImportSummary | null> {
  if (!fetched.rows.length) return null;
  const map = TOOL_REPORT[source];
  const granularity = fetched.report === "refdomains" ? "domain" : "link";
  const rows = fetched.rows.map((r) => toParsedRow(r, granularity)).filter((r): r is ParsedBacklinkRow => !!r);
  const today = new Date().toISOString().slice(0, 10);
  const file: ParsedBacklinkFile = {
    fileName: `${source}-api-${target}-${today}`,
    tool: map.tool,
    reportType: fetched.report === "refdomains" ? map.domains : map.links,
    granularity,
    asOf: today,
    rowCount: rows.length,
    truncated: fetched.total != null && fetched.total > rows.length,
    columnsDetected: [],
    unmappedHeaders: [],
    formatConfidence: "exact",
    duplicatesMerged: 0,
    skippedRows: fetched.rows.length - rows.length,
    encoding: "api",
    rows,
  };
  return commitParsedBacklinks(projectId, { files: [file] });
}

/**
 * Fetch the client's own links from an API (SPENDS, inside the server's ceiling) and import them like an export.
 * When the fetch succeeds and the save in this browser then throws, the error is a BoughtNotSavedError that carries the rows: the
 * money is spent, so the caller keeps them and retries saveFetchedOwn instead of fetching (and paying) again.
 * @returns what was fetched and the import summary, or `stopped` when nothing could be fetched.
 */
export async function importOwnFromApi(
  projectId: string,
  target: string,
  source: ApiSource,
  perDomain: boolean,
  limit: number,
): Promise<{ fetched: ApiFetchResult; summary: BacklinkImportSummary | null }> {
  const fetched = await call(target, source, perDomain, limit, true, projectId);
  if (!fetched.rows.length) return { fetched, summary: null };
  try {
    return { fetched, summary: await saveFetchedOwn(projectId, target, source, fetched) };
  } catch (e) {
    throw new BoughtNotSavedError(fetched, target, source, e);
  }
}
