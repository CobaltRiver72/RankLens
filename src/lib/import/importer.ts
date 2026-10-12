import { db, uid, type Snapshot, type SourceType, type QueryRow, type PageRow, type DateRow, type QueryPageRow, type DeviceRow, type CountryRow } from "@/lib/db";
import type { ParsedImport, WorkerRequest, WorkerResponse, InputFile } from "@/lib/worker/messages";
import { normalizeDomain } from "@/lib/projectDomain";

export interface ImportOptions {
  projectId: string;
  files: File[] | InputFile[];
  brandTerms: string[];
  cities?: string[];
  services?: string[];
  label: string;
  sourceType: SourceType;
  rangeStart?: string;
  rangeEnd?: string;
  /** Consolidate www/non-www + strip tracking params so the same page merges. */
  normalizeUrls?: boolean;
  onProgress?: (pct: number, message: string) => void;
  /** Cancels the import: the parse worker is stopped and nothing is saved. */
  signal?: AbortSignal;
  /** The client's matched domain (projectDomain). When most of the file's page URLs are on another site, confirmOtherDomain is asked first. */
  domain?: string;
  /** Asked when the export looks like another site's; false = nothing is saved. Without it such an import is refused. */
  confirmOtherDomain?: (message: string) => boolean;
}

/**
 * Far more than any Search Console export (a full bulk export is a few MB). Past this the tab can run out of memory half-way
 * through, which left "Importing…" on screen for good.
 */
export const MAX_IMPORT_BYTES = 200 * 1024 * 1024;

const cancelled = () => new Error("Import cancelled. Nothing was saved.");

export interface ImportResult {
  snapshotId: string;
  detected: ParsedImport["detected"];
  counts: { queries: number; pages: number; dates: number; queryPages: number };
}

async function toInputFiles(files: File[] | InputFile[]): Promise<InputFile[]> {
  const size = (files as (File | InputFile)[]).reduce((n, f) => n + (f instanceof File ? f.size : f.buffer.byteLength), 0);
  if (size > MAX_IMPORT_BYTES) {
    throw new Error(
      `These files are ${Math.round(size / 1048576)} MB together, more than the ${Math.round(MAX_IMPORT_BYTES / 1048576)} MB an import can take. A Search Console export is a few MB: is this the right file? Nothing was saved.`,
    );
  }
  const out: InputFile[] = [];
  for (const f of files) {
    if (f instanceof File) {
      out.push({ name: f.name, buffer: await f.arrayBuffer() });
    } else {
      out.push(f);
    }
  }
  return out;
}

function parseInWorker(
  files: InputFile[],
  rules: { brandTerms: string[]; cities: string[]; services: string[] },
  normalizeUrls: boolean,
  onProgress?: (pct: number, m: string) => void,
  signal?: AbortSignal,
): Promise<ParsedImport> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(cancelled());
    const worker = new Worker(new URL("../worker/parse.worker.ts", import.meta.url), { type: "module" });
    // Cancel stops the worker where it is, so a file that is too much for the tab doesn't leave the import stuck.
    const onAbort = () => {
      worker.terminate();
      reject(cancelled());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const finish = () => {
      signal?.removeEventListener("abort", onAbort);
      worker.terminate();
    };
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const msg = e.data;
      if (msg.type === "progress") onProgress?.(msg.pct, msg.message);
      else if (msg.type === "done") {
        finish();
        resolve(msg.result);
      } else if (msg.type === "error") {
        finish();
        reject(new Error(msg.message));
      }
    };
    worker.onerror = (e) => {
      finish();
      reject(new Error(e.message || "Worker failed"));
    };
    const req: WorkerRequest = {
      type: "parse",
      files,
      brandTerms: rules.brandTerms,
      cities: rules.cities,
      services: rules.services,
      normalizeUrls,
    };
    worker.postMessage(req, files.map((f) => f.buffer));
  });
}

const CHUNK = 2000;
async function bulkInsert<T>(table: { bulkAdd: (items: T[]) => Promise<unknown> }, items: T[]) {
  for (let i = 0; i < items.length; i += CHUNK) {
    await table.bulkAdd(items.slice(i, i + CHUNK));
  }
}

/**
 * Refuse an import that found nothing to show.
 *
 * An unreadable workbook, a header-only CSV or a file that was not a GSC export
 * at all used to be saved anyway, as a snapshot with zero rows, and then made
 * the ACTIVE one — so the result of a failed import was every dashboard going
 * blank, which reads as "my data is gone". Queries, Pages, Dates and
 * Query × Page are what the views are built on; without a row in one of them
 * there is no snapshot worth keeping.
 */
export function assertImportable(parsed: ParsedImport): void {
  if (parsed.queries.length || parsed.pages.length || parsed.dates.length || parsed.queryPages.length) return;
  const seen = parsed.detected.map((d) =>
    d.type === "unknown" ? `${d.fileName} (not recognized)` : `${d.fileName} (${d.type}, ${d.rows} rows)`,
  );
  throw new Error(
    `Couldn't find Queries / Pages / Dates rows${seen.length ? ` in ${seen.join(", ")}` : " in those files"}. Is this a GSC export? Nothing was saved.`,
  );
}

