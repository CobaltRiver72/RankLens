/// <reference lib="webworker" />
import Papa from "papaparse";
import * as XLSX from "xlsx";
import JSZip from "jszip";
import { detectTable, type GscTableType } from "@/lib/import/detect";
import { classifyHeader, coerceInt, coercePosition, coerceDate, isDayFirstColumn, isSearchTypeKey, normHeader, normalizeUrl } from "@/lib/import/normalize";
import { enrichQuery, makeBrandMatcher } from "@/lib/engine/enrich";
import type {
  InputFile,
  ParsedImport,
  ParsedQuery,
  ParsedPage,
  ParsedDate,
  ParsedQueryPage,
  WorkerRequest,
  WorkerResponse,
} from "./messages";

const ctx = self as unknown as DedicatedWorkerGlobalScope;

function post(msg: WorkerResponse) {
  ctx.postMessage(msg);
}

// Fatal, so text that is not UTF-8 is noticed rather than turned into "�".
const decoder = new TextDecoder("utf-8", { fatal: true });

/**
 * Bytes → text, honouring UTF-16.
 *
 * GSC's own exports are UTF-8, but a file that went through Excel's "Unicode
 * Text" (or any Windows tool that says "Unicode") is UTF-16. Decoded as UTF-8
 * that did not fail — it put a NUL between every character, the headers
 * matched nothing, and every row imported as garbage. The byte-order mark says
 * which it is; without one, NULs in the odd bytes are a UTF-16LE giveaway that
 * real UTF-8 text never has.
 */
function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  if (bytes.length >= 4 && bytes[0] !== 0 && bytes[1] === 0 && bytes[3] === 0) return new TextDecoder("utf-16le").decode(bytes);
  try {
    return decoder.decode(bytes);
  } catch {
    // Not UTF-8: a CSV saved by Excel on Windows is Windows-1252, and read as UTF-8 every "é", "ñ" and "ü" in a
    // query or URL became "�" (and a header such as "Posición" stopped matching).
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** A loose table = the rows from one CSV/sheet, plus a name hint. */
interface RawTable {
  name: string;
  rows: string[][];
}

/**
 * What a ZIP may unpack to. A Search Console bulk export unpacks to a few MB; a ZIP that expands to far more would run the tab
 * out of memory half-way through and leave the import stuck, so it is refused before anything is unpacked.
 */
const MAX_UNZIPPED_BYTES = 500 * 1024 * 1024;

function isZip(buffer: ArrayBuffer): boolean {
  const b = new Uint8Array(buffer.slice(0, 2));
  return b[0] === 0x50 && b[1] === 0x4b; // "PK"
}

function parseCsvText(text: string): string[][] {
  const out = Papa.parse<string[]>(text, { header: false, skipEmptyLines: "greedy" });
  return (out.data as string[][]).filter((r) => Array.isArray(r));
}

async function extractTables(file: InputFile): Promise<RawTable[]> {
  const lower = file.name.toLowerCase();

  // Before the ZIP sniff, not after it: an .xlsx IS a ZIP ("PK"), so sniffing
  // first sent every workbook down the archive branch, which found no .csv
  // entries inside it and returned nothing — every Excel import came back as
  // "no GSC tables recognized".
  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    return readXlsx(file.buffer);
  }

  if (lower.endsWith(".zip") || isZip(file.buffer)) {
    const zip = await JSZip.loadAsync(file.buffer);
    // A workbook saved under another extension is still a workbook.
    if (zip.file("[Content_Types].xml") && zip.file("xl/workbook.xml")) return readXlsx(file.buffer);
    const tables: RawTable[] = [];
    const entries = Object.values(zip.files).filter((f) => !f.dir);
    // JSZip reads each entry's unpacked size from the archive's directory (not public API, hence the guard).
    const unzipped = entries.reduce((n, e) => n + ((e as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0), 0);
    if (unzipped > MAX_UNZIPPED_BYTES) {
      throw new Error(`${file.name} unpacks to ${Math.round(unzipped / 1048576)} MB, more than an import can take. A Search Console export is a few MB: is this the right file?`);
    }
    for (const entry of entries) {
      const name = entry.name.split("/").pop() ?? entry.name;
      // macOS Finder's "Compress" adds __MACOSX/._<name> resource forks. They
      // end in .csv too, so they were parsed as tables and their extended-
      // attribute strings landed in the snapshot as queries (or dates).
      if (entry.name.startsWith("__MACOSX/") || name.startsWith("._")) continue;
      const nl = name.toLowerCase();
      if (nl.endsWith(".csv") || nl.endsWith(".tsv") || nl.endsWith(".txt")) {
        tables.push({ name, rows: parseCsvText(decodeText(await entry.async("uint8array"))) });
      } else if (nl.endsWith(".xlsx") || nl.endsWith(".xls")) {
        const buf = await entry.async("arraybuffer");
        tables.push(...readXlsx(buf));
      }
    }
    return tables;
  }

  // plain csv / tsv / txt
  return [{ name: file.name, rows: parseCsvText(decodeText(new Uint8Array(file.buffer))) }];
}

function readXlsx(buffer: ArrayBuffer): RawTable[] {
  // dateNF: a real date cell otherwise comes back in its display format, which
  // SheetJS renders as "4/1/24" for Excel's default short date.
  const wb = XLSX.read(buffer, { type: "array", dateNF: "yyyy-mm-dd" });
  return wb.SheetNames.map((sheetName) => {
    const ws = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1, raw: false, defval: "" });
    return { name: sheetName, rows: rows as string[][] };
  });
}

