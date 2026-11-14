// ---------------------------------------------------------------------------
// One placement check, run OFF the event loop (round 7, session D).
//
// A page is someone else's HTML, and the vendor sites are frequently the kind
// of thing this app measures: parsing a hostile 5 MB page on the main thread
// can hold every other request (the vault, the whole app) for as long as the
// worst regex takes. So the whole check — the fetch, the link scan, the live
// version, the gzip of the snapshot — runs in a worker thread that the monitor
// kills if it runs past a time limit (the vaultGuards / vaultHashes pattern).
// A check that is killed concludes nothing ("unreachable"), like a page that
// did not answer.
//
// The fetch is companion/net.mjs's safeFetch: the address is checked inside
// the DNS lookup of the socket that connects, so what is checked is what is
// connected to (no rebinding gap), on every redirect hop, with one deadline for
// connect, headers and body and a cap on the decoded body.
// ---------------------------------------------------------------------------

import { isMainThread, parentPort, workerData } from "node:worker_threads";
import zlib from "node:zlib";
import { safeFetch } from "../companion/net.mjs";
import { checkPlacementDetailed } from "../src/lib/placement/checkPlacement.ts";
import { buildLiveVersion, looksUnreadable, resultSignature } from "../src/lib/placement/diff.ts";

export const MAX_PAGE_BYTES = 5 * 1024 * 1024;
/** A page that turns the check away (bot wall, rate limit, outage) says nothing about the link. */
const TURNED_AWAY = (status) => status === 401 || status === 403 || status === 429 || status >= 500;

/**
 * checkPlacement's fetch, on safeFetch. RANKLENS_ALLOW_PRIVATE_FETCH=1 turns
 * the address guard off inside safeFetch, as it does for the companion.
 */
export function createPageFetch({ safe = safeFetch, maxBytes = MAX_PAGE_BYTES + 1024, timeoutMs = 20_000 } = {}) {
  return async function pageFetch(url, init = {}) {
    const r = await safe(url, {
      method: init.method === "HEAD" ? "HEAD" : "GET",
      headers: init.headers,
      redirect: init.redirect === "manual" ? "manual" : "follow",
      timeoutMs,
      maxBytes,
    });
    return {
      status: r.status,
      url: r.url,
      headers: r.headers,
      body: null,
      cancel: () => r.cancel(),
      text: () => r.text({ maxBytes, truncate: true }),
    };
  };
}

const unreachable = (result, error) => ({ ...result, found: false, outcome: "unreachable", error });

/**
 * The check, judged, and — when a live version is wanted — built and its
 * snapshot gzipped. Returns only what the caller keeps: the page's HTML never
 * leaves this function unless it is the gzipped snapshot.
 *
 * @param {{
 *   url: string, domain: string, targetPage?: string, anchorText?: string,
 *   prev?: object, wantVersion?: boolean, noLive?: boolean, now?: number,
 *   live?: { item: object, kit?: object|null, sent?: object|null },
 * }} job
 * @returns {Promise<{ result: object, changed: boolean, version?: object, gz?: Uint8Array }>}
 */
export async function performCheck(job, fetchImpl = createPageFetch()) {
  const detailed = await checkPlacementDetailed(job.url, job.domain, { targetPage: job.targetPage, anchorText: job.anchorText, pointsTo: job.pointsTo, ownListing: job.ownListing, fetchImpl });
  let result = detailed.result;
  const sc = result.statusCode;
  if (result.outcome !== "unreachable" && !result.found) {
    if (sc !== null && TURNED_AWAY(sc)) result = unreachable(result, `the page answered HTTP ${sc}`);
    else if (sc !== null && sc >= 200 && sc < 300) {
      const why = looksUnreadable(detailed.html);
      if (why) result = unreachable(result, `nothing concluded: ${why}`);
    }
  }
  if (result.outcome === "unreachable") return { result, changed: false };
  const changed = resultSignature(job.prev) !== resultSignature(result);
  if (!(job.wantVersion && job.live && (changed || job.noLive))) return { result, changed };
  const version = buildLiveVersion({
    item: job.live.item,
    kit: job.live.kit ?? null,
    sent: job.live.sent ?? null,
    detailed: { ...detailed, result },
    clientDomain: job.domain,
    now: result.checkedAt,
    actor: "monitor",
    evidence: `weekly re-check of ${job.url}`,
  });
  const gz = detailed.html ? new Uint8Array(zlib.gzipSync(Buffer.from(detailed.html, "utf8"), { level: 9 })) : undefined;
  return { result, changed, version, ...(gz ? { gz } : {}) };
}

if (!isMainThread && workerData?.placementJob && parentPort) {
  performCheck(workerData.placementJob).then(
    (r) => parentPort.postMessage({ ok: true, r }),
    (e) => parentPort.postMessage({ ok: false, error: String(e?.message || e) }),
  );
}
