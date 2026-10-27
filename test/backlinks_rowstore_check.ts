// The browser's backlink-row door (src/lib/backlinks/rowStore.ts), against both backends.
//   (a) LOCAL: Dexie `backlinkRow`, as before (vite dev, no server store): import -> rows -> replace-in-place -> diff.
//   (b) SERVER: the REAL createBacklinkApi (server/backlinkApi.mjs) over an in-memory store (server/backlinkStore.mjs), behind a node:http
//       server in this process. Rows go to the store and none are written to Dexie; replace-in-place retires the old import; reads by import /
//       source URL key come from the server; hand-entered links, export and restore go through it too.
//   (c) syncLocalRowsToServer: rows that exist only in Dexie reach the server, once; a second run sends nothing.
//
// SAFETY: fake-indexeddb + an in-memory SQLite + a loopback server on an ephemeral port: nothing outside this process.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/backlinks_rowstore_check.ts
import "fake-indexeddb/auto";
import http from "node:http";
import type { AddressInfo } from "node:net";

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("  FAIL:", msg);
    failures++;
  } else {
    console.log("  ok:", msg);
  }
}
function eq(actual: unknown, expected: unknown, msg: string): void {
  assert(JSON.stringify(actual) === JSON.stringify(expected), `${msg} (got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)})`);
}

const mem = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};
// The companion push after every recompute goes nowhere; the real fetch is kept for the loopback server.
const realFetch = globalThis.fetch;
globalThis.fetch = (async () => new Response("{}", { status: 200 })) as typeof fetch;

(globalThis as { self?: unknown }).self = globalThis;
let workerModule: Promise<unknown> | null = null;
class InProcessWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  postMessage(req: unknown): void {
    workerModule ??= import("@/lib/worker/backlinks.worker");
    void workerModule.then(() => {
      const g = globalThis as unknown as { postMessage: (m: unknown) => void; onmessage: (e: { data: unknown }) => void };
      g.postMessage = (m) => this.onmessage?.({ data: m });
      g.onmessage({ data: req });
    });
  }
  terminate(): void {}
}
(globalThis as { Worker?: unknown }).Worker = InProcessWorker;

const utf8 = (s: string): ArrayBuffer => new TextEncoder().encode(s).buffer as ArrayBuffer;
const HDR = "Referring page URL,Target URL,Anchor,Domain rating,Last seen\n";
const csv = (rows: [string, string][], seen: string): string => HDR + rows.map(([u, a]) => `${u},https://client.com/,${a},10,${seen}`).join("\n") + "\n";

