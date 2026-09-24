// ---------------------------------------------------------------------------
// One combined "import Ahrefs stuff" entry point, instead of separate
// buttons for "parse the file content for DR/Traffic metrics" and "log a
// backlink scan from the filename" — a single Ahrefs export like
// "obsessedgarage.com-refdomains-subdomains_2026-08-11_13-51-36.csv"
// genuinely carries BOTH signals at once: the target domain in its own
// filename, and a list of OTHER domains (the ones linking to that target)
// with their own DR/Traffic inside the file content. Neither signal implies
// or excludes the other, so both are attempted for EVERY file, independently:
//
//   - filename → target domain + date  → logBacklinkScansFromFilenames()
//   - content  → many-domain metrics   → importAhrefsMetricsCsv() (best-effort;
//                                         a file that isn't shaped like a
//                                         metrics sheet — or isn't text/CSV
//                                         at all — just contributes nothing
//                                         on this side, no error surfaced)
//
// Still match-only throughout: neither underlying function ever adds a new
// vendor row, only updates ones already in the marketplace.
// ---------------------------------------------------------------------------

import { importAhrefsMetricsCsv } from "@/lib/marketplace/importAhrefsMetrics";
import { logBacklinkScansFromFilenames, extractScanTimestampFromFilename } from "@/lib/marketplace/backlinkScanLog";
import { readCsvFile } from "@/lib/marketplace/ahrefsRefDomains";

export interface AhrefsFilesImportResult {
  totalFiles: number;
  /** Filenames whose target domain got a backlink-scan date logged or refreshed. */
  scanLogUpdated: number;
  /** Files whose CONTENT was recognized as a multi-domain metrics sheet (Domain + DR/Traffic columns) — not every file will be; that's fine, the filename-based scan log above still covers it. */
  metricsFilesRecognized: number;
  /** Vendor DR/Traffic updates written from file content, summed across every recognized metrics file. */
  metricsUpdated: number;
  /**
   * Rows mirrored into the shared metrics cache with `source: "import"`, so this
   * export's DR/Traffic is visible in the Backlinks module too. Never a check:
   * an import row cannot satisfy the 30-day TTL that gates an Ahrefs spend, so
   * a stale sheet can't stand in for a verified number. 0 on a re-drop of the
   * same file — an import row is appended only when it says something new.
   */
  metricRowsLogged: number;
  /** Every domain this batch recognized either way — from a filename target or a metrics-sheet row — deduped. Direct answer to "which websites did this actually process." */
  matchedDomains: string[];
  /** Domains recognized (from a filename or a sheet row) that aren't an existing vendor — never added, only reported. Deduped. */
  notInMarketplace: string[];
  /** Filenames with no domain-shaped prefix AND no recognizable metrics-sheet content — check they're really Ahrefs exports. */
  unrecognized: string[];
}

export async function importAhrefsFiles(files: File[]): Promise<AhrefsFilesImportResult> {
  // Pass 1: filename → target domain + date, attempted for every file regardless of content.
  const scanLog = await logBacklinkScansFromFilenames(files.map((f) => f.name));

  // Pass 2: content → many-domain metrics, best-effort per file. A file that
  // doesn't parse as one (wrong shape, or genuinely unreadable/binary) just
  // contributes nothing here — its filename-based result from pass 1 stands
  // on its own.
  let metricsFilesRecognized = 0;
  let metricsUpdated = 0;
  let metricRowsLogged = 0;
  const metricsMatchedDomains: string[] = [];
  const metricsNotInMarketplace: string[] = [];
  const contentUnrecognized = new Set<string>();

  for (const file of files) {
    try {
      // UTF-16 exports decoded as what they are (see decodeCsvBytes), and dated
      // as of the export itself so an old file can't roll newer numbers back.
      const text = await readCsvFile(file);
      const res = await importAhrefsMetricsCsv(text, { observedAt: extractScanTimestampFromFilename(file.name) });
      metricsFilesRecognized += 1;
      metricsUpdated += res.updated;
      metricRowsLogged += res.metricRowsLogged;
      metricsMatchedDomains.push(...res.matchedDomains);
      metricsNotInMarketplace.push(...res.notInMarketplace);
    } catch {
      contentUnrecognized.add(file.name);
    }
  }

  // A file only counts as fully "unrecognized" if BOTH passes had nothing to
  // say about it — i.e. its filename had no domain (present in
  // scanLog.noDomainDetected) AND its content didn't parse as a metrics sheet.
  const noDomainInFilename = new Set(scanLog.noDomainDetected);
  const unrecognized = files
    .map((f) => f.name)
    .filter((name) => noDomainInFilename.has(name) && contentUnrecognized.has(name));

  const matchedDomains = [...new Set([...scanLog.matchedDomains, ...metricsMatchedDomains])];
  const notInMarketplace = [...new Set([...scanLog.noMatchingVendor, ...metricsNotInMarketplace])];

  return {
    totalFiles: files.length,
    scanLogUpdated: scanLog.updated,
    metricsFilesRecognized,
    metricsUpdated,
    metricRowsLogged,
    matchedDomains,
    notInMarketplace,
    unrecognized,
  };
}
