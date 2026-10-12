// Regression checks for the GSC import / sync / companion-client fixes.
//
// Drives the REAL code: the parse worker (with its global scope faked), the
// Dexie write path (fake-indexeddb), and the companion client (fetch mocked to
// play the companion or the hosted server). Nothing here talks to Google or to
// any provider.
//
// SAFETY: fake-indexeddb and in-memory storage, gone when this process exits.
// Needs fake-indexeddb, a devDependency (npm install / npm ci provides it).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/gsc_fixes_check.ts
import "fake-indexeddb/auto";
import { readFileSync } from "node:fs";
import * as XLSX from "xlsx";
import JSZip from "jszip";
import type { InputFile, ParsedImport, WorkerResponse } from "@/lib/worker/messages";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}

class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  clear() {
    this.m.clear();
  }
}
const g = globalThis as unknown as Record<string, unknown>;
g.localStorage = new MemStorage();
g.sessionStorage = new MemStorage();

// fetch is replaced per section; each handler sees (url, init).
type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
let handler: Handler = () => new Response("{}", { status: 404 });
g.fetch = (url: string, init: RequestInit = {}) => Promise.resolve(handler(String(url), init));
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

// Retry and poll waits collapse to 0ms; the logic under test is the decision, not the clock.
const realSetTimeout = globalThis.setTimeout;
function fastTimers(on: boolean) {
  g.setTimeout = on ? (fn: () => void) => realSetTimeout(fn, 0) : realSetTimeout;
}

// --- the parse worker, run in-process -----------------------------------------
const posted: WorkerResponse[] = [];
g.self = globalThis;
g.postMessage = (m: WorkerResponse) => posted.push(m);
await import("@/lib/worker/parse.worker");
const onmessage = g.onmessage as (e: { data: unknown }) => Promise<void>;

async function parse(files: InputFile[]): Promise<ParsedImport> {
  posted.length = 0;
  await onmessage({ data: { type: "parse", files, brandTerms: [], cities: [], services: [], normalizeUrls: true } });
  const end = posted.find((m) => m.type === "done" || m.type === "error");
  if (!end || end.type !== "done") throw new Error(`worker did not finish: ${JSON.stringify(end)}`);
  return end.result;
}
const utf8 = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const csv = (name: string, text: string): InputFile => ({ name, buffer: utf8(text) });
function utf16(text: string, bom: "le" | "be" | "none"): ArrayBuffer {
  const body = bom === "none" ? text : "﻿" + text;
  const out = new Uint8Array(body.length * 2);
  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i);
    out[2 * i] = bom === "be" ? c >> 8 : c & 0xff;
    out[2 * i + 1] = bom === "be" ? c & 0xff : c >> 8;
  }
  return out.buffer;
}
function workbook(sheets: Record<string, unknown[][]>, cellDates = false): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows, { cellDates }), name);
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}
const QUERIES = "Top queries,Clicks,Impressions,CTR,Position\nbrake repair,12,340,3.53%,4.2\nmuffler shop,3,80,3.75%,7.9\n";

console.log("X1 — .xlsx files are read as workbooks, not as ZIP archives");
{
  const buf = workbook({
    Queries: [["Top queries", "Clicks", "Impressions", "CTR", "Position"], ["brake repair", 12, 340, "3.53%", 4.2]],
    Dates: [["Date", "Clicks", "Impressions", "CTR", "Position"], ["2024-04-01", 5, 90, "5.5%", 6.1]],
  });
  const r = await parse([{ name: "example.com-Performance-on-Search.xlsx", buffer: buf }]);
  assert(r.queries.length === 1 && r.queries[0].query === "brake repair" && r.queries[0].clicks === 12, "queries sheet imported");
  assert(r.dates.length === 1 && r.rangeStart === "2024-04-01", "dates sheet imported");
  const renamed = await parse([{ name: "export.csv", buffer: buf }]);
  assert(renamed.queries.length === 1, "a workbook saved under another extension is still read as one");
}

