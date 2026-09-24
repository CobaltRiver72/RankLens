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
import { domainKeys } from "@/lib/backlinks/canonical";
import {
  appendMetricResults,
  forBacklinkHosts,
  indexMetricRows,
  metricsHost,
  planImportAppends,
  type MetricWrite,
} from "@/lib/metricsCache";
import { normalizeVendorDomain } from "@/lib/marketplace/ahrefsRefDomains";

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
  /**
   * Rows appended to the shared metrics cache with `source: "import"` — so an
   * imported DR/Traffic is visible in the Backlinks module too, not just here.
   *
   * Lower than `updated` on a re-drop of the same file, and that is the point:
   * an import row is only appended when it says something the newest row for
   * that host doesn't already say. Nothing is ever rewritten or deleted to
   * achieve that (see planImportAppends). Only hosts that are also a Backlinks
   * domain are mirrored at all — the mirror's only reader (see forBacklinkHosts).
   */
  metricRowsLogged: number;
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
 * The marketplace's one domain fold (normalizeVendorDomain — the metrics cache
 * key), applied to both the sheet's domains and the vendors'. This module used
 * to carry a third fold of its own that left ports and trailing dots on, so a
 * sheet cell and the vendor it named could miss each other and a real match was
 * reported as not-in-marketplace.
 */
function normalizeDomain(raw: string | undefined): string | undefined {
  return normalizeVendorDomain(raw) || undefined;
}

/**
 * Mirror the imported numbers into the shared metrics cache, tagged
 * `source: "import"`.
 *
 * TWO INVARIANTS HOLD HERE AND ARE THE REASON THIS IS SAFE:
 *
 *  1. An import row can never satisfy the 30-day TTL. Only `source: "live"`
 *     does (see indexMetricRows / isLiveFresh). So mirroring a CSV makes its
 *     numbers VISIBLE in the Backlinks module without ever letting a sheet of
 *     unknown age stand in for a verified, paid-for check.
 *  2. It writes only to domainMetricsResult. It cannot reach a vendor's
 *     liveDomainRating/liveTraffic — those are set exclusively by
 *     liveVendorMetricPatch(), which refuses a non-live source outright. An
 *     import therefore cannot overwrite a live value, structurally.
 *
 * Run AFTER the vendor bulkPut and outside its transaction on purpose: the
 * vendor rows are the load-bearing write, this is a cache mirror, and a cache
 * write must never be able to roll back real data. A failure here is reported
 * (metricRowsLogged stays 0 and the reason is logged) rather than thrown, for
 * the same reason — losing the metrics import because the mirror hiccuped would
 * be strictly worse than an out-of-date mirror.
 */
async function mirrorImportedMetrics(
  entries: readonly { host: string; dr?: number; traffic?: number }[],
  method: string,
  checkedAt: number,
): Promise<number> {
  const writes: MetricWrite[] = [];
  for (const e of entries) {
    if (!e.host) continue;
    const domainKey = domainKeys(e.host).domainKey;
    if (e.dr !== undefined) {
      writes.push({ domainKey, host: e.host, kind: "dr-free", source: "import", checkedAt, method, domainRating: e.dr });
    }
    if (e.traffic !== undefined) {
      writes.push({ domainKey, host: e.host, kind: "traffic", source: "import", checkedAt, method, orgTraffic: e.traffic });
    }
  }
  if (writes.length === 0) return 0;
  try {
    // Batched for the same reason the vendor bulkPut above is: a 13,665-row
    // export would otherwise hand one anyOf() a 13,665-key array and one
    // bulkAdd a 27,000-row array, in a single unbounded transaction.
    let logged = 0;
    for (let i = 0; i < writes.length; i += WRITE_BATCH_SIZE) {
      // Only hosts the Backlinks module can actually show — see forBacklinkHosts.
      const slice = await forBacklinkHosts(writes.slice(i, i + WRITE_BATCH_SIZE));
      if (slice.length === 0) continue;
      const hosts = [...new Set(slice.map((w) => w.host))];
      const existing = indexMetricRows(await db.domainMetricsResult.where("host").anyOf(hosts).toArray());
      logged += await appendMetricResults(planImportAppends(slice, existing));
    }
    return logged;
  } catch (e) {
    console.warn("[importAhrefsMetrics] metrics-cache mirror skipped:", e instanceof Error ? e.message : e);
    return 0;
  }
}

