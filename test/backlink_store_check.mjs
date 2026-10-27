// The backlink store (server/backlinkStore.mjs), the streaming scan (vaultScan.mjs), the one-time move of the vault's rows into the store
// (backlinkMigrate.mjs), the vault's gate while rows are not / are moved, the routes (backlinkApi.mjs) and the MCP reader (mcp/linkRows.mjs).
// Run: node test/backlink_store_check.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { openBacklinkStore } from "../server/backlinkStore.mjs";
import { createBacklinkApi } from "../server/backlinkApi.mjs";
import { createBacklinkMigration } from "../server/backlinkMigrate.mjs";
import { createVaultRoutes } from "../server/vaultCore.mjs";
import { scanVault } from "../server/vaultScan.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-blstore-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));

// --- a fixture vault ---------------------------------------------------------------------------------------------------------------------
const PROJECTS = ["p-a", "p-b", "p-c"].map((id) => ({ id, name: `Client ${id}`, client: `https://${id}.invalid/`, createdAt: 1, updatedAt: 1 }));
const PAD = "ctx ".repeat(350); // ~1.4 KB a row, like an Ahrefs row with its context columns
const mkRow = (p, importId, n, extra = {}) => {
  const src = `site${n % 700}.example/page-${n}`;
  const host = src.split("/")[0];
  return { id: `${importId}-r${n}`, importId, projectId: p, granularity: "link", sourceUrlRaw: `https://${src}`, targetUrlRaw: `https://${p}.invalid/x${n % 9}/`, sourceUrlKey: src, sourceUrlLenient: src, sourceDomainKey: host, sourceRegDomain: host, targetUrlKey: `${p}.invalid/x${n % 9}`, linkKey: `${src} ${p}.invalid/x${n % 9}`, anchor: n % 5 ? `anchor "q" \\ ${n}` : "naked [x] {y}, é", domainRating: n % 90, nofollow: n % 4 === 0, extra: { ctx: PAD, n }, ...extra };
};
const IMPORTS = [];
const ROWS = [];
let g = 0;
for (const [pi, p] of PROJECTS.map((x) => x.id).entries()) {
  for (let k = 0; k < 4; k++) {
    const id = `${p}-imp${k}`;
    const n = 1500 + pi * 400 + k * 90;
    IMPORTS.push({ id, projectId: p, tool: k % 2 ? "semrush" : "ahrefs", reportType: k % 2 ? "semrush_backlinks" : "ahrefs_backlinks", targetScope: "site", asOf: `2026-0${k + 1}-01`, importedAt: 1000 + g, rowCount: n, contentHash: `h-${id}`, label: id });
    for (let i = 0; i < n; i++) ROWS.push(mkRow(p, id, g++));
  }
}
// Rows whose import record is gone (kept, never lost) and an import with no rows at all.
ROWS.push(...[0, 1, 2].map((i) => mkRow("p-a", "gone-imp", 90_000 + i)));
IMPORTS.push({ id: "p-b-empty", projectId: "p-b", tool: "manual", reportType: "manual_links", targetScope: "site", asOf: "2026-01-01", importedAt: 5, rowCount: 0 });
const OTHER = {
  project: PROJECTS,
  backlinkImport: IMPORTS,
  linkEntity: Array.from({ length: 300 }, (_, i) => ({ id: `le${i}`, projectId: "p-a", sourceUrlKey: `s${i}.example/x`, sourceDomainKey: `s${i}.example` })),
  domainEntity: Array.from({ length: 80 }, (_, i) => ({ id: `de${i}`, projectId: "p-b", domainKey: `d${i}.example` })),
  linkVerdict: [{ id: "lv1", projectId: "p-a", subjectKind: "domain", subjectKey: "s1.example", verdict: "toxic" }],
  workItem: [{ id: "w1", projectId: "p-a", title: "A \"quoted\" [title] {x}" }],
  "~tombstones": [{ t: "project", k: "gone", at: 1 }],
  emptyTable: [],
};
const VAULT = { project: OTHER.project, backlinkRow: ROWS, backlinkImport: OTHER.backlinkImport, linkEntity: OTHER.linkEntity, domainEntity: OTHER.domainEntity, linkVerdict: OTHER.linkVerdict, workItem: OTHER.workItem, "~tombstones": OTHER["~tombstones"], emptyTable: [] };

function writeVault(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "ranklens-vault.json"), JSON.stringify(VAULT));
}

