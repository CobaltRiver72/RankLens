// ---------------------------------------------------------------------------
// Ahrefs referring-domains export → an import PLAN. Pure: parses text,
// classifies against the vendors already on file, and computes what a run
// would cost. No database writes, no network, no React.
//
// It is deliberately the ONLY place the quota cost of an import is derived.
// `plan.pricingQueue` is the array the confirm dialog counts, the array the run
// record stores verbatim, and the array the runner iterates — one array, one
// number, one gate. A second place that recomputed "which domains need
// pricing" is exactly how the quota shown and the quota spent drift apart.
//
// Real header shape, byte-verified against the user's own exports:
//   #,Domain,Is spam,DR,Dofollow ref. domains,Dofollow linked domains,
//   Traffic ,Keywords ,Links to target,New links,Lost links,Dofollow links,
//   First seen,Lost                                          (CRLF endings)
// Note the TRAILING SPACES on "Traffic " and "Keywords ". Columns are matched
// by trimmed+lowercased header name and read back via the file's real header
// string, so the spaces are handled without anyone having to remember them.
//
// "Dofollow ref. domains" is deliberately NOT mapped onto vendor.refDomains —
// it is a dofollow subset, not total referring domains, and writing it there
// would quietly understate every vendor it touched.
// ---------------------------------------------------------------------------

import Papa from "papaparse";
import type { LinkVendor } from "@/lib/marketplace/types";
import { vendorIsRejected, vendorNeedsData, vendorPriceCheckedBefore } from "@/lib/marketplace/types";
import { extractDomainFromFilename, extractScanTimestampFromFilename } from "@/lib/marketplace/backlinkScanLog";
import { metricsHost } from "@/lib/metricsCache";

/**
 * The canonical bare-domain fold for the marketplace — and it is, literally, the
 * metrics cache key: lowercase, no scheme, no `www.`, no path, and also no port,
 * userinfo, query or trailing dot, returning "" for anything that isn't
 * host-shaped at all.
 *
 * It used to be its own shorter fold, which kept "example.com:443",
 * "example.com?ref=1" and "example.com." as three different vendor keys that
 * the cache (metricsHost) all read as example.com. A vendor, a queued lookup
 * and a paid Ahrefs check could then disagree about which domain they were
 * about. One function cannot disagree with itself.
 */
export function normalizeVendorDomain(raw: string | undefined): string {
  return metricsHost(raw);
}

/**
 * Whether a folded value can be a vendor domain at all: host-shaped (the fold
 * already returns "" otherwise) AND ending in a label that contains a letter.
 * Every real TLD does, punycode and Unicode ones included; "1.2", "45.5" and IP
 * addresses don't, and those are exactly what a pasted spreadsheet column is
 * full of. Unicode letters on purpose — the ASCII-only check this replaces
 * dropped the directory's IDN vendors (амикс.рф, bañonysanchez.com) out of every
 * import as "unusable".
 */
export function isVendorDomain(d: string): boolean {
  return d !== "" && /\p{L}/u.test(d.slice(d.lastIndexOf(".") + 1));
}

/**
 * The ASCII (punycode) form of a host, for the wire. vendor.domain keeps IDNs in
 * Unicode, but a provider is only guaranteed to understand the ASCII form — and
 * one it rejects fails the whole 100-domain batch it sits in. Hosts that are
 * already ASCII come back unchanged.
 */
export function toAsciiHost(d: string): string {
  try {
    return new URL(`http://${d}`).hostname || d;
  } catch {
    return d;
  }
}

/**
 * Decode an exported file's bytes by what they ARE, not by assuming UTF-8.
 *
 * File.text() always decodes UTF-8, and Ahrefs' "UTF-16 (for Excel)" export is
 * UTF-16LE with a byte-order mark and tab-separated — so every such file read as
 * NUL-riddled garbage and was rejected with "no Domain column", which is a lie
 * about a perfectly good export. The BOM says which encoding it is; a BOM-less
 * UTF-16 file shows itself as a NUL after every ASCII character. Papa detects
 * the tab delimiter on its own once the text is right.
 */
export function decodeCsvBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  const n = Math.min(bytes.length, 200);
  let oddNuls = 0;
  for (let i = 1; i < n; i += 2) if (bytes[i] === 0) oddNuls += 1;
  if (n >= 8 && oddNuls >= (n / 2) * 0.8) return new TextDecoder("utf-16le").decode(bytes);
  // TextDecoder strips a UTF-8 BOM itself, exactly as File.text() did.
  return new TextDecoder("utf-8").decode(bytes);
}