console.log("X1b — the same table picked twice (Queries.csv beside the ZIP it came from) is counted once, not summed into itself");
{
  const twice = await parse([csv("Queries.csv", QUERIES), csv("Queries (1).csv", QUERIES)]);
  const kw = twice.queries.find((q) => q.query === "brake repair");
  assert(kw?.clicks === 12, `an exact copy is skipped, not added (12 clicks, got ${kw?.clicks})`);
  assert(twice.detected.some((d) => d.duplicateOf === "Queries.csv"), "and the copy is reported as such");
  const different = await parse([csv("Queries.csv", QUERIES), csv("Other.csv", "Top queries,Clicks,Impressions,CTR,Position\nbrake repair,5,100,5%,3\n")]);
  assert(different.queries.find((q) => q.query === "brake repair")?.clicks === 17, "two DIFFERENT tables of the same kind are still combined");
}

console.log("X12 — dates: US order, day-first columns, Excel date cells, junk skipped");
{
  const { coerceDate, isDayFirstColumn } = await import("@/lib/import/normalize");
  assert(coerceDate("4/15/2024") === "2024-04-15", `US m/d/yyyy (got ${coerceDate("4/15/2024")})`);
  assert(coerceDate("4/1/24") === "2024-04-01", `two-digit year (got ${coerceDate("4/1/24")})`);
  assert(coerceDate("13/04/2024", true) === "2024-04-13", "day-first when the column says so");
  assert(coerceDate("15.04.2024") === "2024-04-15", "dotted dates are day-first");
  assert(coerceDate("2024-4-1") === "2024-04-01", "unpadded ISO");
  assert(coerceDate("Apr 1, 2024") === "2024-04-01", "month-name date");
  assert(coerceDate("com.apple.lastuseddate#PS") === "", "junk is not a date");
  assert(coerceDate("13/13/2024") === "", "impossible month rejected");
  assert(isDayFirstColumn(["01/05/2024", "13/05/2024"]) && !isDayFirstColumn(["05/13/2024", "05/01/2024"]), "column-level day-first detection");
  const uk = await parse([csv("Dates.csv", "Date,Clicks,Impressions,CTR,Position\n01/05/2024,5,90,5.5%,6.1\n13/05/2024,6,95,6.3%,6.0\n")]);
  assert(uk.dates.map((d) => d.date).join() === "2024-05-01,2024-05-13", `a UK column is read day-first throughout (got ${uk.dates.map((d) => d.date).join()})`);
  const cells = workbook({ Dates: [["Date", "Clicks", "Impressions", "CTR", "Position"], [new Date(2024, 3, 1), 5, 90, 0.055, 6.1]] }, true);
  const zip = new JSZip();
  zip.file("Dates.xlsx", cells);
  const r = await parse([{ name: "export.zip", buffer: await zip.generateAsync({ type: "arraybuffer" }) }]);
  assert(r.dates[0]?.date === "2024-04-01", `a real Excel date cell comes back ISO (got ${r.dates[0]?.date})`);
}

console.log("X13 — thousands separators in whole-number metrics");
{
  const { coerceInt } = await import("@/lib/import/normalize");
  const cases: [string, number][] = [["1.234", 1234], ["56.789", 56789], ["1.234.567", 1234567], ["1,234", 1234], ["1 234", 1234], ["1'234", 1234], ["12", 12], ["", 0]];
  for (const [raw, want] of cases) assert(coerceInt(raw) === want, `coerceInt(${JSON.stringify(raw)}) = ${want} (got ${coerceInt(raw)})`);
  const de = await parse([csv("Suchanfragen.csv", "﻿Häufigste Suchanfragen;Klicks;Impressionen;CTR;Position\nreifen kaufen;1.234;56.789;2,17 %;3,4\n")]);
  assert(de.queries[0]?.clicks === 1234 && de.queries[0]?.impressions === 56789, "a de-DE export keeps its thousands");
}