// --- 1. the store ------------------------------------------------------------------------------------------------------------------------
{
  const { store } = await openBacklinkStore(":memory:");
  const rec = (id, p = "p1", extra = {}) => ({ id, projectId: p, tool: "ahrefs", reportType: "ahrefs_backlinks", asOf: "2026-09-01", importedAt: 1, rowCount: 3, contentHash: "x", ...extra });
  assert.throws(() => store.addRows("nope", []), /no such import/);
  store.upsertImport(rec("i1"));
  const rows = [0, 1, 2].map((n) => mkRow("p1", "i1", n));
  assert.equal(store.addRows("i1", rows).added, 3);
  assert.equal(store.addRows("i1", rows).stored, 3, "the same rows again: replaced by id, no duplicate");
  assert.deepEqual(store.imports("p1"), [], "an import is invisible until it is committed");
  assert.throws(() => store.commitImport("i1", { rowCount: 4 }), (e) => e.code === "count-mismatch" && e.stored === 3);
  assert.equal(store.commitImport("i1", { rowCount: 3 }).stored, 3);
  assert.equal(store.imports("p1").length, 1);
  assert.equal(store.imports("p1")[0].storedRows, 3);
  // A row belongs to the import and client it is sent under.
  store.upsertImport(rec("i2", "p2"));
  store.addRows("i2", [{ ...mkRow("pX", "other", 77), id: "stray" }]);
  store.commitImport("i2", {});
  assert.deepEqual(store.rowsPage("p2", {}).rows.map((r) => [r.id, r.importId, r.projectId]), [["stray", "i2", "p2"]]);
  // paging: keyset, stable, no row twice
  store.upsertImport(rec("i3", "p3", { rowCount: 25 }));
  store.addRows("i3", Array.from({ length: 25 }, (_, n) => mkRow("p3", "i3", n)));
  store.commitImport("i3", { rowCount: 25 });
  const seen = [];
  let after = 0;
  for (;;) {
    const pg = store.rowsPage("p3", { after, limit: 10 });
    seen.push(...pg.rows.map((r) => r.id));
    if (!pg.next) break;
    after = pg.next;
  }
  assert.equal(seen.length, 25);
  assert.equal(new Set(seen).size, 25);
  assert.equal(store.countRows("p3", { sourceDomain: "site3.example" }), 1);
  assert.equal(store.rowsPage("p3", { sourceUrlKey: "site4.example/page-4" }).rows.length, 1);
  assert.equal(store.rowsPage("p3", { q: "PAGE-7" }).rows.length, 1);
  // retire: the rows stay stored, reads skip them
  store.upsertImport(rec("i4", "p3", { rowCount: 1 }));
  store.addRows("i4", [mkRow("p3", "i4", 500)]);
  const before = store.rev("p3");
  store.commitImport("i4", { rowCount: 1, retire: ["i3"] });
  assert.ok(store.rev("p3") > before, "every write bumps the client's counter");
  assert.equal(store.countRows("p3"), 1, "the replaced import is skipped");
  assert.equal(store.storedRows("i3"), 25, "…but nothing was deleted");
  assert.equal(store.rowsPage("p3", { importId: "i3", includeRetired: true }).rows.length, 25);
  assert.deepEqual([...store.iterRows("p3")].map((r) => r.id), ["i4-r500"]);
  const dl = store.domainLookup(["site500.example", "nothere.example"]);
  assert.deepEqual(dl.present, ["site500.example"]);
  assert.equal(dl.clients["site500.example"][0].projectId, "p3");
  assert.equal(store.retireImport("i4"), true);
  assert.equal(store.countRows("p3"), 0);
  assert.equal(store.totalRows(), 3 + 1 + 25 + 1, "total rows ever stored");
  const copy = path.join(tmp, "copy.sqlite");
  store.backupTo(copy);
  assert.ok(fs.statSync(copy).size > 0, "a verified copy");
  ok("store: import → rows → commit (count checked), replace by id, rows belong to their import, keyset paging, retire keeps rows, domain lookup, backup");
}