/** A dropped/picked export as text, whichever of UTF-8 or UTF-16 it was saved in. */
export async function readCsvFile(file: Blob): Promise<string> {
  return decodeCsvBytes(new Uint8Array(await file.arrayBuffer()));
}

export interface RefDomainRow {
  domain: string;
  /** Ahrefs Domain Rating from this export, if the column had a value. */
  dr?: number;
  /** Ahrefs estimated organic traffic from this export, if the column had a value. */
  organicTraffic?: number;
}

export interface ParsedRefDomains {
  /** The file's own TARGET domain, parsed from the Ahrefs filename (www-stripped) — the site whose backlink profile this is. */
  targetDomain?: string;
  /** When the export was run, from the filename's `_YYYY-MM-DD_HH-MM-SS` suffix. */
  scannedAt?: number;
  /** Deduped by bare domain, first occurrence wins for DR/Traffic. */
  rows: RefDomainRow[];
  totalRows: number;
  /** Rows whose Domain cell was blank or didn't reduce to anything domain-shaped. */
  unusableRows: number;
  /** Rows dropped as a duplicate of an earlier row in the same file. */
  duplicateRows: number;
}

const DOMAIN_ALIASES = ["domain", "referring domain", "root domain"];
const DR_ALIASES = ["dr", "domain rating"];
const TRAFFIC_ALIASES = ["traffic", "domain traffic", "organic traffic"];

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase();
}

function findColumn(headerMap: Map<string, string>, aliases: readonly string[]): string | undefined {
  for (const alias of aliases) {
    const real = headerMap.get(alias);
    if (real) return real;
  }
  return undefined;
}

/**
 * Blank/unparseable → undefined ("the file didn't say"), so the caller falls
 * back to whatever is on file. A parsed `0` is a REAL value and comes back as
 * 0 — a DR-0 domain is a meaningful fact, and a truthiness check would erase it.
 */
function parseMetric(raw: string | undefined): number | undefined {
  if (raw == null) return undefined;
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  const n = Number(trimmed.replace(/,/g, ""));
  return Number.isNaN(n) ? undefined : n;
}

export function parseRefDomainsCsv(csvText: string, filename: string): ParsedRefDomains {
  const parsed = Papa.parse<Record<string, string>>(csvText, { header: true, skipEmptyLines: "greedy" });
  const fields = parsed.meta.fields ?? [];

  const headerMap = new Map<string, string>();
  for (const f of fields) {
    const norm = normalizeHeader(f);
    if (!headerMap.has(norm)) headerMap.set(norm, f); // first occurrence wins on a duplicate header
  }

  const domainCol = findColumn(headerMap, DOMAIN_ALIASES);
  if (!domainCol) {
    throw new Error(
      `"${filename}" has no Domain column — this importer expects an Ahrefs referring-domains export (Domain, DR, Traffic).`,
    );
  }
  const drCol = findColumn(headerMap, DR_ALIASES);
  const trafficCol = findColumn(headerMap, TRAFFIC_ALIASES);

  const rows: RefDomainRow[] = [];
  const seen = new Set<string>();
  let unusableRows = 0;
  let duplicateRows = 0;

  for (const raw of parsed.data) {
    const domain = normalizeVendorDomain(raw[domainCol]);
    if (!isVendorDomain(domain)) {
      unusableRows += 1;
      continue;
    }
    if (seen.has(domain)) {
      duplicateRows += 1;
      continue;
    }
    seen.add(domain);
    rows.push({
      domain,
      dr: parseMetric(drCol ? raw[drCol] : undefined),
      organicTraffic: parseMetric(trafficCol ? raw[trafficCol] : undefined),
    });
  }

  return {
    targetDomain: extractDomainFromFilename(filename),
    scannedAt: extractScanTimestampFromFilename(filename),
    rows,
    totalRows: parsed.data.length,
    unusableRows,
    duplicateRows,
  };
}

// --- classification --------------------------------------------------------

export interface ClassifyOptions {
  /** Import metrics + tags only — spend nothing. The escape hatch that makes a 25k-row file free. */
  skipPricing?: boolean;
  /**
   * Also re-ask LinkDetective about domains it has ALREADY answered "no
   * pricing" for (bucket 2b). Off by default: 11,267 of the live database's
   * 11,834 unpriced rows are confirmed LinkDetective misses, and re-asking them
   * on every import is ~11k quota spent to be told the same thing again.
   */
  includeAlreadyAsked?: boolean;
}

