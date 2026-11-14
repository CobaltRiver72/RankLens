// FIX 16 through a REAL MCP server on a throwaway state directory: move a planned link to another month (dry run, read back, both months' budgets),
// Points to on create / update / link_plan / placement_report / placement_recheck, the Google listing target, and the new work kind.
// Nothing touches a real vault or spends anything. Run: node test/linkplan_fix16_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { UNLOCKED } from "./lib/unlocked.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const PW = "fix16 check";
const srv = await startThrowawayServer({ password: PW });

const CID = "12345678901234567890";
const P1 = { id: "p-f16-1", name: "Precision Test Styling", client: null, domain: "precision-test.invalid", business: { hasMap: `https://www.google.com/maps?cid=${CID}` }, createdAt: 1, updatedAt: 1, ...UNLOCKED };
const P2 = { id: "p-f16-2", name: "No Listing Shop", client: null, domain: "nolisting-test.invalid", createdAt: 1, updatedAt: 1, ...UNLOCKED };
const SITE = "https://precision-test.invalid/ceramic-coating/";
const WI = (id, projectId) => ({ id, projectId, area: "offpage", kind: "link-purchase", title: `Order ${id}`, subjectKind: "site", status: "planned", priority: "medium", plannedFor: "2026-11", createdBy: "claude", updatedBy: "claude", createdAt: 1, updatedAt: 1 });
const seed = {
  project: [P1, P2],
  workItem: [WI("precision-2026-11-legiit-579-670-delivered", P1.id), WI("other-client-wi", P2.id)],
  playbook: [], annotation: [], gamePlanItem: [], trackedKeyword: [], issue: [], linkPlanItem: [], linkBudget: [], serpCheck: [], domainFlag: [], linkVerdict: [], linkVendor: [],
  authorProfile: [], placementKit: [], placementVersion: [], prRelease: [], syndication: [], "~tombstones": [],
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
  client = new Client({ name: "fix16-check", version: "1" });
  await client.connect(b);
}
async function call(name, args = {}, { expectError = false } = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "";
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (process.env.VERBOSE) log(`\n→ ${name} ${JSON.stringify(args)}\n${text.slice(0, 2500)}`);
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 400)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return expectError ? text : body;
}
async function table(name) {
  const r = await fetch(`${srv.base}/__vault/tables?names=${name}`, { headers: { cookie: srv.cookie } });
  return (await r.json()).tables[name] ?? [];
}