// --- 2. the scan -------------------------------------------------------------------------------------------------------------------------
const scanDir = path.join(tmp, "scan");
writeVault(scanDir);
{
  const file = path.join(scanDir, "ranklens-vault.json");
  const got = [];
  const outFile = path.join(tmp, "scan-out.json");
  const out = fs.createWriteStream(outFile);
  const r = await scanVault(file, { extract: ["backlinkRow"], onRow: (t, j) => got.push(JSON.parse(j)), out, highWaterMark: 4096 });
  await new Promise((res) => out.end(res));
  assert.equal(got.length, ROWS.length);
  assert.deepEqual(got[17], ROWS[17], "a row comes out exactly as it went in");
  assert.equal(r.tables.backlinkRow.rows, ROWS.length);
  assert.equal(r.tables.emptyTable.rows, 0);
  assert.equal(r.tables["~tombstones"].rows, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(outFile, "utf8")), { ...VAULT, backlinkRow: [] }, "the rewritten vault is the old one minus the rows");
  await assert.rejects(scanVault(path.join(tmp, "scan-out.json").replace("out", "none")), /ENOENT/);
  fs.writeFileSync(path.join(tmp, "trunc.json"), fs.readFileSync(file).subarray(0, 5000));
  await assert.rejects(scanVault(path.join(tmp, "trunc.json")), (e) => e.code === "bad-vault");
  ok(`scan: ${ROWS.length} rows streamed in 4 KB chunks, byte-identical rewrite without them, a truncated file refused`);
}

// --- 3. the move, the gate, the routes -----------------------------------------------------------------------------------------------------
const dataDir = path.join(tmp, "live");
writeVault(dataDir);
const { store } = await openBacklinkStore(path.join(tmp, "state", "backlinks.sqlite"));
let migration;
const vault = createVaultRoutes({ dataDir, gzipBackups: true, requirePrecondition: true, refuseShrink: true, backlinkMove: () => migration?.move() ?? null });
migration = createBacklinkMigration({ vault, store, log: { log() {}, warn() {} } });
const api = createBacklinkApi({ store, migration, sendJson: (res, code, obj) => vault.sendJson(res, code, obj) });
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname.startsWith("/api/backlinks/")) return void api.handle(req, res, url);
  return void vault.handle(req, res, req.url).catch((e) => (res.statusCode = 500, res.end(String(e))));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const putVault = async (data, mtime) => {
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  const r = await fetch(`${base}/__vault/snapshot`, { method: "PUT", headers: { "content-type": "application/json", "content-encoding": "gzip", "x-vault-counts": JSON.stringify(counts), ...(mtime ? { "x-vault-base-mtime": String(mtime) } : {}) }, body: zlib.gzipSync(JSON.stringify(data)) });
  return { status: r.status, body: await r.json() };
};
const meta = async () => (await (await fetch(`${base}/__vault/meta`)).json()).mtimeMs;
const vaultFile = path.join(dataDir, "ranklens-vault.json");

{
  // Before the move: a save without the rows would erase them from the vault, so it waits.
  const { backlinkRow: _drop, linkEntity: _l, domainEntity: _d2, ...without } = VAULT;
  const r = await putVault(without, await meta());
  assert.equal(r.status, 409);
  assert.equal(r.body.code, "backlinks-not-moved");
  ok("gate: a save without the rows is refused while they are still in the vault (backlinks-not-moved)");
}

