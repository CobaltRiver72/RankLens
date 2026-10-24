/// <reference lib="webworker" />
// Backlinks worker — two CPU-heavy jobs off the main thread (mirrors
// parse.worker.ts). "parse" decodes/detects/normalizes/dedupes uploaded export
// files into ParsedBacklinkFile[]; "reconcile" runs the pure matching engine.
// All Dexie I/O stays on the main thread (see importer.ts).

import Papa from "papaparse";
import * as XLSX from "xlsx";
import JSZip from "jszip";
import { decodeSmart, headerDelimiter } from "@/lib/backlinks/decode";
import {
  classifyBacklinkHeader,
  detectBacklinkTable,
  detectNonBacklinkKind,
  headerPreview,
} from "@/lib/backlinks/detect";
import { keysForUrl, keysForDomain } from "@/lib/backlinks/canonical";
import { coerceBool, coerceDateTime, coerceNumberLocale } from "@/lib/backlinks/coerce";
import { reconcile } from "@/lib/backlinks/reconcile";
import { GSC_TABLE_CAP, GSC_LINKS_CAP } from "@/lib/backlinks/types";
import type {
  BacklinkColumnMap,
  BacklinkFormat,
  BacklinkManualMapping,
  BacklinkReportType,
  BacklinkWorkerRequest,
  BacklinkWorkerResponse,
  LinkGranularity,
  ParsedBacklinkFile,
  ParsedBacklinkImport,
  ParsedBacklinkRow,
} from "@/lib/backlinks/types";
import type { InputFile } from "@/lib/worker/messages";

const ctx = self as unknown as DedicatedWorkerGlobalScope;

function post(msg: BacklinkWorkerResponse): void {
  ctx.postMessage(msg);
}

/** One decoded table: the rows from a CSV/sheet, plus a name hint + encoding. */
interface RawTable {
  name: string;
  rows: string[][];
  encoding: string;
}

function isZip(buffer: ArrayBuffer): boolean {
  const b = new Uint8Array(buffer.slice(0, 2));
  return b[0] === 0x50 && b[1] === 0x4b; // "PK"
}

function parseCsvText(text: string): string[][] {
  const out = Papa.parse<string[]>(text, { header: false, skipEmptyLines: "greedy", delimiter: headerDelimiter(text) });
  return (out.data as string[][]).filter((r) => Array.isArray(r));
}

function readXlsx(buffer: ArrayBuffer): RawTable[] {
  const wb = XLSX.read(buffer, { type: "array" });
  return wb.SheetNames.map((sheetName) => {
    const ws = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: "" });
    return { name: sheetName, rows: rows as string[][], encoding: "utf-8" };
  });
}

async function extractTables(file: InputFile): Promise<RawTable[]> {
  const lower = file.name.toLowerCase();

  // Excel FIRST: .xlsx is itself a ZIP (PK magic), so the zip branch would
  // swallow it, find no CSV entries among the OOXML parts, and silently import
  // NOTHING — every direct Excel upload no-op'd.
  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    return readXlsx(file.buffer);
  }

  if (lower.endsWith(".zip") || isZip(file.buffer)) {
    const zip = await JSZip.loadAsync(file.buffer);
    const tables: RawTable[] = [];
    const entries = Object.values(zip.files).filter((f) => !f.dir);
    for (const entry of entries) {
      const name = entry.name.split("/").pop() ?? entry.name;
      const nl = name.toLowerCase();
      if (nl.endsWith(".csv") || nl.endsWith(".tsv") || nl.endsWith(".txt")) {
        const buf = await entry.async("arraybuffer");
        const { text, encoding } = decodeSmart(buf);
        tables.push({ name, rows: parseCsvText(text), encoding });
      } else if (nl.endsWith(".xlsx") || nl.endsWith(".xls")) {
        const buf = await entry.async("arraybuffer");
        tables.push(...readXlsx(buf));
      }
    }
    return tables;
  }

  const { text, encoding } = decodeSmart(file.buffer);
  return [{ name: file.name, rows: parseCsvText(text), encoding }];
}

