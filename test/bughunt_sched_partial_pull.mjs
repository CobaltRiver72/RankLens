// A competitor pull kept apart as partial (smaller than the import already current: stored UNcommitted by server/backlinkPull.mjs) was paid for, but
// store.lastImportAt reads committed imports only, so the monthly scheduler found the competitor due again on EVERY pass and bought it every 15 minutes.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_sched_partial_pull.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { createRankScheduler } from "../server/rankScheduler.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-partialpull-"));
const opened = await openMarketStore(path.join(dir, "market.sqlite"));
assert.ok(opened.ok, opened.reason);
const store = opened.store;
let clock = Date.parse("2026-11-02T06:00:00Z");
const tables = {
  project: [{ id: "c1", name: "C One", client: "https://c1.example/", competitorPulls: { cadence: "monthly", source: "dataforseo", limit: 1000, perDomain: false } }],
  trackedKeyword: [{ id: "c1|a", projectId: "c1", query: "a", status: "active", competitors: [{ domain: "rival.example", chosenBy: "user", since: 1 }] }],
  serpCheck: [],
};
const vault = { async read(names) { return { mtimeMs: 1, tables: Object.fromEntries(names.map((n) => [n, JSON.parse(JSON.stringify(tables[n] || []))])) }; }, async patch() { return { ok: true, status: 200, body: { mtimeMs: 2 } }; } };
const calls = [];
// Like pullCompetitorBacklinks keeping a smaller pull apart: the import is begun and its rows stored, never committed.
const pullCompetitor = async (o) => {
  calls.push(o.competitor);
  store.beginImport({ id: `imp-${calls.length}`, project: o.project, competitor: o.competitor, tool: o.source, report: "backlinks", source: "api", now: clock });
  return { ok: true, rows: 1000, keptAsPartial: true };
};
const sched = createRankScheduler({ vault, store, spend: { async reserve() { return { ok: true }; } }, serp: null, pullCompetitor, stateFile: path.join(dir, "s.json"), now: () => clock });
await sched.run();
assert.equal(calls.length, 1);
for (let i = 0; i < 4; i++) {
  clock += 15 * 60_000;
  await sched.run();
}
assert.equal(calls.length, 1, `bought again on a later pass: ${calls.length} pulls`);
console.log("  ✓ a pull kept apart as partial counts as pulled: not bought again every pass");