const originalSha = crypto.createHash("sha256").update(fs.readFileSync(vaultFile)).digest("hex");
const sizeBefore = fs.statSync(vaultFile).size;
{
  // A dry run copies and compares; the vault stays as it was.
  const dry = await migration.run({ dryRun: true });
  assert.equal(dry.rows, ROWS.length);
  assert.deepEqual(dry.mismatches, []);
  assert.equal(crypto.createHash("sha256").update(fs.readFileSync(vaultFile)).digest("hex"), originalSha, "a dry run leaves the vault untouched");
  assert.equal(migration.moved(), false);
  ok(`dry run: ${dry.rows} rows copied and compared, vault untouched`);
}
{
  // The real move, with the heap watched: rows go through one at a time.
  let peak = 0;
  const base0 = process.memoryUsage().heapUsed;
  const timer = setInterval(() => (peak = Math.max(peak, process.memoryUsage().heapUsed)), 5);
  const res = await fetch(`${base}/api/backlinks/migrate?confirm=1`, { method: "POST" });
  assert.equal(res.status, 202);
  for (let i = 0; i < 600 && !migration.moved(); i++) {
    if (migration.status().state === "failed") assert.fail(migration.status().error);
    await new Promise((r) => setTimeout(r, 50));
  }
  clearInterval(timer);
  assert.ok(migration.moved(), "the move finished");
  const report = migration.status().report;
  assert.equal(report.rows, ROWS.length);
  assert.deepEqual(report.mismatches, []);
  assert.deepEqual(report.sampleMismatches, []);
  assert.equal(report.orphanImports.length, 1, "rows whose import is gone are reported, and kept");

  // Per client and per import, what the store holds is what the vault held.
  for (const p of PROJECTS) assert.equal(store.countRows(p.id), ROWS.filter((r) => r.projectId === p.id).length, `${p.id}: rows per client`);
  for (const imp of IMPORTS) assert.equal(store.storedRows(imp.id), ROWS.filter((r) => r.importId === imp.id).length, `${imp.id}: rows per import`);
  assert.equal(store.storedRows("gone-imp"), 3);
  assert.equal(store.totalRows(), ROWS.length);
  const sample = store.rowsPage("p-b", { sourceUrlKey: ROWS.find((r) => r.projectId === "p-b").sourceUrlKey }).rows[0];
  assert.deepEqual(sample, ROWS.find((r) => r.id === sample.id), "a row is stored whole");

  // The vault: everything else untouched, the rows gone, much smaller.
  const after = JSON.parse(fs.readFileSync(vaultFile, "utf8"));
  assert.deepEqual(after, { ...VAULT, backlinkRow: [], linkEntity: [], domainEntity: [] }, "the rows and the two tables derived from them are gone, everything else is as it was");
  assert.deepEqual(report.droppedDerived.linkEntity.rows, VAULT.linkEntity.length);
  assert.deepEqual(report.droppedDerived.domainEntity.rows, VAULT.domainEntity.length);
  const sizeAfter = fs.statSync(vaultFile).size;
  assert.ok(sizeAfter < sizeBefore * 0.1, `the vault is ${Math.round(sizeBefore / 1e6)} MB → ${Math.round(sizeAfter / 1e3)} KB`);
  const counts = JSON.parse(fs.readFileSync(path.join(dataDir, "vault-counts.json"), "utf8"));
  assert.deepEqual([counts.tables.backlinkRow, counts.tables.linkEntity, counts.tables.domainEntity], [0, 0, 0]);
  assert.equal(counts.tables.workItem, 1);

  // The full copy taken first: readable, and exactly the vault as it was; one never pruned.
  const kept = fs.readdirSync(path.join(dataDir, "pre-backlink-move"));
  assert.equal(kept.length, 1);
  assert.match(kept[0], /\.pre-move\.json\.gz$/);
  const restored = zlib.gunzipSync(fs.readFileSync(path.join(dataDir, "pre-backlink-move", kept[0])));
  assert.equal(crypto.createHash("sha256").update(restored).digest("hex"), originalSha, "the pre-move copy IS the old vault");
  assert.ok(fs.readdirSync(path.join(dataDir, "backups")).some((f) => /\.pre-move\.json\.gz$/.test(f)));
  const growth = peak - base0;
  assert.ok(growth < 220 * 1024 * 1024, `no giant string or table in memory: the heap grew ${Math.round(growth / 1e6)} MB for a ${Math.round(sizeBefore / 1e6)} MB vault`);
  ok(`move: ${report.rows} rows, ${report.imports} imports, counts equal per client and per import, vault ${Math.round(sizeBefore / 1e6)} MB → ${Math.round(sizeAfter / 1e3)} KB, pre-move copy is the old vault, heap grew ${Math.round(growth / 1e6)} MB`);
}
{
  assert.deepEqual((await migration.run()).alreadyMoved, true, "a second run does nothing");
  // After the move: a save of the new shape lands; one that still carries rows (an older build) is refused.
  const { backlinkRow: _d, linkEntity: _le, domainEntity: _de, ...without } = VAULT;
  const good = await putVault(without, await meta());
  assert.equal(good.status, 200, JSON.stringify(good.body));
  const old = await putVault({ ...without, backlinkRow: ROWS.slice(0, 5) }, await meta());
  assert.equal(old.status, 409);
  assert.equal(old.body.code, "backlinks-moved");
  assert.equal((JSON.parse(fs.readFileSync(vaultFile, "utf8")).backlinkRow ?? []).length, 0, "…and the vault stays rowless");
  const oldEntities = await putVault({ ...without, linkEntity: VAULT.linkEntity.slice(0, 3) }, await meta());
  assert.equal(oldEntities.status, 409, "an older build's derived tables are refused too");
  assert.equal(oldEntities.body.code, "backlinks-moved");
  ok("gate: after the move a save without rows lands and one carrying rows is refused (backlinks-moved); a second move is a no-op");
}