/** First row classifying into >= 2 known backlink field kinds (else 0 / -1). */
function findHeaderRow(rows: string[][]): number {
  const limit = Math.min(rows.length, 8);
  for (let i = 0; i < limit; i++) {
    const known = rows[i].filter((c) => classifyBacklinkHeader(String(c)) !== null).length;
    if (known >= 2) return i;
  }
  return rows.length > 0 ? 0 : -1;
}

/** Per-reportType row cap → `truncated` flag. Crawler tools have no cap. */
function capFor(reportType: BacklinkReportType): number {
  switch (reportType) {
    case "gsc_top_linking_sites":
    case "gsc_top_target_pages":
    case "gsc_top_linking_text":
      return GSC_TABLE_CAP;
    case "gsc_latest_links":
    case "gsc_sample_links":
      return GSC_LINKS_CAP;
    default:
      return Infinity;
  }
}

/** Granularity per report type (mirrors the FORMAT_RULES table in detect.ts). Used for manual mappings. */
const GRANULARITY_BY_REPORT: Record<BacklinkReportType, LinkGranularity> = {
  gsc_top_linking_sites: "domain",
  gsc_top_target_pages: "targetPage",
  gsc_top_linking_text: "link",
  gsc_latest_links: "sourcePage",
  gsc_sample_links: "sourcePage",
  ahrefs_backlinks: "link",
  ahrefs_refdomains: "domain",
  semrush_backlinks: "link",
  semrush_refdomains: "domain",
  mangools_backlinks: "link",
  // Fetched through DataForSEO's API (lib/backlinks/apiImport.ts), never detected in a file.
  dataforseo_backlinks: "link",
  dataforseo_refdomains: "domain",
  manual_links: "sourcePage",
};

// --- rel + value helpers ----------------------------------------------------

interface TypeFlags {
  nofollow?: boolean;
  ugc?: boolean;
  sponsored?: boolean;
  linkType?: string;
}

/** Parse an Ahrefs/Semrush single "Type" column (may be comma-joined). */
function parseTypeColumn(raw: unknown): TypeFlags {
  const s = String(raw ?? "").toLowerCase();
  const out: TypeFlags = {};
  if (!s) return out;
  if (s.includes("nofollow")) out.nofollow = true;
  else if (s.includes("dofollow")) out.nofollow = false;
  if (s.includes("ugc")) out.ugc = true;
  if (s.includes("sponsor")) out.sponsored = true;
  for (const t of ["redirect", "image", "frame", "form", "text"]) {
    if (s.includes(t)) {
      out.linkType = t;
      break;
    }
  }
  return out;
}

function cell(row: string[], columns: BacklinkColumnMap, field: keyof BacklinkColumnMap): string {
  const idx = columns[field];
  if (idx === undefined) return "";
  return String(row[idx] ?? "").trim();
}

function orBool(a: boolean | undefined, b: boolean | undefined): boolean | undefined {
  if (a === true || b === true) return true;
  if (a === undefined && b === undefined) return undefined;
  return false;
}
function minDate(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a < b ? a : b;
}
function maxDate(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a > b ? a : b;
}

// --- Row mapping ------------------------------------------------------------

