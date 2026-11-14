// create_link_plan_item with a Link Marketplace vendor: the vendor's price is filled in when none is given, in the vendor's currency, and
// the answer says where the price came from (priceFrom, notes). A REAL server on a throwaway state directory, a made-up client, a real MCP
// client. Nothing touches a real vault or spends anything.
// Run: node test/mcp_plan_from_vendor_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { UNLOCKED } from "./lib/unlocked.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const PW = "plan from vendor check";
const srv = await startThrowawayServer({ password: PW });
const P1 = { id: "p-pfv-1", name: "Plan From Vendor Shop", client: null, domain: "pfv-test.invalid", createdAt: 1, updatedAt: 1, ...UNLOCKED };
const month = new Date().toISOString().slice(0, 7);
const vendor = (id, domain, extra = {}) => ({ id, domain, status: "available", contacts: [], source: "manual", createdAt: 1, updatedAt: 1, ...extra });
const seed = {
  project: [P1],
  workItem: [], playbook: [], annotation: [], gamePlanItem: [], trackedKeyword: [], issue: [], linkPlanItem: [], linkBudget: [], serpCheck: [], domainFlag: [], linkVerdict: [],
  linkVendor: [
    vendor("v-min", "min-blog.example", { minPrice: 120, avgPrice: 150 }),
    vendor("v-avg", "avg-blog.example", { avgPrice: 90 }),
    vendor("v-eur", "eur-blog.example", { minPrice: 80, priceCurrency: "EUR" }),
    vendor("v-bare", "bare-blog.example"),
    vendor("v-rej", "rejected-blog.example", { minPrice: 40, status: "rejected" }),
  ],
  authorProfile: [], placementKit: [], placementVersion: [], prRelease: [], "~tombstones": [],
};

let client;
async function connectMcp() {
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PW;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "plan-from-vendor-check", version: "1" });
  await client.connect(b);
}
async function plan(vendorArg, extra = {}) {
  const res = await client.callTool({ name: "create_link_plan_item", arguments: { pointsTo: "website", project: P1.id, month, targetPage: "https://pfv-test.invalid/service/", anchorType: "partial", vendor: vendorArg, ...extra } });
  const text = res.content?.[0]?.text ?? "";
  assert.ok(!res.isError, `create_link_plan_item failed: ${text.slice(0, 600)}`);
  return JSON.parse(text);
}
async function table(name) {
  const r = await fetch(`${srv.base}/__vault/tables?names=${name}`, { headers: { cookie: srv.cookie } });
  return (await r.json()).tables[name] ?? [];
}

try {
  const put = await srv.putVault(seed);
  assert.equal(put.status, 200, JSON.stringify(put.body));
  await connectMcp();

  log("\n1. The vendor's price is filled in when none is given, and the answer says so");
  const a = await plan("min-blog.example", { dedupeKey: "a" });
  assert.equal(a.item.price, 120, "the lowest price");
  assert.equal(a.item.currency, "USD");
  assert.equal(a.priceFrom, "marketplace");
  assert.ok(a.notes.some((n) => /filled in from the Link Marketplace/.test(n) && /lowest price/.test(n) && /USD 120/.test(n)), JSON.stringify(a.notes));
  const row = (await table("linkPlanItem")).find((i) => i.id === a.item.id);
  assert.equal(row.vendorId, "v-min", "linked to the Marketplace vendor");
  assert.equal(row.price, 120);

  const b = await plan("avg-blog.example", { dedupeKey: "b" });
  assert.equal(b.item.price, 90, "the average when there is no lowest");

  log("2. In the vendor's own currency");
  const c = await plan("eur-blog.example", { dedupeKey: "c" });
  assert.deepEqual([c.item.price, c.item.currency], [80, "EUR"], "a EUR price is not filed as dollars");
  const c2 = await plan("eur-blog.example", { dedupeKey: "c2", currency: "USD" });
  assert.equal(c2.item.currency, "EUR", "the currency typed beside no price does not relabel the vendor's price");

  log("3. A price that was given is kept, with its own currency, and nothing is said about a fill");
  const d = await plan("min-blog.example", { dedupeKey: "d", price: 75, currency: "GBP" });
  assert.deepEqual([d.item.price, d.item.currency, d.priceFrom], [75, "GBP", "given"]);
  assert.ok(!(d.notes ?? []).some((n) => /filled in/.test(n)));

  log("4. No price on file, a rejected vendor, a site that is not a vendor");
  const e = await plan("bare-blog.example", { dedupeKey: "e" });
  assert.equal(e.item.price, null);
  assert.equal(e.priceFrom, "none");
  assert.ok(e.notes.some((n) => /no price in the Link Marketplace/.test(n)), JSON.stringify(e.notes));
  const f = await plan("rejected-blog.example", { dedupeKey: "f" });
  assert.equal(f.item.price, 40);
  assert.ok(f.notes.some((n) => /Rejected in the Link Marketplace/.test(n)), JSON.stringify(f.notes));
  const g = await plan("not-a-vendor.example", { dedupeKey: "g" });
  assert.equal(g.item.price, null);
  assert.equal(g.priceFrom, "none");
  assert.ok(g.notes.some((n) => /is not in the Link Marketplace/.test(n)));

  log("5. Planning the same dedupeKey again adds nothing and says nothing new about the price");
  const again = await plan("min-blog.example", { dedupeKey: "a" });
  assert.equal(again.item.id, a.item.id);
  assert.equal(again.priceFrom, undefined);
  assert.equal((await table("linkPlanItem")).filter((i) => i.dedupeKey === "a").length, 1);

  log("6. A dry run says the same and writes nothing");
  const before = (await table("linkPlanItem")).length;
  const dry = await plan("min-blog.example", { dedupeKey: "dry", dryRun: true });
  assert.equal(dry.item.price, 120);
  assert.equal(dry.priceFrom, "marketplace");
  assert.equal((await table("linkPlanItem")).length, before);
  log("\nMCP plan-from-vendor checks passed.");
} finally {
  await srv.stop();
}
process.exit(0);