// --- 3b. table reads are streamed -----------------------------------------------------------------------------------------------------------
{
  const { tableHashes } = await import("../server/vaultPatch.mjs");
  const names = "workItem,linkEntity,emptyTable,notInTheFile,~tombstones,backlinkRow";
  for (const gz of [true, false]) {
    const r = await fetch(`${base}/__vault/tables?names=${encodeURIComponent(names)}&hashes=1`, { headers: gz ? { "accept-encoding": "gzip" } : { "accept-encoding": "identity" } });
    const body = await r.json();
    assert.equal(body.ok, true);
    assert.deepEqual(body.tables.workItem, VAULT.workItem);
    assert.deepEqual(body.tables.linkEntity, [], "a dropped table reads as []");
    assert.deepEqual(body.tables["~tombstones"], VAULT["~tombstones"]);
    assert.deepEqual([body.tables.emptyTable, body.tables.notInTheFile, body.tables.backlinkRow], [[], [], []], "empty, absent and moved tables read as []");
    assert.equal(body.mtimeMs, await meta());
    const old = tableHashes(fs.readFileSync(vaultFile));
    assert.deepEqual(body.tableHashes, old, "the streamed fingerprints are the ones the whole-file walk makes");
  }
  assert.equal((await fetch(`${base}/__vault/tables?names=${encodeURIComponent("bad name!")}`)).status, 400);
  ok("tables: /__vault/tables is streamed from the open file (gzip and plain, absent/empty tables as []), and its fingerprints equal the whole-file walk's");
}