async function main(): Promise<void> {
  const { db } = await import("@/lib/db");
  const rs = await import("@/lib/backlinks/rowStore");
  const { importBacklinkFiles, deleteBacklinkImport } = await import("@/lib/backlinks/importer");
  const { latestImportDiff } = await import("@/lib/backlinks/diff");
  const { addManualLinks, manualLinkCount } = await import("@/lib/backlinks/manualLinks");
  const { exportProjectData } = await import("@/lib/exportData");
  const { restoreBacklinksFromExport } = await import("@/lib/backlinks/restore");
  const { openBacklinkStore } = await import("../server/backlinkStore.mjs");
  const { createBacklinkApi } = await import("../server/backlinkApi.mjs");

  const now = Date.now();
  const project = (id: string) => db.project.add({ id, name: id, gscProperty: "sc-domain:client.com", createdAt: now, updatedAt: now } as never);

  // --- the probe -----------------------------------------------------------------------------------------------
  console.log("probe — no server store means local");
  rs.configureRowStore({}); // the stub fetch answers {} (no ok:true, no row count)
  eq(await rs.rowBackend(), "local", "a server that does not answer like the store is the local backend");

  // === (a) LOCAL ====================================================================================================
  console.log("(a) local backend — the old behaviour");
  rs.configureRowStore({ mode: "local" });
  await project("pl");
  await importBacklinkFiles("pl", [{ name: "client.com-backlinks_a.csv", buffer: utf8(csv([["https://a.com/1", "a"], ["https://b.com/1", "b"], ["https://c.com/1", "c"]], "2026-09-20")) }]);
  const lImp = await db.backlinkImport.where("projectId").equals("pl").toArray();
  eq(lImp.length, 1, "one import");
  eq(await db.backlinkRow.where("importId").equals(lImp[0].id).count(), 3, "its rows are in Dexie");
  eq((await rs.rowsByImport("pl", lImp[0].id)).length, 3, "rowsByImport reads them");
  eq((await rs.rowsBySourceUrlKey("pl", "a.com/1")).map((r) => r.anchor), ["a"], "rowsBySourceUrlKey finds a referring page");
  eq(await rs.countByImport("pl", lImp[0].id), 3, "countByImport");
  await importBacklinkFiles("pl", [{ name: "client.com-backlinks_a2.csv", buffer: utf8(csv([["https://d.com/1", "d"]], "2026-09-20")) }]);
  const lImp2 = await db.backlinkImport.where("projectId").equals("pl").toArray();
  eq(lImp2.length, 1, "replace-in-place leaves one import");
  eq(await db.backlinkRow.where("importId").equals(lImp[0].id).count(), 0, "the replaced import's rows are gone");
  eq((await db.linkEntity.where("projectId").equals("pl").toArray()).map((l) => l.sourceUrlKey), ["d.com/1"], "reconcile reads the rows");
  await importBacklinkFiles("pl", [{ name: "client.com-backlinks_b.csv", buffer: utf8(csv([["https://d.com/1", "d"], ["https://e.com/1", "e"]], "2026-09-27")) }]);
  const lDiff = await latestImportDiff("pl");
  eq(lDiff?.links.added.length, 1, "diff reads both imports' rows (one link added)");

  // === (b) SERVER ===================================================================================================
  console.log("(b) server backend — the real API over an in-memory store");
  const opened = await openBacklinkStore(":memory:");
  if (!opened.ok) throw new Error("store did not open: " + opened.reason);
  const store = opened.store;
  const api = createBacklinkApi({
    store,
    sendJson: (res: http.ServerResponse, code: number, obj: unknown) => {
      res.statusCode = code;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(obj));
    },
  });
  const server = http.createServer((req, res) => {
    void api.handle(req, res, new URL(req.url || "/", "http://x")).catch((e: unknown) => {
      res.statusCode = 500;
      res.end(String(e));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  rs.configureRowStore({ baseUrl, fetch: realFetch });
  try {
    eq(await rs.rowBackend(), "server", "the probe finds the store");

    await project("ps");
    const sum = await importBacklinkFiles("ps", [{ name: "client.com-backlinks_a.csv", buffer: utf8(csv([["https://a.com/1", "a"], ["https://b.com/1", "b"], ["https://c.com/1", "c"]], "2026-09-20")) }]);
    eq(sum.totalRows, 3, "summary counts the rows");
    const sImp = await db.backlinkImport.where("projectId").equals("ps").toArray();
    eq(sImp.length, 1, "the import record is in Dexie");
    eq(await db.backlinkRow.where("projectId").equals("ps").count(), 0, "NO rows are written to Dexie");
    const onServer = store.getImport(sImp[0].id);
    assert(!!onServer && onServer.complete === true && onServer.storedRows === 3, "the server holds the import, complete, with 3 rows");
    eq((await rs.rowsByImport("ps", sImp[0].id)).length, 3, "rowsByImport streams them back");
    eq((await db.linkEntity.where("projectId").equals("ps").toArray()).map((l) => l.sourceUrlKey).sort(), ["a.com/1", "b.com/1", "c.com/1"], "reconcile (reads rows from the server) produced the links");
    eq((await rs.rowsBySourceUrlKey("ps", "b.com/1")).map((r) => r.anchor), ["b"], "rowsBySourceUrlKey reads one referring page from the server");
    const many = await rs.rowsBySourceUrlKeys("ps", [...Array.from({ length: 70 }, (_, i) => `nope${i}.com/x`), "a.com/1", "c.com/1"]);
    eq([...many.keys()].sort(), ["a.com/1", "c.com/1"], "rowsBySourceUrlKeys with many keys (one pass over the client's rows)");
    eq(await rs.countByImport("ps", sImp[0].id), 3, "countByImport from the server");

    // replace-in-place: same tool, report, scope and date
    const firstId = sImp[0].id;
    const sum2 = await importBacklinkFiles("ps", [{ name: "client.com-backlinks_a2.csv", buffer: utf8(csv([["https://d.com/1", "d"], ["https://e.com/1", "e"]], "2026-09-20")) }]);
    assert(sum2.warnings.some((w) => w.includes("replaced")), "the replace is said out loud");
    const sImp2 = await db.backlinkImport.where("projectId").equals("ps").toArray();
    eq(sImp2.length, 1, "Dexie keeps one import");
    assert(sImp2[0].id !== firstId, "…the new one");
    eq(store.imports("ps").map((i: { id: string }) => i.id), [sImp2[0].id], "the server's live imports: only the new one");
    const old = store.getImport(firstId);
    assert(!!old && old.retiredAt != null && old.storedRows === 3, "the old import is retired, its rows still stored (nothing deleted)");
    eq((await db.linkEntity.where("projectId").equals("ps").toArray()).map((l) => l.sourceUrlKey).sort(), ["d.com/1", "e.com/1"], "reconcile follows the replacement");

    // a newer snapshot -> diff reads both imports' rows from the server
    await importBacklinkFiles("ps", [{ name: "client.com-backlinks_b.csv", buffer: utf8(csv([["https://d.com/1", "d"], ["https://f.com/1", "f"]], "2026-09-27")) }]);
    const sDiff = await latestImportDiff("ps");
    eq([sDiff?.links.added.length, sDiff?.links.removed.length], [1, 1], "diff via the server: one link added, one dropped out");

    // hand-entered links
    const m1 = await addManualLinks("ps", "https://hand.com/page");
    eq(m1.added, 1, "a manual link is added");
    const m2 = await addManualLinks("ps", "https://hand.com/page\nhttps://hand2.com/x");
    eq([m2.added, m2.alreadyPresent], [1, 1], "…and a second add sees the first (read from the server)");
    eq(await manualLinkCount("ps"), 2, "manualLinkCount");
    const manual = (await db.backlinkImport.where("projectId").equals("ps").toArray()).find((i) => i.tool === "manual")!;
    eq(manual.rowCount, 2, "the Dexie record's rowCount follows");
    const manualOnServer = store.getImport(manual.id);
    assert(!!manualOnServer && manualOnServer.complete === true && manualOnServer.storedRows === 2, "the manual import is complete on the server with 2 rows");
    eq(await db.backlinkRow.where("projectId").equals("ps").count(), 0, "still no rows in Dexie");

    // export + restore go through the store
    const exported = (await exportProjectData("ps")) as { backlinkRows: unknown[]; backlinkImports: { id: string }[] };
    assert(exported.backlinkRows.length >= 4, `export carries the rows read from the server (${exported.backlinkRows.length})`);
    await project("pr");
    const restored = await restoreBacklinksFromExport("pr", JSON.parse(JSON.stringify(exported)));
    eq(restored.rows, exported.backlinkRows.length, "restore reports the rows");
    eq(store.countRows("pr"), exported.backlinkRows.length, "restored rows are on the server under the new client");
    eq(await db.backlinkRow.where("projectId").equals("pr").count(), 0, "…not in Dexie");

    // delete retires on the server
    const toDelete = (await db.backlinkImport.where("projectId").equals("ps").toArray()).find((i) => i.tool !== "manual" && i.asOf === "2026-09-27")!;
    await deleteBacklinkImport(toDelete.id);
    const gone = store.getImport(toDelete.id);
    assert(!!gone && gone.retiredAt != null && gone.storedRows === 2, "deleteBacklinkImport retires the import on the server (rows kept)");
    assert(!(await db.backlinkImport.get(toDelete.id)), "…and removes the Dexie record");

    // === (c) the one-time upload ==================================================================================
    console.log("(c) syncLocalRowsToServer");
    rs.configureRowStore({ mode: "local" });
    await project("pu");
    await importBacklinkFiles("pu", [{ name: "client.com-backlinks_u.csv", buffer: utf8(csv([["https://u1.com/1", "a"], ["https://u2.com/1", "b"], ["https://u3.com/1", "c"]], "2026-09-20")) }]);
    const uImp = (await db.backlinkImport.where("projectId").equals("pu").toArray())[0];
    eq(await db.backlinkRow.where("importId").equals(uImp.id).count(), 3, "(setup) three rows only in Dexie");
    // an import with no rows locally, and one the server has half of
    await db.backlinkImport.add({ ...uImp, id: "empty_one", contentHash: "empty", asOf: "2026-01-01", rowCount: 5 });
    await db.backlinkImport.add({ ...uImp, id: "half_one", contentHash: "half", asOf: "2026-02-01", rowCount: 3, reportType: "backlinks", targetScope: "half" });
    const halfRows = Array.from({ length: 3 }, (_, i) => ({ id: `half_r${i}`, importId: "half_one", projectId: "pu", granularity: "sourcePage" as const, sourceUrlKey: `h${i}.com/x`, sourceDomainKey: `h${i}.com` }));
    await db.backlinkRow.bulkAdd(halfRows as never[]);
    rs.configureRowStore({ baseUrl, fetch: realFetch });
    await rs.beginImport({ ...uImp, id: "half_one", contentHash: "half", asOf: "2026-02-01", rowCount: 3 });
    await rs.addRows("half_one", halfRows.slice(0, 2) as never[]);
    eq(store.getImport("half_one")?.storedRows, 2, "(setup) the server holds 2 of 3 for one import");
    // before the upload, a read still sees this browser's rows
    eq((await rs.rowsByImport("pu", uImp.id)).length, 3, "a read in server mode falls back to Dexie's rows until they are uploaded");

    const r1 = await rs.syncLocalRowsToServer();
    // Four imports: this one (3), the half-known one (3), and the two the local phase (a) left in Dexie ("pl": 1 + 2 rows).
    eq([r1.imports, r1.rows, r1.failed], [4, 9, 0], "first run uploads every import the server lacks rows of (unknown ones, and the half-known one)");
    eq(store.countRows("pl"), 3, "(the local phase's own imports arrived too)");
    const uOn = store.getImport(uImp.id);
    assert(!!uOn && uOn.complete === true && uOn.storedRows === 3, "the Dexie-only import is on the server, complete, 3 rows");
    assert(store.getImport("half_one")?.storedRows === 3 && store.getImport("half_one")?.complete === true, "the half-known import is completed (3 rows)");
    assert(store.getImport("empty_one") == null, "an import with no local rows is skipped");
    eq(await db.backlinkRow.where("importId").equals(uImp.id).count(), 3, "local rows are never deleted");
    const total = store.totalRows();
    const r2 = await rs.syncLocalRowsToServer();
    eq([r2.imports, r2.rows, r2.failed], [0, 0, 0], "second run sends nothing");
    mem.clear();
    const r3 = await rs.syncLocalRowsToServer();
    eq([r3.imports, r3.failed, store.totalRows()], [0, 0, total], "…even with the localStorage flags gone (the server's /state says it is all there)");
    eq((await rs.rowsByImport("pu", uImp.id)).length, 3, "reads now come from the server");
  } finally {
    server.close();
    rs.configureRowStore({});
  }

  if (failures > 0) {
    console.error(`\n${failures} failure(s)`);
    process.exit(1);
  }
  console.log("\nOK");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
