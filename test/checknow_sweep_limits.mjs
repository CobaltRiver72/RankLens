// Sweep 2026-11-03: `history` and `checksBetween` took the OLDEST rows when their cap bit (ORDER BY checked_at LIMIT n), so a report month, the Change Log,
// LinkMap's /serp read and competitor_timeline lost the newest days of a busy client without a word. They now keep the newest n, oldest first.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/checknow_sweep_limits.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-sweep-limits-"));
const { store } = await openMarketStore(path.join(dir, "m.sqlite"));
const DAY = 86_400_000;
const t0 = Date.UTC(2026, 9, 1);
for (let d = 0; d < 6; d++) store.addCheck({ id: `c${d}`, projectId: "p1", keyword: "tint canton", locationName: "Canton,Georgia,United States", locationScope: "local", device: "desktop", depth: 20, checkedAt: t0 + d * DAY, items: [{ type: "organic", rankGroup: 2, domain: "a.example", url: "https://a.example/" }], itemTypes: ["organic"] }, "schedule");

const h = store.history("p1", "tint canton", { from: t0, to: t0 + 10 * DAY, limit: 3, items: 5 });
assert.deepEqual(h.map((c) => c.id), ["c3", "c4", "c5"], "the newest three, oldest first");
const b = store.checksBetween("p1", { from: t0, to: t0 + 10 * DAY, limit: 2, items: 5 });
assert.deepEqual(b.map((c) => c.id), ["c4", "c5"], "the newest two, oldest first");
assert.deepEqual(store.history("p1", "tint canton", { from: t0, to: t0 + 10 * DAY }).map((c) => c.id), ["c0", "c1", "c2", "c3", "c4", "c5"], "uncapped is unchanged");
console.log("  ✓ a capped history keeps the newest checks, oldest first");
console.log("checknow sweep limits passed");