// --- 4. the routes -------------------------------------------------------------------------------------------------------------------------
const get = async (p, h = {}) => {
  const r = await fetch(`${base}${p}`, { headers: h });
  return { status: r.status, body: await r.json() };
};
{
  const st = await get("/api/backlinks/status");
  assert.equal(st.body.rows, ROWS.length);
  assert.ok(st.body.movedAt);
  const imps = await get("/api/backlinks/imports?client=p-a");
  assert.equal(imps.body.imports.length, 5, "p-a's four imports and the one whose record was lost");
  assert.ok(imps.body.imports.every((i) => i.complete));
  const state = await get("/api/backlinks/state");
  assert.equal(state.body.imports.find((i) => i.id === "p-a-imp0").storedRows, 1500);

  // a new import from a browser: chunks (gzip too), commit checks the count, replace retires the old one
  const rec = { id: "p-c-new", projectId: "p-c", tool: "ahrefs", reportType: "ahrefs_backlinks", targetScope: "site", asOf: "2026-10-01", importedAt: 9e12, rowCount: 5, label: "new" };
  const post = (p, body, gz) => fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json", ...(gz ? { "content-encoding": "gzip" } : {}) }, body: gz ? zlib.gzipSync(JSON.stringify(body)) : JSON.stringify(body) });
  assert.equal((await post("/api/backlinks/import", { import: rec })).status, 200);
  const rs = Array.from({ length: 5 }, (_, n) => mkRow("p-c", "p-c-new", 70_000 + n));
  assert.equal((await (await post("/api/backlinks/rows?import=p-c-new", { rows: rs.slice(0, 3) }, true)).json()).stored, 3);
  const bad = await post("/api/backlinks/commit?import=p-c-new", { rowCount: 5 });
  assert.equal(bad.status, 400, "a chunk that never arrived is an error");
  assert.equal((await bad.json()).code, "count-mismatch");
  assert.equal((await post("/api/backlinks/rows?import=p-c-new", { rows: rs.slice(2) })).status, 200, "the same row twice is fine");
  const before = store.countRows("p-c");
  const fin = await post("/api/backlinks/commit?import=p-c-new", { rowCount: 5, retire: ["p-c-imp3"] });
  assert.equal(fin.status, 200);
  assert.equal(store.countRows("p-c"), before - store.storedRows("p-c-imp3") + 5);
  assert.equal(store.storedRows("p-c-imp3"), ROWS.filter((r) => r.importId === "p-c-imp3").length, "retired, not deleted");
  assert.equal((await post("/api/backlinks/rows?import=nope", { rows: [] })).status, 404);

  // paged, filtered
  let after = 0;
  let n = 0;
  for (;;) {
    const pg = (await get(`/api/backlinks/rows?client=p-a&import=p-a-imp1&limit=400&after=${after}`)).body;
    n += pg.rows.length;
    if (!pg.next) break;
    after = pg.next;
  }
  assert.equal(n, ROWS.filter((r) => r.importId === "p-a-imp1").length);
  assert.equal((await get("/api/backlinks/count?client=p-a&source_domain=site1.example")).body.count, ROWS.filter((r) => r.projectId === "p-a" && r.sourceDomainKey === "site1.example" && r.importId !== "gone-imp").length + ROWS.filter((r) => r.importId === "gone-imp" && r.sourceDomainKey === "site1.example").length);
  assert.equal((await get("/api/backlinks/rows")).status, 400);

  // the stream: one row a line, gzip, never one body
  const sr = await fetch(`${base}/api/backlinks/stream?client=p-b&imports=p-b-imp0,p-b-imp1`, { headers: { "accept-encoding": "gzip" } });
  assert.equal(sr.headers.get("content-type"), "application/x-ndjson");
  const lines = (await sr.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(lines.length, ROWS.filter((r) => r.importId === "p-b-imp0" || r.importId === "p-b-imp1").length);
  assert.deepEqual(lines[3], ROWS.find((r) => r.id === lines[3].id));
  ok("routes: import → gzip chunks → commit (count-mismatch refused, replay fine, replace retires), keyset paging, filters, NDJSON stream");

  // 5. the MCP reader: rows for ONE client, from the store, over HTTP, the same links as reconcile makes from the original rows
  process.env.RANKLENS_URL = base;
  const { setTransport } = await import("../mcp/vaultSource.mjs");
  setTransport((p, init) => fetch(`${base}${p}`, init));
  const { ensureBacklinkRows, clearBacklinkRowCache, domainLookup } = await import("../mcp/linkRows.mjs");
  const { reconcileBacklinks } = await import("../mcp/engine.mjs");
  const exp = (pid) => ({ project: PROJECTS.find((p) => p.id === pid), backlinkImports: IMPORTS.filter((i) => i.projectId === pid), backlinkRows: [] });
  const e = await ensureBacklinkRows(exp("p-a"));
  const original = { backlinkImports: IMPORTS.filter((i) => i.projectId === "p-a"), backlinkRows: ROWS.filter((r) => r.projectId === "p-a") };
  const a = reconcileBacklinks(e);
  const b = reconcileBacklinks(original);
  assert.ok(a.links.length > 100, "there are links");
  assert.deepEqual(a.links, b.links, "the same reconciled links from the store as from the vault's rows");
  assert.deepEqual(a.domains, b.domains);
  assert.equal(e.backlinkRows.length < ROWS.filter((r) => r.projectId === "p-a").length, true, "only the current imports' rows are read");
  const all = await ensureBacklinkRows(exp("p-a"), { all: true });
  assert.equal(all.backlinkRows.length, ROWS.filter((r) => r.projectId === "p-a" && r.importId !== "gone-imp").length, "all: every import the client lists");
  // rows are held for only a few clients: an older one is released, and says so instead of reading as empty
  const held = await ensureBacklinkRows(exp("p-a"));
  for (const pid of ["p-b", "p-c"]) await ensureBacklinkRows(exp(pid));
  await ensureBacklinkRows(exp("p-b"), { all: true });
  assert.throws(() => held.backlinkRows.length, /released from memory/);
  const lk = await domainLookup(["site1.example", "zzz.example"]);
  assert.ok(lk.present.has("site1.example") && !lk.present.has("zzz.example"));
  assert.ok(lk.clients.get("site1.example").length >= 2, "which clients a site is in, across all");
  clearBacklinkRowCache();
  ok("MCP reader: one client's rows over HTTP/NDJSON equal the vault's rows after reconcile; all-imports; released clients say so; domain lookup across clients");
}

// --- 5b. after the emergency split (server/vaultSplit.mjs): the rows come from vault-split/backlinkRow.json --------------------------------------
{
  const { splitBigTables } = await import("../server/vaultSplit.mjs");
  const root = path.join(tmp, "split-live");
  const vdir = path.join(root, "vault");
  const sdir = path.join(root, "vault-split");
  writeVault(vdir);
  const r = await splitBigTables({ vaultFile: path.join(vdir, "ranklens-vault.json"), outDir: sdir, thresholdBytes: 1024, log() {} });
  assert.equal(r.done, true);
  const slim = JSON.parse(fs.readFileSync(path.join(vdir, "ranklens-vault.json"), "utf8"));
  assert.equal(slim.backlinkRow.length, 0, "the vault holds no rows after the split");
  assert.equal(slim.backlinkImport.length, IMPORTS.length, "…but still the import records");

  const s3 = (await openBacklinkStore(":memory:")).store;
  let m3;
  const v3 = createVaultRoutes({ dataDir: vdir, gzipBackups: true, requirePrecondition: true, refuseShrink: true, backlinkMove: () => m3?.move() ?? null });
  m3 = createBacklinkMigration({ vault: v3, store: s3, splitDir: sdir, log: { log() {}, warn() {} } });
  const plan = await m3.plan();
  assert.equal(plan.split.rows, ROWS.length, "the plan sees the split file and its manifest");

  // A manifest that does not match its file stops the move, the vault and the split files untouched.
  const manifestFile = path.join(sdir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  fs.writeFileSync(manifestFile, JSON.stringify({ ...manifest, moved: { ...manifest.moved, backlinkRow: { ...manifest.moved.backlinkRow, rows: ROWS.length + 5 } } }));
  const shaBefore = crypto.createHash("sha256").update(fs.readFileSync(path.join(vdir, "ranklens-vault.json"))).digest("hex");
  await assert.rejects(m3.run(), (e) => e.code === "verify-failed" && e.report.mismatches.some((x) => x.manifestRows === ROWS.length + 5));
  assert.equal(m3.moved(), false);
  assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(vdir, "ranklens-vault.json"))).digest("hex"), shaBefore, "a refused move leaves the vault as it was");
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));

  const rep = await m3.run();
  assert.equal(rep.rows, ROWS.length, "every row of the split file went in");
  assert.deepEqual(rep.mismatches, []);
  assert.equal(rep.fromSplit.rows, ROWS.length);
  for (const p of PROJECTS) assert.equal(s3.countRows(p.id), ROWS.filter((x) => x.projectId === p.id).length, `${p.id}: rows per client`);
  for (const imp of IMPORTS) assert.equal(s3.storedRows(imp.id), ROWS.filter((x) => x.importId === imp.id).length, `${imp.id}: rows per import`);
  assert.equal(s3.imports("p-a").length, 5, "the imports are complete and visible");
  assert.equal(m3.moved(), true);
  assert.ok(fs.existsSync(path.join(sdir, "backlinkRow.json")), "the split file is kept, never deleted");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(vdir, "ranklens-vault.json"), "utf8")).workItem, VAULT.workItem);
  ok(`after the emergency split: ${rep.rows} rows imported from vault-split/backlinkRow.json, checked against the manifest (a wrong manifest refuses the move), vault and split files untouched on failure`);
}

