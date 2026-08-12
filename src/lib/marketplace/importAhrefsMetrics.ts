// ---------------------------------------------------------------------------
// Import DR/Traffic metrics from an Ahrefs report export ("Referring
// domains", "Best by links", etc.) into vendors already sitting in the Link
// Marketplace. Ahrefs' own report types don't agree on column order — or
// even which columns they include — so every column is looked up BY HEADER
// NAME (case-insensitive, trimmed), never by position.
//
// Deliberately MATCH-ONLY, unlike importCsv.ts's price-sheet import: this
// module never calls db.linkVendor.add/bulkAdd. A sheet row only ever
// refreshes importDomainRating/importTraffic on a vendor that's already on
// file; a domain from the sheet with no matching vendor is reported back
// (see notInMarketplace) and otherwise dropped — never inserted as a new
// row. That's an explicit product requirement, not an oversight: this is a
// metrics top-up for vendors the agency already tracks, not another way to
// grow the marketplace.
// ---------------------------------------------------------------------------

import Papa from "papaparse";
import { db } from "@/lib/db";
import type { LinkVendor } from "@/lib/marketplace/types";
import { bareDomain } from "@/lib/backlinks/companionSync";

/** Rows per bulkPut. Matches the bulk importer's batch size for the same reason: bounded transaction size, one save-schedule per batch. */
const WRITE_BATCH_SIZE = 1000;

export interface AhrefsMetricsImportResult {
  totalRows: number;
  /** DISTINCT vendor domains this file matched (whether or not the row carried a usable DR/Traffic value). Same count as matchedDomains.length. */
  matched: number;
  /** Of the matched vendors, how many actually got a new importDomainRating/importTraffic written (excludes matches where no row had either value). */
  updated: number;
  /** The vendor domains this file actually recognized, deduped — so a caller combining several files can show exactly what got processed, not just a count. */
  matchedDomains: string[];
  /**
   * Domains from the sheet that aren't vendors in the marketplace — never
   * added, only reported. DEDUPED, deliberately: this used to push one entry
   * per sheet row, so a 13,665-row export with no matches handed a
   * 13,665-element array to DomainListBanner, which renders `domains.join("\n")`
   * straight into the DOM when expanded. The count is also more honest deduped —
   * "N domains you don't track", not "N rows that didn't match".
   */
  notInMarketplace: string[];
  /** Rows whose domain cell was empty or didn't normalize to anything usable. */
  invalidRows: number;
}

const DOMAIN_ALIASES = ["domain", "referring domain", "root domain"];
const DR_ALIASES = ["dr", "domain rating"];
const TRAFFIC_ALIASES = ["traffic", "domain traffic", "organic traffic"];

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase();
}

/** First alias that actually has a column in this file wins — same convention as importCsv.ts's `pick`. */
function findColumn(headerMap: Map<string, string>, aliases: readonly string[]): string | undefined {
  for (const alias of aliases) {
    const real = headerMap.get(alias);
    if (real) return real;
  }
  return undefined;
}

/**
 * Strip commas + surrounding whitespace, then parse. Blank or unparseable
 * comes back as `undefined` ("not provided" — the caller falls back to
 * whatever's already on file); a parsed `0` is a real, valid value and is
 * returned as `0` — never treat it as missing via a truthiness check.
 */
function parseMetric(raw: string | undefined): number | undefined {
  if (raw == null) return undefined;
  const trimmed = raw.trim();
  if (trimmed === "") return undefined;
  const n = Number(trimmed.replace(/,/g, ""));
  return Number.isNaN(n) ? undefined : n;
}

/**
 * Same bare-domain normalizer companionSync.ts uses elsewhere in the app,
 * applied to both the sheet's domains and the vendors' — plus a lowercase
 * fold, since vendor.domain is stored bare-lowercase but a pasted sheet cell
 * isn't guaranteed to be. `bareDomain` only strips scheme/`sc-domain:`/
 * trailing-slash, so a `www.` prefix is stripped here too — every other
 * writer of vendor.domain (importCsv.ts, linkDetective.ts, the manual "Add
 * vendor" handler) strips it before ever storing a domain, so a sheet value
 * like "www.example.com" (plausible on per-backlink exports, which this
 * module explicitly supports via the "referring domain" header alias) must
 * fold down to the same bare form or a real match gets reported as
 * not-in-marketplace instead of refreshing its DR/Traffic.
 */