const METRIC_KINDS = new Set(["clicks", "impressions", "ctr", "position"]);

/**
 * Is this table GSC's Filters.csv (metadata) rather than data?
 *
 * By name alone it swallowed any real table whose file name contained
 * "filter" ("queries_filtered_brand.csv"): its rows were read as filter lines
 * and never imported. The real one is a Filter/Value pair of columns with no
 * metric among them, so the shape has to agree with the name. "filt" also
 * covers the localized names (Filtro, Filtre, Filtri).
 */
function isFiltersTable(name: string, firstRow: unknown[]): boolean {
  const cells = firstRow.map((c) => String(c ?? "")).filter((c) => c.trim() !== "");
  if (cells.length === 0 || cells.length > 2) return false;
  if (cells.some((c) => METRIC_KINDS.has(classifyHeader(c) ?? ""))) return false;
  return /filt/i.test(name) || /^filt/.test(normHeader(cells[0]));
}

/** Find the header row: the first row classifying into >= 2 known field kinds. */
function findHeaderRow(rows: string[][]): number {
  const limit = Math.min(rows.length, 8);
  for (let i = 0; i < limit; i++) {
    const known = rows[i].filter((c) => classifyHeader(String(c)) !== null).length;
    if (known >= 2) return i;
  }
  return rows.length > 0 ? 0 : -1;
}

interface Agg {
  clicks: number;
  impressions: number;
  position: number; // impression-weighted accumulator
  posWeight: number;
}

function mergeInto(map: Map<string, Agg>, key: string, clicks: number, impr: number, pos: number) {
  const cur = map.get(key) ?? { clicks: 0, impressions: 0, position: 0, posWeight: 0 };
  cur.clicks += clicks;
  cur.impressions += impr;
  // Weight average position by impressions (fall back to count when impr is 0).
  const w = impr > 0 ? impr : 1;
  cur.position += pos * w;
  cur.posWeight += w;
  map.set(key, cur);
}

function finalizeCtr(clicks: number, impr: number): number {
  return impr > 0 ? clicks / impr : 0;
}
function finalizePos(agg: Agg): number {
  return agg.posWeight > 0 ? agg.position / agg.posWeight : 0;
}