export interface ImportPlan {
  /** Already a vendor WITH pricing — metrics + tags only, never re-priced. */
  bucketPricedExisting: string[];
  /** Already a vendor, no pricing, LinkDetective never asked — worth the quota. */
  bucketUnpricedNeverAsked: string[];
  /** Already a vendor, no pricing, LinkDetective already said no — opt-in only. */
  bucketUnpricedAlreadyAsked: string[];
  /** Not in the marketplace at all — added, then priced. */
  bucketNew: string[];
  /** Already rejected — metrics + tags only, NEVER priced, at any file size or opt-in. */
  bucketRejected: string[];
  /**
   * Exactly what will be sent to LinkDetective, deduped, in chunk order.
   * `pricingQueue.length` IS the quota cost. Nothing else computes it.
   */
  pricingQueue: string[];
  /** Every usable domain from the file — the set phase 1 writes metrics + tags for, whatever pricing does. */
  metricsDomains: string[];
  unusableRows: number;
  duplicateRows: number;
  totalRows: number;
  /** How many rows this import ADDS to the marketplace (= bucketNew.length), for the row-growth warning. */
  newRowCount: number;
  /** Upstream LinkDetective calls the queue implies — a throughput figure, NOT the cost. */
  upstreamCalls: number;
}

/**
 * Quota is billed PER DOMAIN, not per call. The live account shows ~15,300
 * consumed against 14,643 vendor rows; per-call billing would imply ~15,300
 * batch calls ≈ 1.5M domains looked up, which never happened. So the cost the
 * dialog gates on is `pricingQueue.length`, and upstream call count is shown
 * separately as "how long this will take", never as "what this costs".
 */
export const LD_DOMAINS_PER_CALL_FOR_ESTIMATE = 100;

export function classifyImport(
  rows: readonly RefDomainRow[],
  vendors: readonly LinkVendor[],
  opts: ClassifyOptions = {},
  meta: { unusableRows?: number; duplicateRows?: number; totalRows?: number } = {},
): ImportPlan {
  const byDomain = new Map<string, LinkVendor>();
  for (const v of vendors) {
    const key = normalizeVendorDomain(v.domain);
    // First wins, so a (currently non-existent) duplicate-domain pair resolves
    // deterministically instead of by table order.
    if (key && !byDomain.has(key)) byDomain.set(key, v);
  }

  const bucketPricedExisting: string[] = [];
  const bucketUnpricedNeverAsked: string[] = [];
  const bucketUnpricedAlreadyAsked: string[] = [];
  const bucketNew: string[] = [];
  const bucketRejected: string[] = [];
  const metricsDomains: string[] = [];

  for (const r of rows) {
    const existing = byDomain.get(r.domain);
    // Rejected is tested BEFORE anything else and never reaches pricingQueue,
    // at any file size, with or without includeAlreadyAsked. Re-importing the
    // competitor report that surfaced a junk site in the first place is the
    // exact moment this has to hold: without it, every re-import re-buys an
    // answer for a site already ruled out, which is the chore the reject
    // verdict exists to end.
    //
    // It still collects metrics + tags (both free, both local): if the verdict
    // is ever reversed with the star, the row should be current rather than
    // carrying whatever numbers it had on the day it was buried.
    if (existing && vendorIsRejected(existing)) {
      bucketRejected.push(r.domain);
      metricsDomains.push(r.domain);
      continue;
    }
    metricsDomains.push(r.domain);
    if (!existing) {
      bucketNew.push(r.domain);
    } else if (!vendorNeedsData(existing)) {
      bucketPricedExisting.push(r.domain);
    } else if (vendorPriceCheckedBefore(existing)) {
      bucketUnpricedAlreadyAsked.push(r.domain);
    } else {
      bucketUnpricedNeverAsked.push(r.domain);
    }
  }

  const pricingQueue = opts.skipPricing
    ? []
    : [
        ...bucketNew,
        ...bucketUnpricedNeverAsked,
        ...(opts.includeAlreadyAsked ? bucketUnpricedAlreadyAsked : []),
      ];

  return {
    bucketPricedExisting,
    bucketUnpricedNeverAsked,
    bucketUnpricedAlreadyAsked,
    bucketNew,
    bucketRejected,
    pricingQueue,
    metricsDomains,
    unusableRows: meta.unusableRows ?? 0,
    duplicateRows: meta.duplicateRows ?? 0,
    totalRows: meta.totalRows ?? rows.length,
    newRowCount: bucketNew.length,
    upstreamCalls: Math.ceil(pricingQueue.length / LD_DOMAINS_PER_CALL_FOR_ESTIMATE),
  };
}

/** Row lookup by domain, so the runner can pair a queued domain back to its CSV DR/Traffic without a linear scan. */
export function indexRows(rows: readonly RefDomainRow[]): Map<string, RefDomainRow> {
  const m = new Map<string, RefDomainRow>();
  for (const r of rows) if (!m.has(r.domain)) m.set(r.domain, r);
  return m;
}