function normalizeDomain(raw: string | undefined): string | undefined {
  const bare = bareDomain(raw?.trim());
  if (!bare) return undefined;
  const lower = bare.toLowerCase().replace(/^www\./, "");
  return lower || undefined;
}

export async function importAhrefsMetricsCsv(csvText: string): Promise<AhrefsMetricsImportResult> {
  const parsed = Papa.parse<Record<string, string>>(csvText, { header: true, skipEmptyLines: "greedy" });
  const fields = parsed.meta.fields ?? [];

  const headerMap = new Map<string, string>();
  for (const f of fields) {
    const norm = normalizeHeader(f);
    if (!headerMap.has(norm)) headerMap.set(norm, f); // first occurrence wins on a duplicate header
  }

  const domainCol = findColumn(headerMap, DOMAIN_ALIASES);
  if (!domainCol) {
    throw new Error("Couldn't find a Domain column in this file.");
  }
  const drCol = findColumn(headerMap, DR_ALIASES);
  const trafficCol = findColumn(headerMap, TRAFFIC_ALIASES);
  if (!drCol && !trafficCol) {
    throw new Error("Couldn't find a DR or Traffic column in this file — nothing to import.");
  }

  const existingRows = await db.linkVendor.toArray();
  const byDomain = new Map(
    existingRows.map((v) => [normalizeDomain(v.domain) ?? v.domain, v] as const),
  );

  let invalidRows = 0;
  // Both deduped: a per-backlink export can name the same domain hundreds of
  // times, and these arrays are rendered into the DOM by DomainListBanner.
  const matchedDomains = new Set<string>();
  const notInMarketplace = new Set<string>();
  // Keyed by vendor id, so a report that lists the same domain twice collapses
  // to ONE write carrying the merged result rather than two racing writes.
  const pending = new Map<string, LinkVendor>();

  for (const row of parsed.data) {
    const normalized = normalizeDomain(row[domainCol]);
    if (!normalized) {
      invalidRows += 1;
      continue;
    }

    const existing = byDomain.get(normalized);
    if (!existing) {
      notInMarketplace.add(normalized);
      continue; // never db.linkVendor.add/bulkAdd — match-only, by design
    }

    matchedDomains.add(normalized);
    const dr = parseMetric(drCol ? row[drCol] : undefined);
    const traffic = parseMetric(trafficCol ? row[trafficCol] : undefined);
    if (dr === undefined && traffic === undefined) continue; // matched, but nothing new to write this row

    const mergedDr = dr ?? existing.importDomainRating;
    const mergedTraffic = traffic ?? existing.importTraffic;
    // Mutating the cached `existing` object (shared via byDomain across every
    // row of this run) is what keeps a repeated domain correct: a second row's
    // blank-DR/blank-Traffic fallback must read the value the first row set,
    // not the stale pre-import snapshot.
    existing.importDomainRating = mergedDr;
    existing.importTraffic = mergedTraffic;
    pending.set(existing.id, existing);
  }

  // ONE bulkPut instead of one transaction per matched row. Every Dexie write
  // arms the vault's debounced full-database snapshot, so 3,000 sequential
  // single-row transactions meant 3,000 scheduleSave() calls against a ~15MB
  // dump — minutes of dev-server work to accomplish one logical import.
  const updated = pending.size;
  if (updated > 0) {
    const rows = [...pending.values()];
    for (let i = 0; i < rows.length; i += WRITE_BATCH_SIZE) {
      await db.linkVendor.bulkPut(rows.slice(i, i + WRITE_BATCH_SIZE));
    }
  }

  return {
    totalRows: parsed.data.length,
    matched: matchedDomains.size,
    updated,
    matchedDomains: [...matchedDomains],
    notInMarketplace: [...notInMarketplace],
    invalidRows,
  };
}