console.log("X14 — Filters.csv is recognized by shape, not by a word in the file name");
{
  const r = await parse([csv("queries_filtered_brand.csv", QUERIES)]);
  assert(r.queries.length === 2 && !r.meta.filters, "a data file named *filtered* is imported as data");
  const f = await parse([csv("Filters.csv", "Filter,Value\nSearch type,Web\nDate,Last 28 days\n"), csv("Queries.csv", QUERIES)]);
  assert(f.meta.searchType === "Web" && f.meta.filters?.length === 2, `a "Last 28 days" filter no longer hides the search type (got ${JSON.stringify(f.meta)})`);
  const it = await parse([csv("Filtri.csv", "Filtro,Valore\nTipo di ricerca,Web\n")]);
  assert(it.meta.filters?.length === 1, "localized Filters file");
}

console.log("X15 — macOS __MACOSX/._* entries are skipped");
{
  const zip = new JSZip();
  zip.file("Queries.csv", QUERIES);
  zip.file("__MACOSX/._Queries.csv", new Uint8Array([0, 5, 22, 7, 0, 2, 0, 0, ...new TextEncoder().encode("Mac OS X        com.apple.lastuseddate#PS\n")]));
  zip.file("__MACOSX/._Dates.csv", new Uint8Array([0, 5, 22, 7, ...new TextEncoder().encode("com.apple.quarantine\n")]));
  const r = await parse([{ name: "gsc.zip", buffer: await zip.generateAsync({ type: "arraybuffer" }) }]);
  assert(r.detected.length === 1 && r.queries.length === 2 && r.dates.length === 0, `only the real table is read (got ${JSON.stringify(r.detected)})`);
}

console.log("X21 — UTF-16 files and Italian/Portuguese headers");
{
  const text = "Top queries\tClicks\tImpressions\tCTR\tPosition\r\nbrake repair\t12\t340\t3.53%\t4.2\r\n";
  for (const bom of ["le", "be", "none"] as const) {
    const r = await parse([{ name: "Queries.txt", buffer: utf16(text, bom) }]);
    assert(r.queries[0]?.query === "brake repair" && r.queries[0]?.clicks === 12, `UTF-16 (${bom === "none" ? "LE, no BOM" : bom.toUpperCase()}) decodes`);
  }
  const it = await parse([csv("Pagine.csv", "Pagine principali,Clic,Impressioni,CTR,Posizione\nhttps://www.example.it/servizi/,4,50,8%,3.1\n")]);
  assert(it.pages.length === 1, "Italian pages header");
  const pt = await parse([csv("Datas.csv", "Data,Cliques,Impressões,CTR,Posição\n2024-04-01,5,90,5.5%,6.1\n")]);
  assert(pt.dates.length === 1, "Portuguese/Italian dates header");
  const paesi = await parse([csv("Paesi.csv", "Paese,Clic,Impressioni,CTR,Posizione\nItalia,4,50,8%,3.1\n")]);
  assert(paesi.countries.length === 1, "Italian countries header");
}

console.log("X30 — no literal NUL byte left in the worker source");
assert(!readFileSync("src/lib/worker/parse.worker.ts").includes(0), "git can diff parse.worker.ts as text");

console.log("X6 — an import that recognized nothing is refused, not saved");
{
  const { assertImportable } = await import("@/lib/import/importer");
  const headerOnly = await parse([csv("Queries.csv", "Top queries,Clicks,Impressions,CTR,Position\n")]);
  let msg = "";
  try {
    assertImportable(headerOnly);
  } catch (e) {
    msg = (e as Error).message;
  }
  assert(/Nothing was saved/.test(msg) && msg.includes("Queries.csv (queries, 0 rows)"), `header-only file refused, naming what was read (got "${msg}")`);
  let threw = false;
  try {
    assertImportable(await parse([csv("Queries.csv", QUERIES)]));
  } catch {
    threw = true;
  }
  assert(!threw, "a real export passes");
}

// --- sync path against fake-indexeddb --------------------------------------------
const { db, uid } = await import("@/lib/db");
const { ensureRangeSnapshot, findRangeSnapshot, gscToday, rangeForDays, syncRefreshPlan } = await import("@/lib/gsc/range");
const { syncGsc, fetchPageKeywords, pageVariantsPattern } = await import("@/lib/gsc/sync");
const { queryAll, searchAnalytics } = await import("@/lib/gsc/api");

