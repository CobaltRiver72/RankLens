// FIX 21 integration: the report build reads the REAL store (a fixture SQLite file) with the set-aside checks INCLUDED, so a search broken on every device reads "No clean reading" and a phone
// check set aside hands its day to the computer check. The store hides set-aside checks from every read by default; reportData asks for them (includeSetAside) and the report logic never
// counts one as a rank. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_fix21_store_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { reportData } from "../server/reportData.mjs";
import { positionText } from "../src/lib/report/numericResults.ts";
import { mapReadRows } from "../src/lib/report/mapDefinition.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const NAPLES = "Naples,Florida,United States";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fix21-report-"));
const store = (await openMarketStore(path.join(dir, "market.sqlite"))).store;
const org = (rank) => (rank == null ? [{ type: "organic", rankGroup: 1, domain: "rival.example", title: "Rival", url: "https://rival.example/" }] : [{ type: "organic", rankGroup: rank, domain: "client.example", title: "Client", url: "https://client.example/" }]);
let n = 0;
const T = (day, h = 16) => Date.parse(`${day}T${String(h).padStart(2, "0")}:00:00Z`);
const check = (keyword, device, at, rank) => { const id = `c${++n}`; assert.ok(store.addCheck({ id, projectId: "p1", keyword, locationName: NAPLES, device, depth: 20, checkedAt: at, items: org(rank), itemTypes: ["organic"] }, "schedule")); return id; };
const project = { id: "p1", name: "Client", domain: "client.example", cities: ["Naples, Florida"], reportSettings: {} };
const tracked = ["ppf near me", "tint naples", "wrap naples", "coating naples"].map((query) => ({ projectId: "p1", query, status: "active", track: true, location: NAPLES }));

// 1. a search whose checks are set aside on BOTH devices
const a1 = check("ppf near me", "mobile", T("2026-10-29"), null), a2 = check("ppf near me", "desktop", T("2026-10-29", 17), null);
// 2. phone set aside, computer clean the same day (the shop is #1 there)
const b1 = check("tint naples", "mobile", T("2026-10-29"), null), b2 = check("tint naples", "desktop", T("2026-10-29", 17), 1);
// 3. two ordinary searches
check("wrap naples", "mobile", T("2026-10-29"), 4);
check("coating naples", "mobile", T("2026-10-29"), 30);
for (const id of [a1, a2, b1]) assert.equal(store.setCheckAside(id, true, { reason: "test: broken", by: "claude" }).changed, true);

// the store really hides them by default: this is why the report build must ask for them
assert.equal(store.checksBetween("p1", { from: 0, to: T("2026-11-05"), items: 100 }).some((c) => [a1, a2, b1].includes(c.id)), false, "hidden by default");
assert.equal(store.checksBetween("p1", { from: 0, to: T("2026-11-05"), items: 100, includeSetAside: true }).filter((c) => c.asideAt != null).length, 3, "includeSetAside shows them, with asideAt");

const { rankings } = reportData(store, project, "2026-10", { devices: ["mobile"] }, tracked, []);
assert.ok(rankings, "a build with rankings");
const row = (kw) => rankings.keywords.find((k) => k.keyword === kw);
const text = (k) => positionText(k.google.end, k.measurements?.google, k.computerRead !== false);

assert.equal(text(row("ppf near me")), "No clean reading", "set aside on both devices: no clean reading, never 'Not in top 20'");
assert.equal(row("ppf near me").google.end, null);
ok("a check set aside on both devices gives 'No clean reading'");

assert.equal(row("tint naples").google.end, 1, "phone set aside, computer clean the same day: the computer check is the reading");
assert.equal(text(row("tint naples")), "#1");
ok("phone aside with the computer clean the same day uses the computer check");

// the rest still drop them: rows are only the searches with a reading or the clean-reading row; the percentages count only read searches
assert.equal(rankings.summary.tracked, 4);
assert.equal(rankings.summary.googleChecked, 3, "the broken search is out of the denominator");
assert.equal(rankings.summary.googleMissing, 1);
assert.equal(rankings.summary.googlePage1Now, 2, "page 1: the computer #1 and the phone #4; the broken search and the #30 are not");
assert.equal(mapReadRows(rankings).some((k) => k.keyword === "ppf near me"), false, "out of the map top-3 denominator");
assert.ok(rankings.keywords.every((k) => k.measurements?.google.state !== "measured" || k.google.end != null));
ok("the broken search counts in no page-1 % or map top-3 %; a set-aside check is never read as a rank");

// nothing set aside is stored as deleted
assert.equal(store.checksBetween("p1", { from: 0, to: T("2026-11-05"), items: 100, includeSetAside: true }).length, 6);
console.log("report_fix21_store_check: all passed");