try {
  assert.equal((await srv.putVault(seed)).status, 200);
  await connectMcp();

  // 0. The kind.
  log("\n0. work kind");
  const kinds = JSON.stringify(await call("list_work_kinds", {}));
  assert.ok(kinds.includes("gbp-links") && kinds.includes("Google listing links"), "list_work_kinds has gbp-links, 'Google listing links'");
  assert.ok(kinds.includes("link-purchase") && kinds.includes("cloud-links"));
  log("  ok: gbp-links (Google listing links) beside link-purchase and cloud-links");

  // 1. Create: pointsTo is required; the listing target is the client's own saved listing.
  log("\n1. create with pointsTo");
  const base = { project: P1.id, month: "2026-10", anchorType: "branded", price: 40, status: "ordered" };
  await call("create_link_plan_item", { ...base, targetPage: SITE, dedupeKey: "no-points-to" }, { expectError: true });
  const web = await call("create_link_plan_item", { ...base, pointsTo: "website", targetPage: SITE, dedupeKey: "web1" });
  assert.equal(web.item.pointsTo, "website");
  await call("create_link_plan_item", { ...base, pointsTo: "website", dedupeKey: "web-no-page" }, { expectError: true });
  const lst = await call("create_link_plan_item", { ...base, pointsTo: "listing", dedupeKey: "lst1", createWorkItem: true });
  assert.equal(lst.item.pointsTo, "listing");
  assert.equal(lst.item.targetPage, `https://www.google.com/maps?cid=${CID}`, "the target is the client's own saved listing; no page was given");
  const both = await call("create_link_plan_item", { ...base, pointsTo: "both", targetPage: SITE, dedupeKey: "both1" });
  assert.equal(both.item.pointsTo, "both");
  assert.equal(both.item.targetPage, SITE);
  const wis = await table("workItem");
  const lwi = wis.find((w) => w.id === lst.item.workItemId);
  assert.equal(lwi.kind, "gbp-links", "a listing link's own work item is a Google listing links item");
  // Another business's listing as the target, a non-listing address, and a client with no listing saved are all refused.
  const refuse1 = await call("create_link_plan_item", { ...base, pointsTo: "listing", targetPage: "https://www.google.com/maps?cid=999999999999", dedupeKey: "x1" }, { expectError: true });
  assert.match(refuse1, /not .*own saved listing/);
  await call("create_link_plan_item", { ...base, pointsTo: "listing", targetPage: "https://example.org/", dedupeKey: "x2" }, { expectError: true });
  const refuse3 = await call("create_link_plan_item", { ...base, project: P2.id, pointsTo: "listing", dedupeKey: "x3" }, { expectError: true });
  assert.match(refuse3, /no Google listing saved/);
  // The client's own listing as the ftid form is accepted (same listing).
  const ftid = `0x80c2c6b4d1f9a1e5:0x${BigInt(CID).toString(16)}`;
  const viaFtid = await call("create_link_plan_item", { ...base, pointsTo: "listing", targetPage: `https://www.google.com/maps?ftid=${ftid}`, dedupeKey: "lst-ftid" });
  assert.equal(viaFtid.item.pointsTo, "listing");
  log("  ok: pointsTo required; listing needs no page (fills the saved listing, makes a gbp-links work item); another business's listing and a client with no listing are refused");

  // 2. Budgets, then MOVE a link to another month: dry run, read back, both months re-checked.
  log("\n2. move a link to another month");
  await call("set_link_budget", { project: P1.id, month: "2026-10", amount: 500 });
  await call("set_link_budget", { project: P1.id, month: "2026-11", amount: 100 });
  const before = await call("link_plan", { project: P1.id });
  const oct = before.months.find((m) => m.month === "2026-10");
  assert.equal(oct.items.length, 4);
  assert.equal(oct.committed, 160, "4 ordered links at 40");
  assert.deepEqual(oct.byPointsTo, { listing: 2, website: 1, both: 1 });
  const dry = await call("update_link_plan_item", { id: web.item.id, month: "2026-11", workItemId: "precision-2026-11-legiit-579-670-delivered", dryRun: true });
  assert.equal(dry.wrote, false);
  assert.equal(dry.item.month, "2026-11", "the dry run shows the item as it would be");
  assert.equal(dry.item.workItemId, "precision-2026-11-legiit-579-670-delivered");
  assert.equal(dry.movedFrom, "2026-10");
  assert.equal(dry.monthBudgets.from.month, "2026-10");
  assert.equal(dry.monthBudgets.to.month, "2026-11");
  assert.equal(dry.monthBudgets.from.committed, 120, "October gets the 40 back");
  assert.equal(dry.monthBudgets.from.remaining, 380);
  assert.equal(dry.monthBudgets.to.committed, 40, "November takes it");
  assert.equal(dry.monthBudgets.to.remaining, 60);
  assert.ok(dry.packageBudget && dry.packageBudgetFrom, "the package budget is checked for the new month and the month it leaves");
  assert.equal(dry.packageBudget.total, 40);
  assert.equal(dry.packageBudgetFrom.total, 120, "the month it leaves, without this link");
  assert.match(dry.summary, /Would move the planned link from 2026-10 to 2026-11/);
  const stillOct = (await table("linkPlanItem")).find((i) => i.id === web.item.id);
  assert.equal(stillOct.month, "2026-10", "a dry run writes nothing");
  assert.equal(stillOct.workItemId, undefined);
  const real = await call("update_link_plan_item", { id: web.item.id, month: "2026-11", workItemId: "precision-2026-11-legiit-579-670-delivered" });
  assert.equal(real.wrote, true);
  const moved = (await table("linkPlanItem")).find((i) => i.id === web.item.id);
  assert.deepEqual([moved.month, moved.workItemId, moved.id], ["2026-11", "precision-2026-11-legiit-579-670-delivered", web.item.id], "same item, same id: not cancelled and re-created");
  assert.equal(moved.status, "ordered", "its status is untouched");
  assert.equal((await table("linkPlanItem")).length, 4, "nothing was added or cancelled");
  assert.ok((await table("linkPlanItem")).every((i) => i.status === "ordered"), "nothing was cancelled");
  const after = await call("link_plan", { project: P1.id });
  assert.equal(after.months.find((m) => m.month === "2026-10").committed, 120);
  assert.equal(after.months.find((m) => m.month === "2026-11").committed, 40);
  assert.equal(after.months.find((m) => m.month === "2026-11").items[0].workItemId, "precision-2026-11-legiit-579-670-delivered");
  // Bad moves and bad work items.
  await call("update_link_plan_item", { id: web.item.id, month: "November" }, { expectError: true });
  const wrongWi = await call("update_link_plan_item", { id: web.item.id, workItemId: "other-client-wi" }, { expectError: true });
  assert.match(wrongWi, /No work item/);
  await call("update_link_plan_item", { id: web.item.id, workItemId: "no-such" }, { expectError: true });
  const unlink = await call("update_link_plan_item", { id: web.item.id, workItemId: null });
  assert.equal(unlink.item.workItemId, null);
  // Over budget moves are shown (the answer says November is left with less than nothing), and a plain update has no move block.
  const plain = await call("update_link_plan_item", { id: web.item.id, notes: "just a note" });
  assert.equal(plain.movedFrom, undefined);
  assert.equal(plain.monthBudgets, undefined);
  log("  ok: month and workItemId change through update_link_plan_item; dry run first, read back, both months' budgets; same id, nothing cancelled; bad month / other client's work item refused; null unlinks");

  // 3. Points to on update.
  log("\n3. change what a link points to");
  const toBoth = await call("update_link_plan_item", { id: lst.item.id, pointsTo: "both", targetPage: SITE });
  assert.deepEqual([toBoth.item.pointsTo, toBoth.item.targetPage], ["both", SITE]);
  const needPage = await call("update_link_plan_item", { id: both.item.id, pointsTo: "listing" });
  assert.equal(needPage.item.pointsTo, "listing");
  assert.equal(needPage.item.targetPage, `https://www.google.com/maps?cid=${CID}`, "a link moved to the listing takes the client's saved listing as its target");
  const backToSite = await call("update_link_plan_item", { id: both.item.id, pointsTo: "website" }, { expectError: true });
  assert.match(backToSite, /give the website page/);
  const ok2 = await call("update_link_plan_item", { id: both.item.id, pointsTo: "website", targetPage: SITE });
  assert.deepEqual([ok2.item.pointsTo, ok2.item.targetPage], ["website", SITE]);
  const noListingClient = await call("create_link_plan_item", { ...base, project: P2.id, pointsTo: "website", targetPage: "https://nolisting-test.invalid/", dedupeKey: "p2web" });
  await call("update_link_plan_item", { id: noListingClient.item.id, pointsTo: "listing" }, { expectError: true });
  log("  ok: pointsTo changes; listing fills the saved listing; leaving the listing needs a page; no listing saved is refused");

  // 4. link_plan filter and counts, placement_report, placement_recheck.
  log("\n4. filter and split counts");
  const lp = await call("link_plan", { project: P1.id, month: "2026-10" });
  const m = lp.months[0];
  assert.deepEqual(m.byPointsTo, { listing: 1, website: 1, both: 1 }, "counted by what each link points to now");
  const onlyListing = await call("link_plan", { project: P1.id, month: "2026-10", pointsTo: "listing" });
  assert.deepEqual(onlyListing.months[0].items.map((i) => i.pointsTo), ["listing"]);
  assert.equal(onlyListing.months[0].shown, 1);
  assert.equal(onlyListing.months[0].committed, m.committed, "the filter changes the rows, never the month's budget numbers");
  assert.ok(onlyListing.months[0].items.every((i) => "pointsTo" in i));
  const rep = await call("placement_report", { project: P1.id, results: false });
  assert.ok(rep.spend.byPointsTo.listing && rep.spend.byPointsTo.website && rep.spend.byPointsTo.both, "placement_report splits Google listing / Website / Both");
  assert.equal(rep.spend.byPointsTo.listing.label, "Google listing");
  assert.equal(rep.spend.byPointsTo.listing.links + rep.spend.byPointsTo.website.links + rep.spend.byPointsTo.both.links, rep.spend.links, "the three parts add up to the whole, no link twice");
  const re = await call("placement_recheck", { project: P1.id, dryRun: true });
  assert.ok(re.byPointsTo && "listing" in re.byPointsTo, "placement_recheck counts by what the links point to");
  log("  ok: link_plan filters by pointsTo and splits counts; placement_report and placement_recheck split counts");

  // 5. Existing items without the field are website links.
  log("\n5. old items");
  const rows = await table("linkPlanItem");
  const legacy = { ...rows.find((r) => r.projectId === P1.id), id: "lp|legacy", month: "2026-10", dedupeKey: undefined, status: "planned" };
  delete legacy.pointsTo;
  await srv.putVault({ ...seed, project: [P1, P2], linkPlanItem: [...rows, legacy], workItem: wis, linkBudget: await table("linkBudget") });
  const lp2 = await call("link_plan", { project: P1.id, month: "2026-10", pointsTo: "website" });
  assert.ok(lp2.months[0].items.some((i) => i.id === "lp|legacy" && i.pointsTo === "website"), "an item with no pointsTo reads as Website page, and is found by the website filter");
  log("  ok: an item with no pointsTo is a website link");

  log("\nFIX 16 MCP checks passed.");
} finally {
  await srv.stop();
}
process.exit(0);
