// ---------------------------------------------------------------------------
// Where a URL actually goes, and by what route.
//
// Built for the case the rest of the module cannot answer: two domains, one
// 301'd to the other, and a date when that 301 comes off. Until then every
// backlink pointing at the old domain still counts; afterwards the ones that
// land on a redirect that no longer exists count for nothing. Deciding what to
// keep means seeing, per target URL, how many links point at it and where it
// resolves TODAY — including the hops in between, because a chain through a
// domain you are retiring breaks differently from a direct hop.
//
// GLOBAL, not per-project, and deliberately so. "tintamerica.com/x redirects to
// decotinting.com/y" is a fact about the web, not about a client, and the whole
// point is to see it from either side — from the project that owns the old
// domain and from the project that owns the new one.
//
// Costs nothing: plain HTTP through the companion, no metered API. It can be
// re-run as often as you like, which matters when the answer is expected to
// change on a known date.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { companionPost } from "@/lib/backlinks/companionClient";
import { pollDomainJob, PartialJobError, type ProgressFn } from "@/lib/backlinks/domainMetrics";
import { keysForUrl } from "@/lib/backlinks/canonical";

/** One stop on the journey. */
export interface RedirectHop {
  url: string;
  status: number;
  /** Raw Location header, when this hop redirected. */
  location?: string;
}

export interface RedirectResult {
  /** urlKey of the STARTING url — stable across re-checks, so a re-trace replaces. */
  id: string;
  url: string;
  chain: RedirectHop[];
  finalUrl?: string;
  finalStatus?: number;
  /** True when the chain came back to somewhere it had already been. */
  loop?: boolean;
  checkedAt: number;
  error?: string;
}

/** What the companion hands back for one item. */
interface TraceJobResult {
  id: string;
  url: string;
  chain: RedirectHop[];
  finalUrl?: string;
  finalStatus?: number;
  loop?: boolean;
  checkedAt?: number;
  error?: string;
}

/** Redirect hops, i.e. chain length minus the final non-redirecting stop. */
export function hopCount(r: RedirectResult): number {
  return r.chain.filter((h) => h.status >= 300 && h.status < 400).length;
}

/** The host a URL ends up on, for "did this leave the domain" questions. */
export function hostOf(url: string | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).host.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

/** True when the chain ends somewhere useful — a real page, not a 404 or a loop. */
export function landsWell(r: RedirectResult): boolean {
  return !r.error && !r.loop && typeof r.finalStatus === "number" && r.finalStatus >= 200 && r.finalStatus < 300;
}

/**
 * Trace a batch of URLs and store the results.
 *
 * Partial results are written even when the run is interrupted, for the same
 * reason the Ahrefs runs bank theirs: a result already fetched should not have
 * to be fetched again. Nothing is charged here, but a 500-URL trace is still
 * several minutes of somebody's afternoon.
 */
export async function traceUrls(
  urls: string[],
  onProgress?: ProgressFn,
): Promise<{ traced: number; errors: number }> {
  const items: { id: string; pageUrl: string }[] = [];
  const seen = new Set<string>();
  for (const raw of urls) {
    const k = keysForUrl(raw);
    if (!k || seen.has(k.urlKey)) continue;
    seen.add(k.urlKey);
    // id IS the urlKey: the companion echoes it back, and it is what the row is
    // stored under, so the answer cannot attach to the wrong URL.
    items.push({ id: k.urlKey, pageUrl: raw });
  }
  if (items.length === 0) return { traced: 0, errors: 0 };

  onProgress?.(1, `Tracing ${items.length} URL(s)…`);
  const { jobId } = await companionPost<{ jobId: string }>("/v1/jobs", {
    kind: "redirect-trace",
    items,
    settings: { concurrency: 4, perHostDelayMs: 500 },
  });

  try {
    const status = await pollDomainJob<TraceJobResult>(jobId, onProgress, "Tracing");
    return await store(status.results);
  } catch (e) {
    if (e instanceof PartialJobError && e.results.length > 0) {
      const saved = await store(e.results as TraceJobResult[]);
      throw new PartialJobError(
        `${e.message} Kept ${saved.traced} trace(s).`,
        e.results,
        e.total,
      );
    }
    throw e;
  }
}

async function store(results: readonly TraceJobResult[]): Promise<{ traced: number; errors: number }> {
  const rows: RedirectResult[] = results.map((r) => ({
    id: r.id,
    url: r.url,
    chain: Array.isArray(r.chain) ? r.chain : [],
    finalUrl: r.finalUrl,
    finalStatus: r.finalStatus,
    loop: r.loop,
    checkedAt: r.checkedAt ?? Date.now(),
    error: r.error,
  }));
  await db.redirectResult.bulkPut(rows);
  return { traced: rows.length, errors: rows.filter((r) => r.error).length };
}

/** urlKey → latest trace, for the read-time merge in the view. */
export async function redirectMap(): Promise<Map<string, RedirectResult>> {
  const rows = await db.redirectResult.toArray();
  return new Map(rows.map((r) => [r.id, r]));
}
