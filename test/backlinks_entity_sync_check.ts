// The reconciled links and domains are not in the vault any more (UNSYNCED, src/lib/vault.ts): each browser rebuilds its own from the rows in the
// server's store (src/lib/backlinks/entitySync.ts). A new device rebuilds what it lacks; a client whose data changed elsewhere is rebuilt; this
// browser's own entities from before the move are trusted once; with no server store nothing is touched.
//
// (the setup below is backlinks_rowstore_check.ts's)
//   (a) LOCAL: Dexie `backlinkRow`, as before (vite dev, no server store): import -> rows -> replace-in-place -> diff.
//   (b) SERVER: the REAL createBacklinkApi (server/backlinkApi.mjs) over an in-memory store (server/backlinkStore.mjs), behind a node:http
//       server in this process. Rows go to the store and none are written to Dexie; replace-in-place retires the old import; reads by import /
//       source URL key come from the server; hand-entered links, export and restore go through it too.
//   (c) syncLocalRowsToServer: rows that exist only in Dexie reach the server, once; a second run sends nothing.
//
// SAFETY: fake-indexeddb + an in-memory SQLite + a loopback server on an ephemeral port: nothing outside this process.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/backlinks_entity_sync_check.ts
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
  const { importBacklinkFiles } = await import("@/lib/backlinks/importer");
  const { syncEntities, entitySignature } = await import("@/lib/backlinks/entitySync");
  const { openBacklinkStore } = await import("../server/backlinkStore.mjs");
  const { createBacklinkApi } = await import("../server/backlinkApi.mjs");
  const now = Date.now();
  const project = (id: string) => db.project.add({ id, name: id, gscProperty: "sc-domain:client.com", createdAt: now, updatedAt: now } as never);
  const keys = async (id: string) => (await db.linkEntity.where("projectId").equals(id).toArray()).map((l) => l.sourceUrlKey).sort();

  // No server store: nothing to compare against, nothing touched.
  rs.configureRowStore({ mode: "local" });
  await project("pl");
  await importBacklinkFiles("pl", [{ name: "client.com-backlinks_a.csv", buffer: utf8(csv([["https://a.com/1", "a"]], "2026-09-20")) }]);
  const before = await keys("pl");
  eq(await syncEntities(), { rebuilt: 0, trusted: 0, failed: 0, waiting: 0 }, "local backend: nothing to do");
  eq(await keys("pl"), before, "…and its entities are untouched");

  const opened = await openBacklinkStore(":memory:");
  if (!opened.ok) throw new Error(opened.reason);
  const store = opened.store;
  const api = createBacklinkApi({ store, sendJson: (res: http.ServerResponse, code: number, obj: unknown) => ((res.statusCode = code), res.setHeader("Content-Type", "application/json"), res.end(JSON.stringify(obj))) });
  const server = http.createServer((req, res) => void api.handle(req, res, new URL(req.url || "/", "http://x")).catch(() => (res.statusCode = 500)));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  rs.configureRowStore({ baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, fetch: realFetch });
  try {
    eq(await rs.rowBackend(), "server", "the probe finds the store");
    await project("pe");
    await importBacklinkFiles("pe", [{ name: "client.com-backlinks_a.csv", buffer: utf8(csv([["https://a.com/1", "a"], ["https://b.com/1", "b"]], "2026-09-20")) }]);
    eq(await keys("pe"), ["a.com/1", "b.com/1"], "an import builds the entities here, from the rows it sent to the server");
    mem.clear();

    // This browser's own, built before the move and never recorded: trusted once, and recorded.
    const r0 = await syncEntities();
    eq([r0.rebuilt, r0.trusted], [0, 2], "entities already here (this client's and the local-backend one above), built after the newest import: trusted once");
    assert(!!mem.get("ranklens:entitySig:pe"), "…and the signature recorded");
    eq(await syncEntities(), { rebuilt: 0, trusted: 0, failed: 0, waiting: 0 }, "a second pass has nothing to do");

    // A new device: the vault brought the import record (small), not the entities.
    await db.linkEntity.where("projectId").equals("pe").delete();
    await db.domainEntity.where("projectId").equals("pe").delete();
    const r1 = await syncEntities();
    eq([r1.rebuilt, r1.failed], [1, 0], "missing entities are rebuilt");
    eq(await keys("pe"), ["a.com/1", "b.com/1"], "…from the server's rows, the same links");
    assert((await db.domainEntity.where("projectId").equals("pe").count()) > 0, "…and the referring domains");

    // Rows not in the store yet (the server still moving them in): not built from nothing.
    await project("pw");
    await db.backlinkImport.add({ id: "pw-imp", projectId: "pw", tool: "ahrefs", reportType: "ahrefs_backlinks", targetScope: "site", asOf: "2026-09-01", importedAt: now, rowCount: 500, label: "w", contentHash: "w", columnsDetected: [], unmappedHeaders: [], formatConfidence: "exact", duplicatesMerged: 0, skippedRows: 0, truncated: false, fileName: "w.csv" } as never);
    eq((await syncEntities()).waiting, 1, "a client whose import lists rows the store does not have yet waits");
    eq(await keys("pw"), [], "…and is not built from nothing");
    await db.backlinkImport.delete("pw-imp");

    // An import made on another device: its record arrives in the vault, its rows are in the store, the entities here are stale.
    const rec = { id: "other-device-import", projectId: "pe", tool: "semrush", reportType: "semrush_backlinks", targetScope: "site", asOf: "2026-10-01", importedAt: now + 1000, rowCount: 1, label: "other", contentHash: "h", columnsDetected: [], unmappedHeaders: [], formatConfidence: "exact", duplicatesMerged: 0, skippedRows: 0, truncated: false, fileName: "x.csv" };
    await rs.beginImport(rec as never);
    await rs.addRows(rec.id, [{ id: "o1", importId: rec.id, projectId: "pe", granularity: "link", sourceUrlRaw: "https://z.com/1", targetUrlRaw: "https://client.com/", sourceUrlKey: "z.com/1", sourceUrlLenient: "z.com/1", sourceDomainKey: "z.com", sourceRegDomain: "z.com", targetUrlKey: "client.com", linkKey: "z.com/1 client.com", anchor: "z" } as never]);
    await rs.commitImport(rec.id, 1, []);
    await db.backlinkImport.add(rec as never);
    const stale = await entitySignature("pe");
    assert(stale !== mem.get("ranklens:entitySig:pe"), "the signature moved");
    const r2 = await syncEntities();
    eq(r2.rebuilt, 1, "a client whose data changed elsewhere is rebuilt");
    assert((await keys("pe")).includes("z.com/1"), "…and has the new link");
    eq(await syncEntities(), { rebuilt: 0, trusted: 0, failed: 0, waiting: 0 }, "then it is quiet again");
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
