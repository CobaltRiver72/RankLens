// Bug hunt 2026-11-02, reads that said less than the app (mcp/tools/rank.mjs, smallGaps.mjs, server/marketStore.mjs). Throwaway data only.
//   10. rank_history / serp_snapshot read the client the way the app does (subdomain; a pack listing by phone or name)
//   11. a deep check read with a limit keeps its LAST organic ranks (the 3 local pack rows no longer use up places); "first" is the first organic result
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_sched_reads.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { positionInSerp, isOwnOrganic, isOwnPack } from "../mcp/tools/rank.mjs";
import { firstResultOf } from "../mcp/tools/smallGaps.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-bughunt-reads-"));

// --- 10. the client is read the way the app reads it ---------------------------------------------------------------------------------
{
  const who = { domain: "client.example", phone: "+1 (404) 555-0100", name: "Client Detailing" };
  const check = {
    items: [
      { type: "local_pack", rankGroup: 1, title: "Rival", domain: "rival.example" },
      { type: "local_pack", rankGroup: 2, title: "Client Detailing" }, // a Business Profile with no website
      { type: "organic", rankGroup: 1, domain: "yelp.com", url: "https://yelp.com/x" },
      { type: "organic", rankGroup: 6, domain: "shop.client.example", url: "https://shop.client.example/ppf/" }, // the client's subdomain
    ],
  };
  const r = positionInSerp(check, who);
  assert.equal(r.position, 6, "a subdomain of the client is the client (exact-host matching read 'not in top 6')");
  assert.equal(r.url, "https://shop.client.example/ppf/");
  assert.equal(r.localPack, 2, "a pack listing with no website matches on the exact Business Profile name");
  assert.equal(positionInSerp({ items: [check.items[2]] }, who).localPack, "no pack shown");
  assert.equal(positionInSerp({ items: [check.items[0], check.items[2]] }, who).localPack, "not in pack");
  assert.equal(positionInSerp({ items: [check.items[2]] }, who).organic, "not in top 1");
  assert.equal(isOwnOrganic(check.items[3], who), true, "serp_snapshot marks the subdomain result as the client");
  assert.equal(isOwnOrganic(check.items[2], who), false);
  assert.equal(isOwnPack(check.items[1], who), true);
  assert.equal(isOwnPack({ type: "local_pack", title: "Other", phone: "(404) 555-0100" }, who), true, "by phone number");
  assert.equal(isOwnPack(check.items[0], who), false);
  ok("rank_history / serp_snapshot: subdomain and pack-by-name/phone are the client, as in the app; a subdomain is not listed as a competitor");
}

// --- 11. the store keeps the last organic ranks ---------------------------------------------------------------------------------------
{
  const opened = await openMarketStore(path.join(dir, "market.sqlite"));
  assert.ok(opened.ok, opened.reason);
  const store = opened.store;
  const items = [
    ...Array.from({ length: 3 }, (_, i) => ({ type: "local_pack", rankGroup: i + 1, title: `Pack ${i + 1}`, domain: `pack${i + 1}.example` })),
    ...Array.from({ length: 100 }, (_, i) => ({ type: "organic", rankGroup: i + 1, domain: `site${i + 1}.example`, url: `https://site${i + 1}.example/` })),
  ];
  assert.equal(store.addCheck({ id: "deep", projectId: "p1", keyword: "ppf naples", locationName: "Naples,Florida,United States", device: "desktop", depth: 100, checkedAt: 1000, items, itemTypes: ["organic", "local_pack"] }, "schedule"), true);
  const all = store.history("p1", "ppf naples", { from: 0, to: 5000, items: 100 })[0].items;
  assert.equal(all.filter((i) => i.type === "organic").length, 100, "a client at #99 or #100 is in the top-100 read");
  assert.ok(all.some((i) => i.type === "organic" && i.rankGroup === 100));
  assert.equal(all.length, 103);
  const thirty = store.latest("p1", { items: 30 })[0].items;
  assert.equal(thirty.filter((i) => i.type === "organic").length, 30, "with items=30 the organic ranks 1-30 are all there (the pack used to take 3 of the 30)");
  assert.equal(Math.max(...thirty.filter((i) => i.type === "organic").map((i) => i.rankGroup)), 30);
  assert.equal(thirty[0].type, "local_pack", "the rows keep their order: by type, then position");
  assert.deepEqual(thirty.filter((i) => i.type === "organic").map((i) => i.rankGroup), Array.from({ length: 30 }, (_, i) => i + 1));
  // "first" in list_serp_checks is the first ORGANIC result, not a pack business.
  assert.equal(firstResultOf({ items: thirty }), "site1.example");
  assert.equal(firstResultOf({ items: [{ type: "maps", title: "Best Shop" }] }), "Best Shop", "a maps check: its first business");
  assert.equal(firstResultOf({ items: [] }), null);
  store.close();
  ok("a deep check read with a limit keeps its last organic ranks, rows keep their order; list_serp_checks 'first' is the first organic result");
}

console.log("bughunt_sched_reads checks passed");
fs.rmSync(dir, { recursive: true, force: true });