/** A tiny fake /v1/gsc/query: a couple of rows per dimension list, optional delay. */
let gscCalls: { dimensions: string[]; startRow: number; filter?: unknown }[] = [];
function fakeGsc(delayMs = 0): Handler {
  return async (url, init) => {
    if (!url.endsWith("/v1/gsc/query")) return json(200, {});
    const b = JSON.parse(String(init.body));
    gscCalls.push({ dimensions: b.dimensions, startRow: b.startRow, filter: b.dimensionFilterGroups?.[0]?.filters?.[0] });
    if (delayMs) await new Promise((r) => realSetTimeout(r, delayMs));
    if (b.startRow > 0) return json(200, { rows: [] });
    const mk = (keys: string[], c: number) => ({ keys, clicks: c, impressions: c * 10, ctr: 0.1, position: 3 });
    const rows: Record<string, unknown[]> = {
      date: [mk([b.startDate], 5)],
      query: [mk(["brake repair"], 9)],
      page: [mk(["https://ex.com/"], 11)],
      "query+page": [mk(["brake repair", "https://ex.com/"], 9)],
      device: [mk(["MOBILE"], 8)],
      country: [mk(["usa"], 11)],
    };
    return json(200, { rows: rows[b.dimensions.join("+")] ?? [] });
  };
}

const project = { id: uid(), name: "Acme Auto", createdAt: 1, updatedAt: 1, gscProperty: "sc-domain:ex.com" };
await db.project.add(project);
const site = project.gscProperty;
const apiSnaps = async (start: string) =>
  (await db.snapshot.where("projectId").equals(project.id).toArray()).filter((s) => s.sourceType === "api" && s.rangeStart === start);

console.log("X4 — a re-sync that fails to write keeps the previous snapshot");
{
  handler = fakeGsc();
  await syncGsc({ project, siteUrl: site, startDate: "2026-08-01", endDate: "2026-08-28", coverage: "querypage" });
  const table = db.queryRow as unknown as { bulkAdd: unknown };
  const orig = table.bulkAdd;
  table.bulkAdd = async () => {
    throw new Error("QuotaExceededError (simulated)");
  };
  let failed = false;
  try {
    await syncGsc({ project, siteUrl: site, startDate: "2026-08-01", endDate: "2026-08-28", coverage: "querypage" });
  } catch {
    failed = true;
  }
  table.bulkAdd = orig;
  const left = await apiSnaps("2026-08-01");
  assert(failed && left.length === 1, `old snapshot still there after the failed re-sync (${left.length})`);
  assert((await db.queryRow.where("snapshotId").equals(left[0]?.id ?? "").count()) === 1, "and its rows with it");
  await syncGsc({ project, siteUrl: site, startDate: "2026-08-01", endDate: "2026-08-28", coverage: "querypage" });
  assert((await apiSnaps("2026-08-01")).length === 1, "a successful re-sync still replaces it in place");
}

console.log("X5 — concurrent requests for one range share one sync");
{
  handler = fakeGsc(5);
  gscCalls = [];
  const [a, b] = await Promise.all([
    ensureRangeSnapshot(project, site, "2026-09-01", "2026-09-24"),
    ensureRangeSnapshot(project, site, "2026-09-01", "2026-09-24"),
  ]);
  assert(a === b, "both callers get the same snapshot id");
  assert((await apiSnaps("2026-09-01")).length === 1, "one snapshot stored");
  assert(gscCalls.filter((c) => c.dimensions.join() === "date").length === 1, "and Google asked once");
}

console.log("X27 — a keywords-only snapshot does not satisfy a range that needs the join");
{
  handler = fakeGsc();
  await syncGsc({ project, siteUrl: site, startDate: "2026-07-01", endDate: "2026-07-28", coverage: "queries" });
  assert(!(await findRangeSnapshot(project.id, site, "2026-07-01", "2026-07-28")), "findRangeSnapshot skips it");
  const id = await ensureRangeSnapshot(project, site, "2026-07-01", "2026-07-28");
  const snap = await db.snapshot.get(id);
  assert(!!snap && snap.tables.queryPages > 0, "ensureRangeSnapshot pulls the join instead");
}

