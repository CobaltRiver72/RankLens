// ---------------------------------------------------------------------------
// Backlink classification — pure rule engine.
//
// Maps a link's presence/verification signals to a LinkBucket + Confidence +
// a human-readable reason trail. First matching rule wins.
//
// TWO HARD SEO RULES enforced here:
//   1. rel (nofollow/ugc/sponsored) NEVER changes the bucket — nofollow links
//      DO appear in GSC's Links report, so presence classification is
//      independent of rel.
//   2. The substring "not indexed" may ONLY appear in reasons for the two
//      verified buckets (crawler-indexed / crawler-not-indexed). For an
//      unverified crawler-only link, absence from GSC is "not in GSC export"
//      and its index state is "index status unknown" — never "not indexed".
//
// See docs/Backlinks-Reconciliation-Plan.md §4 and src/lib/backlinks/types.ts.
// ---------------------------------------------------------------------------

import type { LinkBucket, Confidence, GscPresence } from "@/lib/backlinks/types";

export interface ClassifyInput {
  gsc: GscPresence;
  inAhrefs: boolean;
  inSemrush: boolean;
  inMangools?: boolean;
  inDataforseo?: boolean;
  nofollow: boolean;
  ugc: boolean;
  sponsored: boolean;
  pageIndexed?: boolean;
  pageNoindex?: boolean;
  gscTruncated: boolean;
}

export interface ClassifyResult {
  bucket: LinkBucket;
  confidence: Confidence;
  reasons: string[];
}

const TRUNCATED_REASON = "GSC export truncated — absence is weak evidence";

/**
 * Classify a link/domain entity from its reconciled presence + verification
 * signals. Pure: no I/O, deterministic for a given input.
 */
export function classify(input: ClassifyInput): ClassifyResult {
  const {
    gsc,
    inAhrefs,
    inSemrush,
    inMangools,
    inDataforseo,
    nofollow,
    ugc,
    sponsored,
    pageIndexed,
    pageNoindex,
    gscTruncated,
  } = input;
  const crawler = inAhrefs || inSemrush || inMangools === true || inDataforseo === true;
  const reasons: string[] = [];

  const gscReason = gsc === "url" ? "in GSC export (url)" : "domain-level GSC match";
  const pushCrawler = (): void => {
    if (inAhrefs) reasons.push("in Ahrefs");
    if (inSemrush) reasons.push("in Semrush");
    if (inMangools) reasons.push("in Mangools");
    if (inDataforseo) reasons.push("in DataForSEO");
  };
  const pushRel = (): void => {
    reasons.push(nofollow ? "nofollow" : "dofollow");
    if (ugc) reasons.push("ugc");
    if (sponsored) reasons.push("sponsored");
  };

  // Rule 1: in GSC AND in a crawler tool → confirmed.
  if (gsc !== "none" && crawler) {
    reasons.push(gscReason);
    pushCrawler();
    return { bucket: "confirmed", confidence: gsc === "url" ? "high" : "medium", reasons };
  }

  // Rule 2: in GSC only (no crawler) → gsc-only.
  if (gsc !== "none" && !crawler) {
    reasons.push(gscReason);
    return { bucket: "gsc-only", confidence: gsc === "url" ? "high" : "medium", reasons };
  }

  // Rules 3–5 are crawler-only (gsc === "none" && crawler).
  // Rule 3: crawler-only, linking page VERIFIED indexed → crawler-indexed.
  if (crawler && pageIndexed === true) {
    pushCrawler();
    reasons.push("linking page indexed (verified)");
    let confidence: Confidence = "high";
    if (gscTruncated) {
      reasons.push(TRUNCATED_REASON);
      confidence = "medium"; // cap: truncation weakens the "absent from GSC" evidence
    }
    return { bucket: "crawler-indexed", confidence, reasons };
  }

  // Rule 4: crawler-only, linking page VERIFIED not indexed → crawler-not-indexed.
  if (crawler && (pageIndexed === false || pageNoindex === true)) {
    pushCrawler();
    if (pageIndexed === false) reasons.push("linking page not indexed (verified)");
    if (pageNoindex === true) reasons.push("noindex directive (verified)");
    const confidence: Confidence = pageIndexed === false && pageNoindex === true ? "high" : "medium";
    if (gscTruncated) reasons.push(TRUNCATED_REASON);
    return { bucket: "crawler-not-indexed", confidence, reasons };
  }

  // Rule 5: crawler-only, unverified (pageIndexed === undefined) → crawler-unverified.
  if (crawler) {
    pushCrawler();
    reasons.push("not in GSC export");
    reasons.push("index status unknown");
    pushRel();
    if (gscTruncated) reasons.push(TRUNCATED_REASON);
    return { bucket: "crawler-unverified", confidence: "low", reasons };
  }

  // Defensive: neither GSC nor crawler — this entity should not exist.
  reasons.push("no presence");
  return { bucket: "crawler-unverified", confidence: "low", reasons };
}
