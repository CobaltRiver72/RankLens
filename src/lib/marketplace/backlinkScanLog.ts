// ---------------------------------------------------------------------------
// Backlink scan log — tracks WHICH marketplace vendors already had a full
// Ahrefs backlink-profile pull done (Referring domains, Backlinks, etc.),
// and WHEN, purely from the FILENAMES of exports you've already downloaded —
// e.g. "obsessedgarage.com-refdomains-subdomains_2026-08-11_13-51-36.csv".
// File CONTENT is never read here; Ahrefs' own export filenames already
// encode everything this needs (the target domain, and usually a date/time),
// so this is just a bulk filename parse + match, not an import.
//
// Deliberately match-only, same invariant as importAhrefsMetrics.ts: a
// domain parsed out of a filename that isn't already a vendor here is
// reported back and never added as a new row — this is a top-up on vendors
// you're already tracking, not another way to grow the marketplace.
// ---------------------------------------------------------------------------

import { db } from "@/lib/db";
import { canonicalHost } from "@/lib/metricsCache";

const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,24}$/;

/**
 * Ahrefs' own export filenames are consistently `<domain>-<report-slug>` or
 * `<domain>-<report-slug>_<YYYY-MM-DD>_<HH-MM-SS>` — hyphens throughout the
 * domain+slug portion, an underscore ONLY ever introduced right before the
 * date/time suffix. Domains can legitimately contain hyphens themselves
 * (e.g. "clean-garage.com"), so this can't just split on the first hyphen —
 * instead it scans every ".<letters>" boundary left to right and keeps the
 * LONGEST prefix that's still a syntactically valid domain, which handles
 * both simple TLDs ("example.com-refdomains") and compound ones
 * ("example.co.uk-refdomains") the same way without guessing which hyphen
 * actually separates the domain from the report slug.
 *
 * The `www.` strip at the end is not cosmetic — it was a silent bug. Ahrefs
 * names an export after the property as configured, so real files in the user's
 * Downloads are literally "www.xpel.com-refdomains-subdomains_….csv" and
 * "www.cornerstonetint.com-refdomains-….csv", while EVERY writer of
 * vendor.domain stores the bare form (0 of 14,643 live rows carry a `www.`).
 * Without the fold, byDomain.get("www.xpel.com") could never hit: those files
 * logged nothing and were reported as "no matching vendor", which reads as
 * "you don't track that site" rather than "the lookup key was wrong".
 */
export function extractDomainFromFilename(rawName: string): string | undefined {
  const withoutExt = rawName.replace(/\.(csv|xlsx?|tsv|txt|json)$/i, "");
  const beforeDateSuffix = withoutExt.split("_")[0]; // drops "_2026-08-11_13-51-36" if present
  const lower = beforeDateSuffix.toLowerCase();

  let best: string | undefined;
  const tldBoundary = /\.[a-z]{2,24}(?=[^a-z0-9]|$)/g;
  let m: RegExpExecArray | null;
  while ((m = tldBoundary.exec(lower))) {
    const candidate = lower.slice(0, m.index + m[0].length);
    if (DOMAIN_RE.test(candidate)) best = candidate;
  }
  // Applied AFTER the longest-valid-prefix scan, not before: "www.xpel.com" has
  // to validate as a domain on its own for the scan to select it at all.
  return best?.replace(/^www\./, "") || undefined;
}

/** Parses the "_YYYY-MM-DD_HH-MM-SS" suffix Ahrefs appends, as local time — the actual moment you ran the export, more accurate than "now" if you're logging a batch you downloaded earlier. */
export function extractScanTimestampFromFilename(rawName: string): number | undefined {
  const m = rawName.match(/_(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})/);
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s] = m;
  const ms = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)).getTime();
  return Number.isNaN(ms) ? undefined : ms;
}

export interface AhrefsScanLogResult {
  totalFiles: number;
  /** Filenames whose detected domain matched an existing vendor (whether or not the logged date actually advanced — see `updated`). Same count as matchedDomains.length. */
  matched: number;
  /** Of the matched files, how many actually moved lastBacklinkScanAt forward (a re-upload of an older/duplicate file is matched but not updated). */
  updated: number;
  /** The vendor domains this batch actually recognized and logged — so you can confirm exactly which sites it processed, not just a count. */
  matchedDomains: string[];
  /** Domains detected in a filename that aren't an existing vendor — never added, only reported, so you can check the filename or paste them into "Look up domains" if they're worth adding. */
  noMatchingVendor: string[];
  /** Filenames that didn't have a domain-shaped prefix at all — check they're really Ahrefs exports. */
  noDomainDetected: string[];
}

export async function logBacklinkScansFromFilenames(filenames: string[]): Promise<AhrefsScanLogResult> {
  const rows = await db.linkVendor.toArray();
  // Canonical keys: a filename names a domain in ASCII, and the IDN vendors
  // stored before hosts were punycoded carry the Unicode spelling.
  const byDomain = new Map(rows.map((v) => [canonicalHost(v.domain), v] as const));

  let updated = 0;
  const matchedDomains: string[] = [];
  const noMatchingVendor: string[] = [];
  const noDomainDetected: string[] = [];

  for (const name of filenames) {
    const domain = extractDomainFromFilename(name);
    if (!domain) {
      noDomainDetected.push(name);
      continue;
    }
    const vendor = byDomain.get(domain);
    if (!vendor) {
      noMatchingVendor.push(domain);
      continue; // never db.linkVendor.add — match-only, by design
    }
    matchedDomains.push(domain);
    const scannedAt = extractScanTimestampFromFilename(name) ?? Date.now();
    if (vendor.lastBacklinkScanAt != null && vendor.lastBacklinkScanAt >= scannedAt) {
      continue; // already have an equally- or more-recent scan logged — don't regress it
    }
    await db.linkVendor.update(vendor.id, { lastBacklinkScanAt: scannedAt, lastBacklinkScanFile: name });
    vendor.lastBacklinkScanAt = scannedAt; // keep the in-memory map current — a duplicate domain across two files in the same batch must compare against the just-written value, not a stale pre-batch snapshot
    updated += 1;
  }

  return { totalFiles: filenames.length, matched: matchedDomains.length, updated, matchedDomains, noMatchingVendor, noDomainDetected };
}