console.log("X29 — a row repeated across pages is kept once");
{
  gscCalls = [];
  handler = (url, init) => {
    const b = JSON.parse(String(init.body));
    gscCalls.push({ dimensions: b.dimensions, startRow: b.startRow });
    const mk = (q: string) => ({ keys: [q], clicks: 1, impressions: 1, ctr: 1, position: 1 });
    if (b.startRow === 0) return json(200, { rows: Array.from({ length: 25000 }, (_, i) => mk(i === 24999 ? "dup" : `q${i}`)) });
    return json(200, { rows: [mk("dup"), mk("last")] });
  };
  const rows = await queryAll(site, { startDate: "2026-09-01", endDate: "2026-09-02", dimensions: ["query"] });
  assert(gscCalls.length === 2, "paged past the first 25,000");
  assert(rows.length === 25001 && rows.filter((r) => r.keys?.[0] === "dup").length === 1, `"dup" stored once (${rows.length} rows)`);
}

console.log("X7 — Search Analytics pages are retried on transient failures only");
{
  fastTimers(true);
  const script = (steps: (() => Response)[]) => {
    let i = 0;
    gscCalls = [];
    handler = (url, init) => {
      gscCalls.push({ dimensions: JSON.parse(String(init.body)).dimensions, startRow: 0 });
      return (steps[Math.min(i++, steps.length - 1)])();
    };
  };
  const ok = () => json(200, { rows: [{ keys: ["a"], clicks: 1, impressions: 1, ctr: 1, position: 1 }] });
  script([() => json(502, { error: "backendError", code: "UPSTREAM_ERROR" }), () => json(429, { error: "quota", code: "RATE_LIMITED", retryAfterMs: 5 }), ok]);
  const rows = await searchAnalytics(site, { startDate: "2026-09-01", endDate: "2026-09-02", dimensions: ["query"] });
  assert(rows.length === 1 && gscCalls.length === 3, `502 then 429 then success (${gscCalls.length} calls)`);
  script([
    () => {
      throw new TypeError("Failed to fetch");
    },
    ok,
  ]);
  await searchAnalytics(site, { startDate: "2026-09-01", endDate: "2026-09-02", dimensions: ["query"] });
  assert(gscCalls.length === 2, "a dropped connection is retried");
  script([() => json(401, { error: "Google token refresh failed (invalid_grant) — reconnect Google Search Console in RankLens.", code: "AUTH_EXPIRED" })]);
  let err: { message?: string; code?: string } = {};
  try {
    await searchAnalytics(site, { startDate: "2026-09-01", endDate: "2026-09-02", dimensions: ["query"] });
  } catch (e) {
    err = e as typeof err;
  }
  assert(gscCalls.length === 1 && err.code === "AUTH_EXPIRED" && /reconnect/.test(err.message ?? ""), "AUTH_EXPIRED is not retried and keeps Google's message");
  script([() => json(502, { error: "still down", code: "UPSTREAM_ERROR" })]);
  let gaveUp = false;
  try {
    await searchAnalytics(site, { startDate: "2026-09-01", endDate: "2026-09-02", dimensions: ["query"] });
  } catch {
    gaveUp = true;
  }
  assert(gaveUp && gscCalls.length === 4, `a persistent failure gives up after 3 retries (${gscCalls.length} calls)`);
  fastTimers(false);
}