/** Map one body row through the detected column map into a ParsedBacklinkRow (null when no usable url/domain). */
function buildRow(fmt: BacklinkFormat, headers: string[], row: string[]): ParsedBacklinkRow | null {
  const { columns, granularity } = fmt;
  const out: ParsedBacklinkRow = { granularity };

  // Identity keys.
  if (granularity === "domain") {
    const raw = cell(row, columns, "sourceDomain");
    if (!raw) return null;
    const dk = keysForDomain(raw);
    if (!dk.domainKey) return null;
    out.sourceUrlRaw = raw;
    out.sourceDomainKey = dk.domainKey;
    out.sourceRegDomain = dk.regDomain;
  } else if (granularity === "targetPage") {
    const raw = cell(row, columns, "targetUrl");
    const keys = raw ? keysForUrl(raw) : null;
    if (!keys) return null;
    out.targetUrlRaw = raw;
    out.targetUrlKey = keys.urlKey;
  } else {
    // "link" | "sourcePage" — always need a source URL.
    const srcRaw = cell(row, columns, "sourceUrl");
    const srcKeys = srcRaw ? keysForUrl(srcRaw) : null;
    if (!srcKeys) return null;
    out.sourceUrlRaw = srcRaw;
    out.sourceUrlKey = srcKeys.urlKey;
    out.sourceUrlLenient = srcKeys.lenient;
    out.sourceDomainKey = srcKeys.domainKey;
    out.sourceRegDomain = srcKeys.regDomain;

    if (granularity === "link") {
      const tgtRaw = cell(row, columns, "targetUrl");
      const tgtKeys = tgtRaw ? keysForUrl(tgtRaw) : null;
      if (tgtKeys) {
        out.targetUrlRaw = tgtRaw;
        out.targetUrlKey = tgtKeys.urlKey;
        out.linkKey = out.sourceUrlKey + " " + tgtKeys.urlKey;
      }
    }
  }

  // Attributes.
  const anchor = cell(row, columns, "anchor");
  if (anchor) out.anchor = anchor;

  // rel: explicit boolean columns win; else fall back to the single "Type" column.
  const typeFlags = columns.linkType !== undefined ? parseTypeColumn(cell(row, columns, "linkType")) : {};
  const nf = columns.nofollow !== undefined ? coerceBool(cell(row, columns, "nofollow")) : typeFlags.nofollow;
  const ugc = columns.ugc !== undefined ? coerceBool(cell(row, columns, "ugc")) : typeFlags.ugc;
  const spon = columns.sponsored !== undefined ? coerceBool(cell(row, columns, "sponsored")) : typeFlags.sponsored;
  if (nf !== undefined) out.nofollow = nf;
  if (ugc !== undefined) out.ugc = ugc;
  if (spon !== undefined) out.sponsored = spon;
  if (typeFlags.linkType) out.linkType = typeFlags.linkType;

  const firstSeen = coerceDateTime(cell(row, columns, "firstSeen"));
  if (firstSeen) out.firstSeen = firstSeen;
  const lastSeen = coerceDateTime(cell(row, columns, "lastSeen"));
  if (lastSeen) out.lastSeen = lastSeen;

  const lostRaw = cell(row, columns, "lostStatus");
  if (lostRaw) {
    // Boolean lost columns (Mangools "Flag: Deleted" = true/false) must be read
    // as booleans — otherwise the literal string "false" reads as truthy and
    // marks every row lost. A non-boolean value (Ahrefs "Lost status" reason /
    // date) still means the link is lost.
    const lostBool = coerceBool(lostRaw);
    if (lostBool !== false) {
      out.lost = true;
      const lostDate = coerceDateTime(lostRaw);
      if (lostDate) out.lostDate = lostDate;
    }
  }

  const dr = coerceNumberLocale(cell(row, columns, "domainRating"));
  if (dr !== undefined) out.domainRating = dr;
  const ur = coerceNumberLocale(cell(row, columns, "urlRating"));
  if (ur !== undefined) out.urlRating = ur;
  const as = coerceNumberLocale(cell(row, columns, "authorityScore"));
  if (as !== undefined) out.pageAscore = as;
  const cf = coerceNumberLocale(cell(row, columns, "citationFlow"));
  if (cf !== undefined) out.citationFlow = cf;
  const tf = coerceNumberLocale(cell(row, columns, "trustFlow"));
  if (tf !== undefined) out.trustFlow = tf;
  const ext = coerceNumberLocale(cell(row, columns, "externalLinks"));
  if (ext !== undefined) out.externalLinks = ext;
  const intl = coerceNumberLocale(cell(row, columns, "internalLinks"));
  if (intl !== undefined) out.internalLinks = intl;
  const lc = coerceNumberLocale(cell(row, columns, "linkCount"));
  if (lc !== undefined) out.linkCount = lc;
  const tc = coerceNumberLocale(cell(row, columns, "targetCount"));
  if (tc !== undefined) out.targetCount = tc;
  const dt = coerceNumberLocale(cell(row, columns, "domainTraffic"));
  if (dt !== undefined) out.domainTraffic = dt;
  const pt = coerceNumberLocale(cell(row, columns, "pageTraffic"));
  if (pt !== undefined) out.pageTraffic = pt;
  const lig = coerceNumberLocale(cell(row, columns, "linksInGroup"));
  if (lig !== undefined) out.linksInGroup = lig;
  if (columns.isSpam !== undefined) {
    const spam = coerceBool(cell(row, columns, "isSpam"));
    if (spam !== undefined) out.isSpam = spam;
  }
  const refTitle = cell(row, columns, "referringTitle");
  if (refTitle) out.referringTitle = refTitle;
  const platform = cell(row, columns, "platform");
  if (platform) out.platform = platform;

  // Preserve any column not claimed by the map, verbatim.
  const used = new Set(Object.values(columns));
  const extra: Record<string, string | number> = {};
  for (let i = 0; i < headers.length; i++) {
    if (used.has(i)) continue;
    const v = String(row[i] ?? "").trim();
    if (!v) continue;
    extra[headers[i] || `col${i}`] = v;
  }
  if (Object.keys(extra).length) out.extra = extra;

  return out;
}

