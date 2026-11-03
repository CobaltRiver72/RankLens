// Sweep 2026-11-03: the vault's "latest scheduled check" row is written once after a pass. When that write failed (the vault down, a restart mid-pass) the
// store was newer than the vault and nothing wrote it again until the keyword's next due date, so SERP Explorer showed an older check than positions_table.
// The hourly mirror now puts a vault row right when the store holds a newer good check.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/checknow_sweep_vault_latest.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { createRankScheduler, scheduledRowId } from "../server/rankScheduler.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-sweep-latest-"));
const { store } = await openMarketStore(path.join(dir, "m.sqlite"));
const LOC = "Naples,Florida,United States";
const id = scheduledRowId("c1", "ppf naples", LOC, "desktop");
const T_OLD = Date.parse("2026-10-20T06:00:00Z");
const T_NEW = Date.parse("2026-11-02T06:00:00Z");
const items = (d) => [{ type: "organic", rankGroup: 1, domain: d, url: `https://${d}/p/` }];
const tables = {
  project: [{ id: "c1", name: "C One", client: "https://client.example/", rankSchedule: { cadence: "monthly", depth: 20 } }],
  trackedKeyword: [{ id: "c1|ppf naples", projectId: "c1", query: "ppf naples", status: "active", location: "Naples, FL" }],
  serpCheck: [{ id, projectId: "c1", keyword: "ppf naples", locationScope: "local", locationName: LOC, device: "desktop", checkedAt: T_OLD, items: items("old-leader.example"), itemTypes: ["organic"], depth: 20, createdBy: "schedule" }],
};
let mtimeMs = 1;
const vault = {
  async read(names) { return { mtimeMs, tables: Object.fromEntries(names.map((n) => [n, JSON.parse(JSON.stringify(tables[n] || []))])) }; },
  async patch(ops, base) {
    if (base !== mtimeMs) return { ok: false, status: 412, body: {} };
    for (const o of ops) { const rows = tables[o.table]; const at = rows.findIndex((r) => r.id === o.row.id); if (at >= 0) rows[at] = o.row; else rows.push(o.row); }
    mtimeMs++;
    return { ok: true, status: 200, body: { ok: true, mtimeMs } };
  },
};
store.addCheck({ id: "s-old", projectId: "c1", keyword: "ppf naples", locationName: LOC, locationScope: "local", device: "desktop", depth: 20, checkedAt: T_OLD, items: items("old-leader.example"), itemTypes: ["organic"] }, "schedule");
store.addCheck({ id: "s-new", projectId: "c1", keyword: "ppf naples", locationName: LOC, locationScope: "local", device: "desktop", depth: 20, checkedAt: T_NEW, items: items("new-leader.example"), itemTypes: ["organic"] }, "schedule"); // stored; the vault write failed
const sched = createRankScheduler({ vault, store, spend: { async reserve() { return { ok: true }; } }, serp: Object.assign(async () => [], { available: () => true, poll: async () => {} }), stateFile: path.join(dir, "s.json"), now: () => T_NEW + 3_600_000, log: { warn() {}, log() {} } });
await sched.mirrorNow();
const row = tables.serpCheck.find((r) => r.id === id);
assert.equal(row.checkedAt, T_NEW, "the vault row is the newest good check again");
assert.equal(row.items[0].domain, "new-leader.example");
assert.equal(tables.serpCheck.filter((r) => String(r.id).startsWith("sched|")).length, 1, "still one row per keyword");
const v = mtimeMs;
await sched.mirrorNow();
assert.equal(mtimeMs, v, "and nothing is written again when they agree");
console.log("  ✓ a vault row older than the store's newest good check is put right by the mirror, once");
console.log("checknow sweep vault latest passed");