console.log("X10 — companion errors carry status, code, retryAfterMs and retryable");
{
  const { companionPost, CompanionHttpError, SESSION_EXPIRED_HINT, TOKEN_HINT } = await import("@/lib/backlinks/companionClient");
  const fail = async (resp: Response) => {
    handler = () => resp;
    try {
      await companionPost("/v1/anything", {});
    } catch (e) {
      return e as InstanceType<typeof CompanionHttpError>;
    }
    throw new Error("expected a rejection");
  };
  const expired = await fail(json(401, { ok: false, code: "unauthenticated" }));
  assert(expired.message === SESSION_EXPIRED_HINT && expired.code === "unauthenticated" && !expired.retryable, "hosted 401 = session expired, not the token hint");
  const bearer = await fail(json(401, { error: "Unauthorized" }));
  assert(bearer.message.includes(TOKEN_HINT), "local companion 401 still points at the token");
  const google = await fail(json(401, { error: "Google Search Console is not connected yet.", code: "NOT_CONNECTED" }));
  assert(google.message === "Google Search Console is not connected yet." && google.code === "NOT_CONNECTED", "a GSC 401 keeps its own message");
  const limited = await fail(json(429, { ok: false, code: "rate-limited", error: "Rate limited", retryAfterS: 42, retryAfterMs: 42000 }, { "Retry-After": "42" }));
  assert(limited.retryable && limited.retryAfterMs === 42000 && limited.code === "rate-limited", "rate limit: retryable after retryAfterMs");
  const headerOnly = await fail(json(429, { ok: false, code: "rate-limited" }, { "Retry-After": "7" }));
  assert(headerOnly.retryAfterMs === 7000, "Retry-After header used when the body has no number");
  const ceiling = await fail(json(429, { error: "daily Ahrefs ceiling reached", code: "spend-ceiling" }));
  assert(!ceiling.retryable && ceiling.status === 429, "spend ceiling is a 429 that is NOT retryable");
  const relayed = await fail(json(502, { error: "LinkDetective 403", upstreamStatus: 403 }));
  assert(!relayed.retryable && relayed.upstreamStatus === 403, "a relayed upstream 403 is not retryable");
  const flaky = await fail(json(503, { error: "restarting" }));
  assert(flaky.retryable, "a 5xx is retryable");
  handler = () => new Response("not json", { status: 200 });
  let unreadable: InstanceType<typeof CompanionHttpError> | undefined;
  try {
    await companionPost("/v1/anything", {});
  } catch (e) {
    unreadable = e as InstanceType<typeof CompanionHttpError>;
  }
  assert(!!unreadable && unreadable.status === 200 && !unreadable.retryable, "a 2xx with an unreadable body is never retryable (it may have been paid for)");
}

console.log("X11 — client ids are unique and fit the companion's limit");
{
  const { pushClientRegistry } = await import("@/lib/backlinks/companionSync");
  const pushed: { clientId: string; projectId: string }[][] = [];
  handler = (url, init) => {
    if (url.endsWith("/v1/clients/sync")) pushed.push(JSON.parse(String(init.body)).clients);
    return json(200, { saved: 0 });
  };
  await db.project.clear();
  const a = { id: "p-a", name: "Acme Plumbing (Sample)", createdAt: 10, updatedAt: 10 };
  const b = { id: "p-b", name: "Acme Plumbing (Sample)", createdAt: 20, updatedAt: 20 };
  const c = { id: "p-c", name: "Johnson and Sons Collision Repair and Auto Body of Greater Springfield Illinois", createdAt: 30, updatedAt: 30 };
  await db.project.bulkAdd([a, b, c]);
  await pushClientRegistry(await db.project.toArray());
  const ids = Object.fromEntries(pushed[0].map((x) => [x.projectId, x.clientId]));
  const RE = /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$|^[a-z0-9]$/;
  assert(ids["p-a"] === "acme-plumbing-sample" && ids["p-b"] === "acme-plumbing-sample-2", `same-named clients get different ids (${ids["p-a"]}, ${ids["p-b"]})`);
  assert(Object.values(ids).every((id) => RE.test(id)), "every id passes the companion's CLIENT_ID_RE");
  // An already-stored duplicate is repaired, the older project keeping it.
  // The same list again within the day is not pushed a second time.
  pushed.length = 0;
  await pushClientRegistry(await db.project.toArray());
  assert(pushed.length === 0, "an unchanged client list is not pushed again");
  await db.project.update("p-b", { apiClientId: "acme-plumbing-sample" });
  await db.project.update("p-c", { apiClientId: "x".repeat(70) });
  localStorage.removeItem("ranklens:client-registry-pushed"); // this check is about the ids, not how often it pushes
  pushed.length = 0;
  await pushClientRegistry(await db.project.toArray());
  const again = Object.fromEntries(pushed[0].map((x) => [x.projectId, x.clientId]));
  assert(again["p-a"] === "acme-plumbing-sample" && again["p-b"] !== "acme-plumbing-sample", "stored duplicate: the older project keeps the id");
  assert(RE.test(again["p-c"]), "an over-long stored id is replaced with one the companion accepts");
}

