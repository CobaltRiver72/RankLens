// Bug hunt, who "you" are in a report (server/reportData.mjs, server/snapshotData.mjs, src/lib/report/rankings.ts): a client with two Google listings on one
// website (Eclipse: Sturgis and Elkhart, 2026-11-02) is the one whose listing id the confirmed pin or the saved listing link carries; the other
// branch is never "you", and the report no longer shows the better of the two.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_grid_report_identity.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { reportData, reportOptions } from "../server/reportData.mjs";
import { marketSnapshot } from "../server/snapshotData.mjs";
import { mapPosition } from "../src/lib/report/rankings.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-bh-report-"));
const { store } = await openMarketStore(path.join(dir, "m.sqlite"));
const at = (d) => Date.parse(`${d}T10:00:00Z`);
// Elkhart (cid 222) ranks 1, Sturgis (cid 111, the client's own shop) ranks 5: two listings, one website.
const items = Array.from({ length: 6 }, (_, i) => {
  const rank = i + 1;
  if (rank === 1) return { type: "maps", rankGroup: 1, title: "Eclipse Auto Pros Elkhart", domain: "eclipse.invalid", cid: "22222" };
  if (rank === 5) return { type: "maps", rankGroup: 5, title: "Eclipse Auto Pros Sturgis", domain: "eclipse.invalid", cid: "11111" };
  return { type: "maps", rankGroup: rank, title: `Rival ${rank}`, cid: `r${rank}` };
});
const org = Array.from({ length: 6 }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: `o${i}.invalid`, url: `https://o${i}.invalid/` }));
const put = (id, kind, day) => store.addCheck({ id, projectId: "e1", keyword: "auto detailing sturgis", kind, locationName: "Sturgis,Michigan,United States", device: "desktop", depth: 20, checkedAt: at(day), items: kind === "maps" ? items : org, itemTypes: [kind] }, "schedule");
put("m1", "maps", "2026-09-02");
put("m2", "maps", "2026-09-28");
put("o1", "organic", "2026-09-02");
put("o2", "organic", "2026-09-28");

const base = { id: "e1", name: "Eclipse Auto Pros", client: "https://eclipse.invalid/", createdAt: 1, updatedAt: 1 };
const withPin = { ...base, homePoint: { lat: 41.8, lng: -85.4, source: "gbp", confirmedAt: 1, cid: "11111" } };
const withLink = { ...base, business: { hasMap: "https://maps.google.com/?cid=11111" } };
const mapEnd = (p) => reportData(store, p, "2026-09").rankings.keywords[0].map.end;

{
  assert.equal(mapEnd(withPin), 5, "the report reads the shop whose listing id the pin carries (Sturgis, #5), not the better of the two branches (#1)");
  assert.equal(mapEnd(withLink), 5, "the saved listing link's id counts when there is no pin");
  assert.equal(mapEnd(base), 1, "with no listing id known, the old rule stands (any listing on the website: the best)");
  ok("report: the client's own listing id picks the branch; another branch on the same website is not 'you'");
}
{
  const opt = (p) => reportOptions(store, p, "2026-09").rankings[0].days.find((d) => d.day === "2026-09-28").map;
  assert.equal(opt(withPin), 5);
  assert.equal(opt(base), 1);
  ok("report options: the map position per day uses the same identity");
}
{
  const snap = (p) => marketSnapshot(store, p, { kind: "month", month: "2026-09" });
  const kw = (s) => s.rankings.keywords[0].map.pos ?? s.rankings.keywords[0].map;
  assert.equal(kw(snap(withPin)), 5, "the baseline / snapshot reads the same branch");
  assert.equal(kw(snap(base)), 1);
  ok("snapshot (baseline): same identity");
}
{
  const id = { domain: "eclipse.invalid", cids: [], cid: "11111", names: ["Eclipse Auto Pros"] };
  assert.equal(mapPosition(items, id), 5);
  assert.equal(mapPosition(items, { ...id, cid: null }), 1);
  assert.equal(mapPosition(items, { ...id, cid: "999" }), null, "a known listing id that is nowhere in the results: not found, never another branch");
  ok("ownMapItem: both ids known and different is another listing");
}
store.close();
console.log("bughunt grid report identity checks passed");