/** In-file dedupe key by granularity. */
function dedupeKey(r: ParsedBacklinkRow): string | null {
  if (r.granularity === "link") return r.linkKey ?? (r.sourceUrlKey ? "s:" + r.sourceUrlKey : null);
  if (r.granularity === "domain") return r.sourceDomainKey ? "d:" + r.sourceDomainKey : null;
  if (r.granularity === "targetPage") return r.targetUrlKey ? "t:" + r.targetUrlKey : null;
  return r.sourceUrlKey ? "s:" + r.sourceUrlKey : null;
}

/** Merge a duplicate row into the kept one (min/max dates, OR rel, prefer non-lost, backfill). */
function mergeRow(into: ParsedBacklinkRow, from: ParsedBacklinkRow): void {
  into.firstSeen = minDate(into.firstSeen, from.firstSeen);
  into.lastSeen = maxDate(into.lastSeen, from.lastSeen);
  into.nofollow = orBool(into.nofollow, from.nofollow);
  into.ugc = orBool(into.ugc, from.ugc);
  into.sponsored = orBool(into.sponsored, from.sponsored);
  into.lost = into.lost === true && from.lost === true; // non-lost wins
  const backfill: (keyof ParsedBacklinkRow)[] = [
    "anchor",
    "linkType",
    "domainRating",
    "urlRating",
    "pageAscore",
    // Mangools/Majestic metrics — omitting them here silently wiped CF/TF (the
    // very columns LinkMiner is fingerprinted by) whenever duplicate rows merged.
    "citationFlow",
    "trustFlow",
    "lostDate",
    "externalLinks",
    "internalLinks",
    "domainTraffic",
    "pageTraffic",
    "linksInGroup",
    "isSpam",
    "referringTitle",
    "platform",
    "targetUrlRaw",
    "targetUrlKey",
    "linkKey",
  ];
  for (const k of backfill) {
    if (into[k] === undefined && from[k] !== undefined) (into as Record<string, unknown>)[k] = from[k];
  }
  if (from.linkCount !== undefined) into.linkCount = Math.max(into.linkCount ?? 0, from.linkCount);
  if (from.targetCount !== undefined) into.targetCount = Math.max(into.targetCount ?? 0, from.targetCount);
  if (from.extra) into.extra = { ...(from.extra ?? {}), ...(into.extra ?? {}) };
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

interface ExtractResult {
  rows: ParsedBacklinkRow[];
  duplicatesMerged: number;
  skippedRows: number;
  asOf?: string;
}

/** Map + in-file dedupe every body row through a format. Shared by auto-detect and manual mapping. */
function extractRows(fmt: BacklinkFormat, headers: string[], body: string[][]): ExtractResult {
  const dedupe = new Map<string, ParsedBacklinkRow>();
  let duplicatesMerged = 0;
  let skippedRows = 0;
  let asOf: string | undefined;

  for (const row of body) {
    const parsed = buildRow(fmt, headers, row);
    if (!parsed) {
      skippedRows++;
      continue;
    }
    asOf = maxDate(asOf, parsed.lastSeen);
    const key = dedupeKey(parsed);
    if (key === null) {
      skippedRows++;
      continue;
    }
    const existing = dedupe.get(key);
    if (existing) {
      mergeRow(existing, parsed);
      duplicatesMerged++;
    } else {
      dedupe.set(key, parsed);
    }
  }

  return { rows: [...dedupe.values()], duplicatesMerged, skippedRows, asOf };
}

/** Build the finished ParsedBacklinkFile from a resolved format + extracted rows. */
function fileFromFormat(table: RawTable, fmt: BacklinkFormat, bodyLength: number, ex: ExtractResult): ParsedBacklinkFile {
  return {
    fileName: table.name,
    tool: fmt.tool,
    reportType: fmt.reportType,
    granularity: fmt.granularity,
    asOf: ex.asOf ?? today(),
    rowCount: ex.rows.length,
    truncated: bodyLength >= capFor(fmt.reportType),
    columnsDetected: Object.keys(fmt.columns),
    unmappedHeaders: fmt.unmappedHeaders,
    formatConfidence: fmt.formatConfidence,
    duplicatesMerged: ex.duplicatesMerged,
    skippedRows: ex.skippedRows,
    encoding: table.encoding,
    rows: ex.rows,
  };
}

/**
 * Parse one table into a ParsedBacklinkFile (or null when it's junk).
 *  - Auto-recognized formats: unchanged behavior.
 *  - Unrecognized + no manualMapping: emit tool:null with headers + sampleRows
 *    so the UI can offer a manual column-mapping grid.
 *  - Unrecognized + a manualMapping: extract rows via the caller's mapping,
 *    exactly like an auto-detected format.
 */
function parseTable(table: RawTable, manualMapping?: BacklinkManualMapping): ParsedBacklinkFile | null {
  const headerIdx = findHeaderRow(table.rows);
  if (headerIdx < 0) return null;
  const headers = table.rows[headerIdx].map((h) => String(h));
  const body = table.rows.slice(headerIdx + 1).filter((r) => r.some((c) => String(c ?? "").trim() !== ""));

  const fmt = manualMapping ? null : detectBacklinkTable(headers, table.name);

  // Auto-recognized (unchanged path).
  if (fmt) {
    return fileFromFormat(table, fmt, body.length, extractRows(fmt, headers, body));
  }

  // Manual mapping supplied by the UI → extract as if auto-detected. Header row
  // and indices align with headerPreview (what the UI mapped against).
  if (manualMapping) {
    const preview = headerPreview(table.rows);
    if (preview.headerRowIndex < 0) return null;
    const mapHeaders = preview.headers;
    const mapBody = table.rows
      .slice(preview.headerRowIndex + 1)
      .filter((r) => r.some((c) => String(c ?? "").trim() !== ""));
    const used = new Set(Object.values(manualMapping.columns));
    const manualFmt: BacklinkFormat = {
      tool: manualMapping.tool,
      reportType: manualMapping.reportType,
      granularity: GRANULARITY_BY_REPORT[manualMapping.reportType],
      columns: manualMapping.columns,
      formatConfidence: "manual",
      unmappedHeaders: mapHeaders.filter((_, i) => !used.has(i)),
    };
    return fileFromFormat(table, manualFmt, mapBody.length, extractRows(manualFmt, mapHeaders, mapBody));
  }

  // Unrecognized and no mapping → surface header + sample rows for the mapping UI.
  const preview = headerPreview(table.rows);
  if (preview.headerRowIndex < 0 || preview.headers.length < 2 || preview.sample.length === 0) {
    // Still flag a wrong-file-type (e.g. GSC performance export) so the UI can
    // guide the user even when there aren't enough rows for a mapping preview.
    const kind = detectNonBacklinkKind(headers, table.name);
    if (!kind) return null;
    return {
      fileName: table.name,
      tool: null,
      reportType: null,
      granularity: "link",
      rowCount: 0,
      truncated: false,
      columnsDetected: headers,
      unmappedHeaders: headers,
      formatConfidence: "manual",
      duplicatesMerged: 0,
      skippedRows: 0,
      encoding: table.encoding,
      notBacklinks: kind,
      rows: [],
    };
  }
  // A recognizable non-backlink export (e.g. GSC "Performance on Search"): tell
  // the user it's the wrong file type rather than offering a pointless mapping.
  const notBacklinks = detectNonBacklinkKind(preview.headers, table.name);
  return {
    fileName: table.name,
    tool: null,
    reportType: null,
    granularity: "link",
    rowCount: 0,
    truncated: false,
    columnsDetected: preview.headers,
    unmappedHeaders: preview.headers,
    formatConfidence: "manual",
    duplicatesMerged: 0,
    skippedRows: 0,
    encoding: table.encoding,
    headers: preview.headers,
    sampleRows: preview.sample,
    ...(notBacklinks ? { notBacklinks } : {}),
    rows: [],
  };
}

/** Stub for a file/table we could not read at all — keeps it visible in review. */
function unreadableStub(name: string, reason: string): ParsedBacklinkFile {
  return {
    fileName: name,
    tool: null,
    reportType: null,
    granularity: "link",
    rowCount: 0,
    truncated: false,
    columnsDetected: [],
    unmappedHeaders: [],
    formatConfidence: "manual",
    duplicatesMerged: 0,
    skippedRows: 0,
    encoding: "unknown",
    parseNote: reason,
    rows: [],
  };
}

async function runParse(
  files: InputFile[],
  manualMappings?: Record<string, BacklinkManualMapping>,
): Promise<ParsedBacklinkImport> {
  post({ type: "progress", pct: 5, message: "Reading files…" });

  const tables: RawTable[] = [];
  const out: ParsedBacklinkFile[] = [];

  // NEVER let a dropped file vanish silently — a file that yields no tables at
  // all (empty, unreadable archive, corrupt workbook) still gets a stub row so
  // the review list accounts for everything the user handed us.
  for (const file of files) {
    // One corrupt archive or workbook used to throw out of the whole batch and
    // take the good files with it; it is reported as its own unreadable row.
    let extracted: RawTable[];
    try {
      extracted = await extractTables(file);
    } catch (err) {
      out.push(unreadableStub(file.name, err instanceof Error ? err.message : String(err)));
      continue;
    }
    if (extracted.length === 0) out.push(unreadableStub(file.name, "no readable table found in this file"));
    tables.push(...extracted);
  }

  const total = tables.length || 1;
  let done = 0;

  for (const table of tables) {
    const parsed = parseTable(table, manualMappings?.[table.name]);
    // Same rule per table: junk (no header row / too little data) is reported,
    // not dropped.
    out.push(parsed ?? unreadableStub(table.name, "no usable header/data rows"));
    done++;
    post({
      type: "progress",
      pct: 10 + Math.round((done / total) * 85),
      message: parsed
        ? `Parsed ${parsed.fileName} (${parsed.reportType ?? "unrecognized"}) — ${parsed.rowCount} rows`
        : `Could not read ${table.name}`,
    });
  }

  post({ type: "progress", pct: 100, message: "Done" });
  return { files: out };
}

ctx.onmessage = (e: MessageEvent<BacklinkWorkerRequest>) => {
  const req = e.data;
  void (async () => {
    try {
      if (req.type === "parse") {
        const result = await runParse(req.files, req.manualMappings);
        post({ type: "parsed", result });
      } else if (req.type === "reconcile") {
        post({ type: "progress", pct: 10, message: "Reconciling links across tools…" });
        const result = reconcile(req.input);
        post({ type: "progress", pct: 100, message: "Done" });
        post({ type: "reconciled", result });
      }
    } catch (err) {
      post({ type: "error", message: err instanceof Error ? err.message : String(err) });
    }
  })();
};
