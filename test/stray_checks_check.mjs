// The one-time removal of five SERP checks saved under the wrong client (src/lib/serp/strayChecks.ts): only those ids, only while
// each is still that client's search for that keyword; everything else stays. There is no route or tool that deletes checks.
// Run: node test/stray_checks_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { STRAY_CHECKS, isStrayCheck } from "../src/lib/serp/strayChecks.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rl-stray-"));
const store = (await openMarketStore(path.join(dir, "m.sqlite"))).store;
const add = (id, projectId, keyword) => store.addCheck({ id, projectId, keyword, locationName: "Wilmington,North Carolina,United States", device: "desktop", depth: 10, checkedAt: 1_790_000_000_000, items: [{ type: "organic", rankGroup: 1, domain: "x.example", url: "https://x.example/" }], itemTypes: ["organic"] });

for (const c of STRAY_CHECKS) add(c.id, c.projectId, c.keyword);
add("keep-1", STRAY_CHECKS[0].projectId, "window tint wilmington nc");
assert.equal(store.removeStrayChecks(), STRAY_CHECKS.length);
for (const c of STRAY_CHECKS) assert.equal(store.has(c.id), false, c.keyword);
assert.equal(store.has("keep-1"), true, "the client's real checks stay");
assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM serp_item WHERE check_id IN (" + STRAY_CHECKS.map(() => "?").join(",") + ")").get(...STRAY_CHECKS.map((c) => c.id)).n, 0);
assert.equal(store.removeStrayChecks(), 0, "a second start-up removes nothing");
ok("each listed check is removed with its results, once; the client's other checks stay");

assert.equal(isStrayCheck({ id: STRAY_CHECKS[0].id, projectId: STRAY_CHECKS[0].projectId, keyword: STRAY_CHECKS[0].keyword }), true);
assert.equal(isStrayCheck({ id: STRAY_CHECKS[0].id, projectId: "someone-else", keyword: STRAY_CHECKS[0].keyword }), false, "same id, another client: kept");
assert.equal(isStrayCheck({ id: "keep-1", projectId: STRAY_CHECKS[0].projectId, keyword: "window tint wilmington nc" }), false);
const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "rl-stray2-"));
const s2 = (await openMarketStore(path.join(dir2, "m.sqlite"))).store;
s2.addCheck({ id: STRAY_CHECKS[1].id, projectId: "other-client", keyword: "something else", locationName: "X", device: "desktop", depth: 10, checkedAt: 1, items: [], itemTypes: [] });
assert.equal(s2.removeStrayChecks(), 0, "a row with that id that is not the stray search is never touched");
ok("only the exact stray searches: the id, the client and the keyword must all match");

const src = ["server/marketApi.mjs", "server/v1Read.mjs", "mcp/server.mjs"].map((f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "")).join("\n");
assert.equal(/removeStrayChecks|checks\/delete/.test(src), false, "no route or tool reaches it");
ok("nothing outside start-up can call it");

store.close(); s2.close();
fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(dir2, { recursive: true, force: true });
console.log("stray checks checks passed");