// --- 6. a move that cannot verify leaves the vault alone -----------------------------------------------------------------------------------
{
  const dir2 = path.join(tmp, "live2");
  fs.mkdirSync(dir2, { recursive: true });
  fs.writeFileSync(path.join(dir2, "ranklens-vault.json"), JSON.stringify(VAULT).slice(0, 4000)); // truncated
  const s2 = (await openBacklinkStore(":memory:")).store;
  const v2 = createVaultRoutes({ dataDir: dir2, gzipBackups: true });
  const m2 = createBacklinkMigration({ vault: v2, store: s2, log: { log() {}, warn() {} } });
  const sha = crypto.createHash("sha256").update(fs.readFileSync(path.join(dir2, "ranklens-vault.json"))).digest("hex");
  await assert.rejects(m2.run());
  assert.equal(m2.status().state, "failed");
  assert.equal(m2.moved(), false);
  assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(dir2, "ranklens-vault.json"))).digest("hex"), sha, "the vault is exactly as it was");
  assert.deepEqual(fs.readdirSync(dir2).filter((f) => f.endsWith(".tmp") || f.startsWith(".")), [], "no staged file left behind");
  // rollback: clearing the record lets the vault take rows again
  migration.rollback();
  assert.equal(migration.moved(), false);
  ok("failure: a vault that cannot be read is left exactly as it was, nothing staged; rollback clears the record");
}

server.close();
store.close();
console.log("backlink_store_check: all passed");
