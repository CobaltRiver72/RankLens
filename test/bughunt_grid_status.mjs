// Bug hunt, map grid status (a REAL throwaway server, no key: nothing can spend; a real MCP client):
//   6.  a scheduled keyword whose scans gave up (2 failed in a row) says so on /grid/keywords, grid_scan and set_grid_schedule, with the last error;
//       a manual scan that works clears it; an unscheduled keyword, or one that has a good scan since, never reads as given up.
//   8.  /grid/scans for the whole client returns more than the store's default 60 scans (older months of a report, KPI and baseline kept).
//   16. the server's "scan before" uses the app's grid rule (1e-4 of a degree), not its own tighter 1e-5.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_grid_status.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { gaveUpText, keywordOptions } from "../src/lib/grid/keywordStatus.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const DAY = 86_400_000;
const HOME = { lat: 36.74, lng: -119.78 };
const now = Date.now();
const P = { id: "p-bh", name: "Tint Pros Fresno", client: "https://tintpros.invalid/", domain: "tintpros.invalid", createdAt: 1, updatedAt: 1, homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "42" }, mapGrid: { size: 5, spacingMiles: 1, zoom: 12, weekly: ["ppf fresno", "window tint"], scheduled: [{ keyword: "ppf fresno", cadence: "weekly" }, { keyword: "window tint", cadence: "weekly" }] } };

const srv = await startThrowawayServer({
  password: "bh grid",
  async beforeStart(stateDir) {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    const scan = (id, keyword, at, status, { error = null, center = HOME } = {}) => {
      store.createScan({ id, client: P.id, keyword, center, size: 5, spacing: 1, zoom: 12, device: "desktop", startedAt: at, cost: 0.015 });
      store.finishScan(id, { status, finishedAt: at + 60_000, error });
    };
    // Two failed scans in a row on a scheduled keyword: the schedule gave up. The same on a keyword that was never scheduled: not "given up".
    scan("f1", "ppf fresno", now - 3 * DAY, "failed", { error: "DataForSEO: Insufficient funds" });
    scan("f2", "ppf fresno", now - 2 * DAY, "failed", { error: "no key" });
    scan("u1", "ceramic", now - 3 * DAY, "failed", { error: "x" });
    scan("u2", "ceramic", now - 2 * DAY, "failed", { error: "x" });
    // Failed, failed, then a good one: working again.
    scan("w1", "window tint", now - 9 * DAY, "failed", { error: "x" });
    scan("w2", "window tint", now - 8 * DAY, "failed", { error: "x" });
    scan("w3", "window tint", now - 1 * DAY, "done");
    // Two scans of one keyword whose pin moved 5e-5 degrees (about 5 m): the same grid by the app's rule.
    scan("a1", "auto detailing", now - 9 * DAY, "done");
    scan("a2", "auto detailing", now - 2 * DAY, "done", { center: { lat: HOME.lat + 5e-5, lng: HOME.lng } });
    // A year of one keyword: 70 scans, more than the store's default of 60.
    for (let i = 0; i < 70; i++) scan(`b${i}`, "bulk keyword", now - (100 + i) * DAY, "done");
    store.close();
  },
});
let client;
async function call(name, args = {}) {
  const res = await client.callTool({ name, arguments: { project: P.id, ...args } });
  const text = res.content?.[0]?.text ?? "";
  assert.ok(!res.isError, `${name} failed: ${text.slice(0, 500)}`);
  return JSON.parse(text);
}