console.log("X19/X20 — server-held keys, on every read path, and never saved over real ones");
{
  const vc = await import("@/lib/backlinks/verifyConfig");
  const ls = g.localStorage as MemStorage;
  ls.clear();
  vc.setProviderCaps({ ahrefs: true, linkdetective: true, dataforseo: true, serper: false });
  const fresh = vc.getVerifyConfig();
  assert(fresh.ahrefsApiKey === vc.SERVER_MANAGED && fresh.linkDetectiveApiKey === vc.SERVER_MANAGED, "never-saved browser still sees the server's Ahrefs/LinkDetective keys");
  assert(fresh.dataforseoLogin === vc.SERVER_MANAGED && fresh.dataforseoPassword === vc.SERVER_MANAGED, "…and its DataForSEO login");
  assert(fresh.provider === "dataforseo", "an unset provider follows what the server can run");
  assert(vc.credential(fresh.dataforseoLogin) === "" && vc.credential("abc") === "abc", "the placeholder is never put on the wire");
  ls.setItem("ranklens:verify", "{not json");
  assert(vc.getVerifyConfig().ahrefsApiKey === vc.SERVER_MANAGED, "unreadable storage goes through the same substitution");
  ls.setItem("ranklens:verify", JSON.stringify({ provider: "none", companionUrl: "/api/companion", ahrefsApiKey: "real-local-key" }));
  assert(vc.getVerifyConfig().provider === "none", "an explicit 'none' is kept");
  vc.setVerifyConfig({ ...vc.getVerifyConfig(), provider: "serper" });
  const saved = JSON.parse(ls.getItem("ranklens:verify") ?? "{}");
  assert(saved.ahrefsApiKey === "real-local-key" && !JSON.stringify(saved).includes(vc.SERVER_MANAGED), "saving keeps the real stored key, never the placeholder");
  vc.setProviderCaps({});
  assert(vc.getVerifyConfig().ahrefsApiKey === "real-local-key", "…so it is still there when the server stops holding one");
  ls.setItem("ranklens:verify", JSON.stringify({ provider: "none", ahrefsApiKey: vc.SERVER_MANAGED }));
  assert(vc.getVerifyConfig().ahrefsApiKey === undefined, "a placeholder an older build saved is read as no key");
  ls.clear();
}

console.log("X24 — GSC days are Pacific-time days");
{
  assert(gscToday(new Date("2026-09-25T03:00:00Z")) === "2026-09-24", "8pm PT on the 24th is still the 24th (UTC says the 25th)");
  assert(gscToday(new Date("2026-09-24T07:30:00Z")) === "2026-09-24", "12:30am PT is the new day");
  assert(gscToday(new Date("2026-03-08T09:59:00Z")) === "2026-03-08", "DST change-over day");
  const one = rangeForDays(1);
  assert(one.startDate === one.endDate && one.endDate === gscToday(), "1-day window is today, PT");
  const r28 = rangeForDays(28);
  assert((Date.parse(r28.endDate) - Date.parse(r28.startDate)) / 86_400_000 === 27, "28-day window spans 28 days");
}

console.log("X9 — the Sync button re-pulls short windows at the same length, never 16 months");
{
  const none = syncRefreshPlan(undefined, 28);
  assert(none.select && none.endDate === gscToday(), "no snapshot: trailing window, selected");
  const week = syncRefreshPlan({ rangeStart: "2026-08-01", rangeEnd: "2026-08-07" }, 28);
  assert(week.select && week.startDate === rangeForDays(7).startDate && week.endDate === gscToday(), "a 7-day view becomes the latest 7 days");
  const long = syncRefreshPlan({ rangeStart: "2025-05-27", rangeEnd: "2026-09-18" }, 28);
  assert(!long.select && long.startDate === rangeForDays(28).startDate && long.spanDays === 480, "a 16-month view: trailing 28 days refreshed, selection left alone");
}