async function run(req: WorkerRequest): Promise<ParsedImport> {
  const isBranded = makeBrandMatcher(req.brandTerms);

  const queryMap = new Map<string, Agg>();
  const pageMap = new Map<string, Agg>();
  const dateMap = new Map<string, Agg>();
  const qpMap = new Map<string, { query: string; page: string } & Agg>();
  const deviceMap = new Map<string, Agg>();
  const countryMap = new Map<string, Agg>();
  const detected: ParsedImport["detected"] = [];
  const meta: ParsedImport["meta"] = {};
  const seenTables = new Map<string, string>();

  // Flatten every file into raw tables first (for progress accounting).
  post({ type: "progress", pct: 5, message: "Reading files…" });
  const rawTables: RawTable[] = [];
  for (const file of req.files) {
    rawTables.push(...(await extractTables(file)));
  }

  const total = rawTables.length || 1;
  let done = 0;

  for (const table of rawTables) {
    // Filters.csv: not data — it carries the snapshot's search type / date range.
    // Decided on the FIRST row, before the header search below: that search
    // wants two recognizable cells, and a "Date, Last 28 days" filter line has
    // two ("date", and "day" inside "days"), so it became the header and every
    // filter line above it, search type included, was thrown away.
    if (isFiltersTable(table.name, table.rows[0] ?? [])) {
      const filters: string[] = [];
      for (const row of table.rows.slice(1)) {
        const k = String(row[0] ?? "").trim();
        const v = String(row[1] ?? "").trim();
        if (!k) continue;
        filters.push(v ? `${k}: ${v}` : k);
        if (isSearchTypeKey(k)) meta.searchType = v;
      }
      if (filters.length) meta.filters = filters;
      detected.push({ fileName: table.name, type: "unknown", rows: filters.length });
      done++;
      continue;
    }

    const headerIdx = findHeaderRow(table.rows);
    if (headerIdx < 0) {
      detected.push({ fileName: table.name, type: "unknown", rows: 0 });
      done++;
      continue;
    }
    const headers = table.rows[headerIdx].map((h) => String(h));
    const body = table.rows.slice(headerIdx + 1);

    const { type, columns } = detectTable(headers, table.name);

    // The same table twice — Queries.csv picked beside the ZIP it came from, or a file chosen twice — would be SUMMED into itself
    // and double every click and impression, with nothing to say so. An exact copy (same kind, same rows, same totals) is skipped.
    if (columns && type !== "unknown") {
      let c = 0;
      let im = 0;
      for (const row of body) {
        c += coerceInt(row[columns.clicks]);
        im += coerceInt(row[columns.impressions]);
      }
      const fp = `${type}|${body.length}|${c}|${im}|${String(body[0]?.[columns.dimension] ?? "")}|${String(body[body.length - 1]?.[columns.dimension] ?? "")}`;
      const twin = seenTables.get(fp);
      if (twin) {
        detected.push({ fileName: table.name, type, rows: 0, duplicateOf: twin });
        done++;
        continue;
      }
      seenTables.set(fp, table.name);
    }

    let count = 0;
    if (columns && type !== "unknown") {
      // One day-first decision per Dates table, not per cell: "04/05/2024" on
      // its own is ambiguous, the column it sits in usually is not.
      const dayFirst = type === "dates" && isDayFirstColumn(body.map((r) => r[columns.dimension]));
      for (const row of body) {
        const dim = String(row[columns.dimension] ?? "").trim();
        const clicks = coerceInt(row[columns.clicks]);
        const impr = coerceInt(row[columns.impressions]);
        const pos = coercePosition(row[columns.position]);

        if (type === "queries") {
          if (!dim) continue;
          mergeInto(queryMap, dim, clicks, impr, pos);
          count++;
        } else if (type === "pages") {
          if (!dim) continue;
          mergeInto(pageMap, req.normalizeUrls ? normalizeUrl(dim) : dim, clicks, impr, pos);
          count++;
        } else if (type === "dates") {
          const d = coerceDate(dim, dayFirst);
          if (!d) continue;
          mergeInto(dateMap, d, clicks, impr, pos);
          count++;
        } else if (type === "queryPages") {
          const rawPage = String(row[columns.page] ?? "").trim();
          const page = req.normalizeUrls ? normalizeUrl(rawPage) : rawPage;
          if (!dim || !page) continue;
          const key = `${dim}\u0000${page}`;
          const cur = qpMap.get(key) ?? { query: dim, page, clicks: 0, impressions: 0, position: 0, posWeight: 0 };
          cur.clicks += clicks;
          cur.impressions += impr;
          const w = impr > 0 ? impr : 1;
          cur.position += pos * w;
          cur.posWeight += w;
          qpMap.set(key, cur);
          count++;
        } else if (type === "countries") {
          if (!dim) continue;
          mergeInto(countryMap, dim, clicks, impr, pos);
          count++;
        } else if (type === "devices") {
          if (!dim) continue;
          mergeInto(deviceMap, dim, clicks, impr, pos);
          count++;
        }
      }
    }
    detected.push({ fileName: table.name, type, rows: count });
    done++;
    post({
      type: "progress",
      pct: 10 + Math.round((done / total) * 70),
      message: `Parsed ${table.name} (${labelFor(type)})`,
    });
  }

  // Materialize + enrich.
  post({ type: "progress", pct: 85, message: "Scoring & enriching…" });

  const queries: ParsedQuery[] = [];
  for (const [query, agg] of queryMap) {
    const branded = isBranded(query);
    const e = enrichQuery(query, branded, { cities: req.cities, services: req.services });
    queries.push({
      query,
      clicks: agg.clicks,
      impressions: agg.impressions,
      ctr: finalizeCtr(agg.clicks, agg.impressions),
      position: finalizePos(agg),
      branded: e.branded,
      intent: e.intent,
      geo: e.geo,
      modifier: e.modifier,
    });
  }

  const pages: ParsedPage[] = [];
  for (const [page, agg] of pageMap) {
    pages.push({
      page,
      clicks: agg.clicks,
      impressions: agg.impressions,
      ctr: finalizeCtr(agg.clicks, agg.impressions),
      position: finalizePos(agg),
    });
  }

  const dates: ParsedDate[] = [];
  for (const [date, agg] of dateMap) {
    dates.push({
      date,
      clicks: agg.clicks,
      impressions: agg.impressions,
      ctr: finalizeCtr(agg.clicks, agg.impressions),
      position: finalizePos(agg),
    });
  }
  dates.sort((a, b) => a.date.localeCompare(b.date));

  const queryPages: ParsedQueryPage[] = [];
  for (const v of qpMap.values()) {
    queryPages.push({
      query: v.query,
      page: v.page,
      clicks: v.clicks,
      impressions: v.impressions,
      ctr: finalizeCtr(v.clicks, v.impressions),
      position: v.posWeight > 0 ? v.position / v.posWeight : 0,
    });
  }

  const breakdown = (map: Map<string, Agg>) =>
    [...map.entries()].map(([key, agg]) => ({
      key,
      clicks: agg.clicks,
      impressions: agg.impressions,
      ctr: finalizeCtr(agg.clicks, agg.impressions),
      position: finalizePos(agg),
    }));
  const devices = breakdown(deviceMap);
  const countries = breakdown(countryMap).sort((a, b) => b.clicks - a.clicks);

  const rangeStart = dates.length ? dates[0].date : undefined;
  const rangeEnd = dates.length ? dates[dates.length - 1].date : undefined;

  // GSC's manual export caps the Queries table at 1,000 rows.
  if (queries.length >= 1000) meta.queriesCapped = true;

  post({ type: "progress", pct: 100, message: "Done" });
  return { queries, pages, dates, queryPages, devices, countries, detected, rangeStart, rangeEnd, meta };
}

function labelFor(type: GscTableType): string {
  return (
    {
      queries: "Queries",
      pages: "Pages",
      dates: "Dates",
      countries: "Countries",
      devices: "Devices",
      queryPages: "Query × Page",
      unknown: "unrecognized",
    } as const
  )[type];
}

ctx.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  if (e.data?.type !== "parse") return;
  try {
    const result = await run(e.data);
    post({ type: "done", result });
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