async function main() {
  const kws = ["ppf fresno", "window tint", "ceramic", "auto detailing", "bulk keyword"].map((q) => ({ id: `${P.id}|${q}`, projectId: P.id, query: q, status: "active", addedAt: 1, location: "Fresno, CA" }));
  assert.equal((await srv.putVault({ project: [P], trackedKeyword: kws, serpCheck: [], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "bh grid";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "bh-grid", version: "1" });
  await client.connect(b);

  // 6: the keyword list the app reads
  const k = (await srv.app("GET", `/api/market/grid/keywords?client=${P.id}`)).body.keywords;
  const by = (q) => k.find((x) => x.keyword === q);
  assert.equal(by("ppf fresno").gaveUp, true, "two failed scans in a row on a scheduled keyword: given up");
  assert.equal(by("ppf fresno").gaveUpError, "no key", "the last failed scan's error");
  assert.ok(by("ppf fresno").gaveUpAt > 0);
  assert.equal(by("ceramic").gaveUp, undefined, "not on a schedule: nothing was given up");
  assert.equal(by("window tint").gaveUp, undefined, "a good scan since: scanning again");
  assert.equal(gaveUpText(by("ppf fresno")), "Gave up after 2 failed scans: no key. Scan by hand to start again.");
  assert.equal(gaveUpText(by("window tint")), null);
  const opt = keywordOptions([{ query: "ppf fresno" }], [by("ppf fresno")], [{ keyword: "ppf fresno", cadence: "weekly" }], () => "x")[0].options[0];
  assert.match(opt.label, /gave up after 2 failed scans/);
  log("  ok: /grid/keywords says a scheduled keyword gave up (and why); an unscheduled one or one with a good scan since does not");

  // 6, MCP: the schedule's status and the by-hand scan's note
  const sched = await call("set_grid_schedule", { dryRun: true });
  const row = sched.schedule.find((x) => x.keyword === "ppf fresno");
  assert.equal(row.gaveUp, true);
  assert.match(row.status, /Gave up after 2 failed scans: no key\. Scan by hand to start again\./);
  assert.equal(sched.schedule.find((x) => x.keyword === "window tint").gaveUp, undefined);
  assert.deepEqual(sched.gaveUp.map((g) => g.keyword), ["ppf fresno"]);
  const gs = await call("grid_scan", { keywords: ["ppf fresno", "window tint"] });
  assert.deepEqual(gs.gaveUp.map((g) => g.keyword), ["ppf fresno"], "only the asked keywords that gave up");
  assert.equal((await call("grid_scan", { keywords: ["window tint"] })).gaveUp, undefined);
  log("  ok: set_grid_schedule and grid_scan say which keywords gave up");

  // 8: a whole-client read is not cut at the store's default of 60 scans
  const all = (await srv.app("GET", `/api/market/grid/scans?client=${P.id}`)).body.scans;
  assert.ok(all.length > 70, `a client-wide read keeps the older scans (got ${all.length}: the store's default of 60 cut a report's older months)`);
  assert.equal((await srv.app("GET", `/api/market/grid/scans?client=${P.id}&limit=1000`)).body.scans.length, 70 + 9, "limit= reads what a report needs");
  assert.equal((await srv.app("GET", `/api/market/grid/scans?client=${P.id}&limit=5`)).body.scans.length, 5);
  assert.equal((await srv.app("GET", `/api/market/grid/scans?client=${P.id}&keyword=bulk%20keyword`)).body.scans.length, 60, "one keyword keeps its 60");
  log("  ok: /grid/scans: a client-wide read is not cut at 60 scans; limit= is honoured");

  // 16: "the scan before" by the app's rule: a pin that moved 5 metres is still the same grid
  const ad = (await srv.app("GET", `/api/market/grid/scans?client=${P.id}&keyword=auto%20detailing`)).body.scans;
  assert.equal(ad[0].id, "a2");
  assert.equal(ad[0].previousId, "a1", "the same grid by the app's rule (1e-4 of a degree): compared with the scan before");
  log("  ok: the server's scan-before rule matches the app's");
}
main()
  .then(async () => {
    log("\nbughunt grid status: passed");
    await srv.stop();
    setTimeout(() => process.exit(0), 200).unref();
  })
  .catch(async (e) => {
    console.error(e);
    console.error("--- server log ---\n" + srv.log().slice(-3000));
    await srv.stop();
    process.exitCode = 1;
    setTimeout(() => process.exit(1), 200).unref();
  });