console.log("X16 — page→keywords for consolidated URLs");
{
  const re = new RegExp(pageVariantsPattern("https://ex.com/services"));
  for (const u of ["https://www.ex.com/services/", "http://ex.com/services?utm=1", "https://ex.com/services", "https://ex.com/services#top"]) {
    assert(re.test(u), `matches ${u}`);
  }
  for (const u of ["https://ex.com/services-old", "https://ex.com/other/services", "https://notex.com/services"]) {
    assert(!re.test(u), `does not match ${u}`);
  }
  const root = new RegExp(pageVariantsPattern("https://ex.com/"));
  assert(root.test("https://www.ex.com/") && root.test("https://ex.com") && !root.test("https://ex.com/a"), "root page");
  gscCalls = [];
  handler = fakeGsc();
  await fetchPageKeywords(site, "https://ex.com/services", "2026-09-01", "2026-09-02", undefined, { consolidated: true });
  assert((gscCalls[0]?.filter as { operator?: string })?.operator === "includingRegex", "consolidated snapshot: pattern filter");
  gscCalls = [];
  handler = (url, init) => {
    const b = JSON.parse(String(init.body));
    gscCalls.push({ dimensions: b.dimensions, startRow: b.startRow, filter: b.dimensionFilterGroups?.[0]?.filters?.[0] });
    return json(200, { rows: [] });
  };
  await fetchPageKeywords(site, "https://ex.com/services", "2026-09-01", "2026-09-02");
  const ops = gscCalls.map((c) => (c.filter as { operator?: string })?.operator).join();
  assert(ops === "equals,includingRegex", `an empty exact match on a folded-looking URL gets a pattern retry (${ops})`);
  gscCalls = [];
  await fetchPageKeywords(site, "https://www.ex.com/services/", "2026-09-01", "2026-09-02");
  assert(gscCalls.length === 1, "an exact raw URL is not second-guessed");
}

console.log("X17 — an interrupted verify run keeps the results it already has");
{
  const { verifyLinks } = await import("@/lib/backlinks/verify");
  // recomputeBacklinks() reconciles in a Web Worker, which Node lacks. An
  // empty reconcile is all this check needs from it.
  g.Worker = class {
    onmessage: ((e: { data: unknown }) => void) | null = null;
    onerror: unknown = null;
    postMessage() {
      queueMicrotask(() => this.onmessage?.({ data: { type: "reconciled", result: { links: [], domains: [] } } }));
    }
    terminate() {}
  };
  fastTimers(true);
  const pid = uid();
  const live = (id: string) => ({ id, pageUrl: `https://blog.example/${id}`, fetchedAt: Date.now(), httpStatus: 200, links: [{ targetUrl: "https://ex.com/", found: true, rel: [] }] });
  const polls = [
    () => json(503, { error: "restarting" }),
    () => json(200, { status: "running", done: 1, total: 2, results: [live("page-1")] }),
    () => json(404, { error: "Job not found" }),
  ];
  let poll = 0;
  handler = (url, init) => {
    if (url.endsWith("/v1/jobs") && init.method === "POST") return json(200, { jobId: "job-1" });
    if (url.includes("/v1/jobs/")) return polls[Math.min(poll++, polls.length - 1)]();
    return json(200, {});
  };
  const entities = ["page-1", "page-2"].map((k) => ({ sourceUrlKey: k, displayUrl: `https://blog.example/${k}`, targetUrlKey: "ex.com/" })) as never[];
  let message = "";
  try {
    await verifyLinks(pid, entities, "live");
  } catch (e) {
    message = (e as Error).message;
  }
  const rows = await db.verificationResult.where("projectId").equals(pid).toArray();
  assert(rows.length === 1 && rows[0].subjectKey === "page-1", `the finished page is saved (${rows.length} row)`);
  assert(/stopped after 1 page/.test(message), `and the run says it stopped (got "${message}")`);
  assert(poll === 3, "the 503 in between was retried, not fatal");
  fastTimers(false);
}

if (failures) {
  console.error(`\n${failures} check(s) FAILED`);
  process.exit(1);
}
console.log("\nall checks passed");
process.exit(0);