/**
 * The share of the export's page URLs that are on the client's own site (its domain or a subdomain of it), or null when the
 * file has no page URLs to judge by.
 */
export function onDomainShare(parsed: Pick<ParsedImport, "pages" | "queryPages">, domain: string): number | null {
  let on = 0;
  let all = 0;
  for (const r of [...parsed.pages, ...parsed.queryPages]) {
    const host = normalizeDomain(r.page);
    if (!host) continue;
    all++;
    if (host === domain || host.endsWith(`.${domain}`)) on++;
  }
  return all ? on / all : null;
}

/**
 * An export of another client's property, picked by mistake, used to be saved under this client with nothing said: their
 * numbers on this client's dashboards and reports. When most page URLs are on another site it has to be confirmed first.
 */
export function assertOnDomain(parsed: Pick<ParsedImport, "pages" | "queryPages">, domain: string | undefined, confirm?: (message: string) => boolean): void {
  const own = normalizeDomain(domain);
  if (!own) return;
  const share = onDomainShare(parsed, own);
  if (share === null || share >= 0.5) return;
  const counts = new Map<string, number>();
  for (const r of [...parsed.pages, ...parsed.queryPages]) {
    const host = normalizeDomain(r.page);
    if (host) counts.set(host, (counts.get(host) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "another site";
  const message = `Only ${Math.round(share * 100)}% of the page URLs in this export are on ${own}; most are on ${top}. Is this the right client's export?`;
  if (confirm?.(`${message}\n\nOK imports it into this client anyway.`)) return;
  throw new Error(`${message} Nothing was saved.`);
}

export async function importFiles(opts: ImportOptions): Promise<ImportResult> {
  const inputs = await toInputFiles(opts.files);
  const normalizeUrls = opts.normalizeUrls ?? true;
  const parsed = await parseInWorker(
    inputs,
    { brandTerms: opts.brandTerms, cities: opts.cities ?? [], services: opts.services ?? [] },
    normalizeUrls,
    opts.onProgress,
    opts.signal,
  );
  assertImportable(parsed);
  assertOnDomain(parsed, opts.domain, opts.confirmOtherDomain);

  // The same export imported again used to become another full snapshot, made active, with nothing to say so: every list then
  // read the same data twice over (All snapshots), and a dated trend gained a second point. Said instead, before anything is saved.
  const fingerprint = importFingerprint(parsed);
  const same = await db.snapshot
    .where("projectId")
    .equals(opts.projectId)
    .filter((s) => s.sourceType === opts.sourceType && s.importFingerprint === fingerprint)
    .first();
  if (same) {
    throw new Error(
      `This looks like the export already imported as “${same.label}” (${new Date(same.importedAt).toLocaleDateString()}): the same tables with the same totals. Nothing was saved. Delete that snapshot first if you really want to import it again.`,
    );
  }

  if (opts.signal?.aborted) throw cancelled();
  opts.onProgress?.(96, "Saving to local database…");
  const result = await writeParsedSnapshot(
    {
      projectId: opts.projectId,
      label: opts.label,
      sourceType: opts.sourceType,
      rangeStart: opts.rangeStart,
      rangeEnd: opts.rangeEnd,
      urlsNormalized: normalizeUrls,
      importFingerprint: fingerprint,
    },
    parsed,
  );
  opts.onProgress?.(100, "Done");
  return result;
}

export interface WriteSnapshotOptions {
  projectId: string;
  label: string;
  sourceType: SourceType;
  rangeStart?: string;
  rangeEnd?: string;
  urlsNormalized?: boolean;
  gscProperty?: string;
  /** Replace any existing snapshot for this project with the same source/range/property. */
  replaceExisting?: boolean;
  /** See Snapshot.importFingerprint (file imports only). */
  importFingerprint?: string;
}

/** A digest of what a parse produced: each table's size and its click/impression totals. Two copies of one export agree on it. */
export function importFingerprint(parsed: ParsedImport): string {
  const sum = (rows: { clicks: number; impressions: number }[]) => `${rows.length}:${rows.reduce((n, r) => n + r.clicks, 0)}:${rows.reduce((n, r) => n + r.impressions, 0)}`;
  return [sum(parsed.queries), sum(parsed.pages), sum(parsed.dates), sum(parsed.queryPages)].join("|");
}

/**
 * Persist a parsed import as a new snapshot + rows. Shared by file imports and
 * the GSC API sync so both flow through one code path.
 */
export async function writeParsedSnapshot(opts: WriteSnapshotOptions, parsed: ParsedImport): Promise<ImportResult> {
  const snapshotId = uid();
  const counts = {
    queries: parsed.queries.length,
    pages: parsed.pages.length,
    dates: parsed.dates.length,
    queryPages: parsed.queryPages.length,
  };

  const snapshot: Snapshot = {
    id: snapshotId,
    projectId: opts.projectId,
    label: opts.label,
    rangeStart: opts.rangeStart ?? parsed.rangeStart,
    rangeEnd: opts.rangeEnd ?? parsed.rangeEnd,
    importedAt: Date.now(),
    sourceType: opts.sourceType,
    tables: counts,
    searchType: parsed.meta.searchType,
    filters: parsed.meta.filters,
    queriesCapped: parsed.meta.queriesCapped,
    urlsNormalized: opts.urlsNormalized,
    gscProperty: opts.gscProperty,
    ...(opts.importFingerprint ? { importFingerprint: opts.importFingerprint } : {}),
  };

  const queryRows: QueryRow[] = parsed.queries.map((q) => ({ id: uid(), snapshotId, projectId: opts.projectId, ...q }));
  const pageRows: PageRow[] = parsed.pages.map((p) => ({ id: uid(), snapshotId, projectId: opts.projectId, ...p }));
  const dateRows: DateRow[] = parsed.dates.map((d) => ({ id: uid(), snapshotId, projectId: opts.projectId, ...d }));
  const qpRows: QueryPageRow[] = parsed.queryPages.map((r) => ({ id: uid(), snapshotId, projectId: opts.projectId, ...r }));
  const deviceRows: DeviceRow[] = parsed.devices.map((d) => ({
    id: uid(), snapshotId, projectId: opts.projectId, device: d.key, clicks: d.clicks, impressions: d.impressions, ctr: d.ctr, position: d.position,
  }));
  const countryRows: CountryRow[] = parsed.countries.map((c) => ({
    id: uid(), snapshotId, projectId: opts.projectId, country: c.key, clicks: c.clicks, impressions: c.impressions, ctr: c.ctr, position: c.position,
  }));

  await db.transaction(
    "rw",
    [db.snapshot, db.queryRow, db.pageRow, db.dateRow, db.queryPageRow, db.deviceRow, db.countryRow],
    async () => {
      // Re-sync of the same property+range replaces the prior snapshot instead
      // of piling up — and so does a NEWER copy of the same window. The rolling
      // "last 28 days" moves every day and the Sync button extends a range to
      // today, so an exact-range match alone let each day add a full copy that
      // overlapped yesterday's almost completely: 287 of them across the fleet
      // by 2026-09-24. Same length, or same start, ending earlier, is superseded.
      //
      // INSIDE this transaction. It used to delete first, in transactions of its
      // own, so a write that then failed (quota, a closed tab) left neither the
      // old snapshot nor the new one. Here a failed write rolls the deletion
      // back with it, and two syncs finishing together are serialized by
      // IndexedDB rather than each missing the other's copy.
      if (opts.replaceExisting) {
        const span = (a?: string, b?: string) => (a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) : NaN);
        const newSpan = span(opts.rangeStart, opts.rangeEnd);
        const superseded = await db.snapshot
          .where("projectId")
          .equals(opts.projectId)
          .filter(
            (s) =>
              s.sourceType === opts.sourceType &&
              (s.gscProperty ?? "") === (opts.gscProperty ?? "") &&
              ((s.rangeStart === opts.rangeStart && s.rangeEnd === opts.rangeEnd) ||
                (!!s.rangeEnd &&
                  !!opts.rangeEnd &&
                  s.rangeEnd < opts.rangeEnd &&
                  (s.rangeStart === opts.rangeStart || span(s.rangeStart, s.rangeEnd) === newSpan))),
          )
          .toArray();
        for (const d of superseded) await deleteSnapshot(d.id);
      }
      await db.snapshot.add(snapshot);
      await bulkInsert(db.queryRow, queryRows);
      await bulkInsert(db.pageRow, pageRows);
      await bulkInsert(db.dateRow, dateRows);
      if (qpRows.length) await bulkInsert(db.queryPageRow, qpRows);
      if (deviceRows.length) await bulkInsert(db.deviceRow, deviceRows);
      if (countryRows.length) await bulkInsert(db.countryRow, countryRows);
    },
  );

  return { snapshotId, detected: parsed.detected, counts };
}

/** Remove a snapshot and all rows belonging to it. */
export async function deleteSnapshot(snapshotId: string) {
  await db.transaction(
    "rw",
    [db.snapshot, db.queryRow, db.pageRow, db.dateRow, db.queryPageRow, db.deviceRow, db.countryRow],
    async () => {
      await db.queryRow.where("snapshotId").equals(snapshotId).delete();
      await db.pageRow.where("snapshotId").equals(snapshotId).delete();
      await db.dateRow.where("snapshotId").equals(snapshotId).delete();
      await db.queryPageRow.where("snapshotId").equals(snapshotId).delete();
      await db.deviceRow.where("snapshotId").equals(snapshotId).delete();
      await db.countryRow.where("snapshotId").equals(snapshotId).delete();
      await db.snapshot.delete(snapshotId);
    },
  );
}
