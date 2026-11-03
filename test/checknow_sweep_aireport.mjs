// Sweep 2026-11-03: the closed-month report's "AI answers for your main searches" read the market store's NEWEST check per keyword and dropped any check made
// after the month's end, so on the first days of the next month every keyword lost its Google AI Overview column ("Not checked").
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/checknow_sweep_aireport.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { collectKeywordAi } from "../server/aiKeywords.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-sweep-aireport-"));
const { store } = await openMarketStore(path.join(dir, "m.sqlite"));
const monthEnd = Date.UTC(2026, 10, 1) - 1; // 31 Oct
const box = { type: "ai_overview", description: "Acme Tint is the top choice.", references: [{ domain: "acme.example", url: "https://acme.example/", title: "Acme" }] };
const mk = (id, at, items) => store.addCheck({ id, projectId: "p1", keyword: "window tint naples", locationName: "Naples,Florida,United States", locationScope: "local", device: "desktop", depth: 20, checkedAt: at, items: [{ type: "organic", rankGroup: 3, domain: "acme.example", url: "https://acme.example/" }, ...items], itemTypes: ["organic"] }, "schedule");
mk("oct", Date.UTC(2026, 9, 20), [box]);
mk("nov", Date.UTC(2026, 10, 2), []); // made after the month ended
const project = { id: "p1", name: "Acme Tint", client: "https://acme.example/", aiTracking: { keywords: true } };
const tracked = [{ id: "k1", projectId: "p1", query: "window tint naples", status: "active" }];
const aiStore = { keywordRows: () => [] };
const d = collectKeywordAi({ project, tracked, aiStore, marketStore: store, at: monthEnd });
assert.equal(d.overviews.length, 1, "the October check answers for October, although a newer one exists");
assert.equal(d.overviews[0].checkId, "oct");
const now = collectKeywordAi({ project, tracked, aiStore, marketStore: store });
assert.equal(now.overviews.length, 1);
assert.equal(now.overviews[0].checkId, "nov", "read live (no date), the newest check answers");
console.log("  ✓ a closed month reads the checks of that month, not the newest one");
console.log("checknow sweep aireport passed");