export async function importAhrefsMetricsCsv(
  csvText: string,
  /**
   * When the export was run, if known (an Ahrefs filename carries it). The
   * numbers are true as of then — and a file only replaces a vendor's numbers
   * when it is at least as new as whatever put them there.
   */
  opts: { observedAt?: number } = {},
): Promise<AhrefsMetricsImportResult> {
  const observedAt = opts.observedAt ?? Date.now();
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
  // Holds only what the FILE said — never a number already on the row — so the
  // cache mirror below can't restate an old value as if this file supplied it.
  const pending = new Map<string, { vendor: LinkVendor; dr?: number; traffic?: number }>();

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

    // A repeated domain: a later row's value wins where it has one, and a blank
    // cell keeps what an earlier row of this same file said.
    const acc = pending.get(existing.id) ?? { vendor: existing };
    if (dr !== undefined) acc.dr = dr;
    if (traffic !== undefined) acc.traffic = traffic;
    pending.set(existing.id, acc);
  }

  // Batched bulkPut rather than one transaction per matched row. Every Dexie
  // write arms the vault's debounced full-database snapshot, so 3,000
  // sequential single-row transactions meant 3,000 scheduleSave() calls against
  // a ~15MB dump — minutes of dev-server work for one logical import.
  //
  // Each batch RE-READS its rows inside its own transaction and carries forward
  // only importDomainRating/importTraffic. The `existing` objects above came
  // from a toArray() taken before parsing, and a 25k-row file can spend minutes
  // between that read and the last batch. Writing those whole stale objects back
  // would revert anything another writer changed in the window — and there is
  // now a writer that touches hundreds of vendor rows in one go:
  // applyLiveMetricsToVendors(), denormalizing a Backlinks sweep. A paid live DR
  // landing mid-import would have been silently undone by a stale full-row put.
  // Two fields in, two fields out; everything else comes from disk.
  //
  // And the file only REPLACES those two when it is at least as new as the
  // numbers on the row (importMetricsAt); an older file still fills a gap.
  // Replacing unconditionally let a months-old export roll newer ones back.
  const updated = pending.size;
  if (updated > 0) {
    const changes = [...pending.values()];
    for (let i = 0; i < changes.length; i += WRITE_BATCH_SIZE) {
      const slice = changes.slice(i, i + WRITE_BATCH_SIZE);
      await db.transaction("rw", db.linkVendor, async () => {
        const current = await db.linkVendor.bulkGet(slice.map((c) => c.vendor.id));
        const toPut: LinkVendor[] = [];
        for (let j = 0; j < slice.length; j++) {
          const row = current[j];
          if (!row) continue; // deleted since the read — never resurrect it
          const { dr, traffic } = slice[j];
          const newer = row.importMetricsAt == null || observedAt >= row.importMetricsAt;
          toPut.push({
            ...row,
            importDomainRating: newer ? (dr ?? row.importDomainRating) : (row.importDomainRating ?? dr),
            importTraffic: newer ? (traffic ?? row.importTraffic) : (row.importTraffic ?? traffic),
            importMetricsAt: newer ? observedAt : row.importMetricsAt,
          });
        }
        if (toPut.length) await db.linkVendor.bulkPut(toPut);
      });
    }
  }

  // The vendor rows are committed at this point; the cache mirror can't take
  // them down with it. Dated as of the export when the filename says, else now —
  // when we LEARNED the number — and the row's `source: "import"` is what stops
  // that timestamp ever being read as evidence of a check.
  const metricRowsLogged = await mirrorImportedMetrics(
    [...pending.values()].map((p) => ({
      host: metricsHost(p.vendor.domain),
      dr: p.dr,
      traffic: p.traffic,
    })),
    "import:ahrefs-metrics-csv",
    observedAt,
  );

  return {
    totalRows: parsed.data.length,
    matched: matchedDomains.size,
    updated,
    matchedDomains: [...matchedDomains],
    notInMarketplace: [...notInMarketplace],
    invalidRows,
    metricRowsLogged,
  };
}
