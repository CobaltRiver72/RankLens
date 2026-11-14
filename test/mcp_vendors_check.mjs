// MCP session B, §7: the Marketplace and Link Plan money side, end to end. A REAL server on a throwaway state directory, two made-up
// clients, a real MCP client. Nothing touches a real vault or spends anything.
// Run: node test/mcp_vendors_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { UNLOCKED } from "./lib/unlocked.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const PW = "vendors check";
const srv = await startThrowawayServer({ password: PW });

const P1 = { id: "p-ven-1", name: "Vendor Test Detailer", client: null, domain: "vendor-test.invalid", createdAt: 1, updatedAt: 1, ...UNLOCKED };
const P2 = { id: "p-ven-2", name: "Second Vendor Shop", client: "https://www.second-vendor.invalid/", createdAt: 1, updatedAt: 1, ...UNLOCKED };

const monthOffset = (n) => {
  const d = new Date();
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1));
  return m.toISOString().slice(0, 7);
};
const [M0, M1, M5] = [monthOffset(0), monthOffset(1), monthOffset(5)];

const vendor = (id, domain, extra = {}) => ({ id, domain, status: "available", contacts: [], source: "manual", createdAt: 1, updatedAt: 1, ...extra });
const seed = {
  project: [P1, P2],
  workItem: [], playbook: [], annotation: [], gamePlanItem: [], trackedKeyword: [], issue: [], linkPlanItem: [], linkBudget: [], serpCheck: [], domainFlag: [], linkVerdict: [],
  linkVendor: [
    vendor("v-priced", "priced-blog.example", { minPrice: 120, importDomainRating: 50, tags: ["Ceramic Coating"], contacts: [{ id: "c-old", label: "Old seller", email: "sell@priced-blog.example", badge: "responsive" }] }),
    vendor("v-bare", "bare-blog.example"),
    vendor("v-tagged-unpriced", "tagged-unpriced.example", { tags: ["PPF"] }),
    vendor("v-empty-tags", "empty-tags.example", { tags: ["", "  "], minPrice: 40 }),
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
  client = new Client({ name: "vendors-check", version: "1" });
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
  return body;
}
async function table(name) {
  const r = await fetch(`${srv.base}/__vault/tables?names=${name}`, { headers: { cookie: srv.cookie } });
  return (await r.json()).tables[name] ?? [];
}

try {
  const put = await srv.putVault(seed);
  assert.equal(put.status, 200, JSON.stringify(put.body));
  await connectMcp();
  const names = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["upsert_vendor", "get_placement_kit", "link_spend"]) assert.ok(names.includes(n), `${n} is registered`);

  // 1. list_vendors: needs data and untagged.
  log("\n1. list_vendors filters");
  const doms = (r) => r.rows.map((v) => v.domain).sort();
  assert.deepEqual(doms(await call("list_vendors", { needsData: true })), ["bare-blog.example", "tagged-unpriced.example"]);
  assert.deepEqual(doms(await call("list_vendors", { needsData: false })), ["empty-tags.example", "priced-blog.example"]);
  assert.deepEqual(doms(await call("list_vendors", { untagged: true })), ["bare-blog.example", "empty-tags.example"], "blank tags count as untagged");
  assert.deepEqual(doms(await call("list_vendors", { untagged: true, needsData: true })), ["bare-blog.example"]);
  const pv = (await call("list_vendors", {})).rows.find((v) => v.domain === "priced-blog.example");
  assert.equal(pv.needsData, false);
  assert.equal(pv.untagged, false);
  log("  ok: needsData and untagged, blank tags are untagged");

  // 2. upsert_vendor.
  log("\n2. upsert_vendor");
  const dryNew = await call("upsert_vendor", { vendor: "https://www.New-Vendor.example/contact", minPrice: 75, tags: ["PPF", "ppf", "Tint"], dryRun: true });
  assert.equal(dryNew.wrote, false);
  assert.match(dryNew.summary, /^Would add new-vendor.example/);
  assert.equal((await table("linkVendor")).length, 4, "a dry run adds nothing");
  await call("upsert_vendor", { vendor: "not a domain" }, { expectError: true });
  await call("upsert_vendor", { vendor: "x.example", contacts: [{ label: "a" }], addContacts: [{ label: "b" }] }, { expectError: true });
  await call("upsert_vendor", { vendor: "x.example", minPrice: -5 }, { expectError: true });
  const added = await call("upsert_vendor", { vendor: "https://www.New-Vendor.example/contact", minPrice: 75, sellersCount: 3, tags: ["PPF", "ppf", "Tint"], notes: "found via search", addContacts: [{ label: "Sam", email: "Sam@New-Vendor.example" }], evidence: "their site's advertise page" });
  assert.equal(added.wrote, true);
  assert.match(added.summary, /^Added new-vendor.example to the Marketplace/);
  const nv = (await table("linkVendor")).find((v) => v.domain === "new-vendor.example");
  assert.equal(nv.createdBy, "claude");
  assert.equal(nv.updatedBy, "claude");
  assert.equal(nv.evidence, "their site's advertise page");
  assert.equal(nv.minPrice, 75);
  assert.deepEqual(nv.tags, ["PPF", "Tint"], "tags folded case-insensitively, first spelling kept");
  assert.equal(nv.status, "available");
  assert.equal(nv.source, "manual (claude)");
  assert.equal(nv.contacts.length, 1);
  assert.ok(nv.contacts[0].id, "a new contact gets an id");
  assert.equal(added.needsData, false);
  const same = await call("upsert_vendor", { vendor: "new-vendor.example", minPrice: 75 });
  assert.equal(same.wrote, false);
  assert.match(same.summary, /^Already as asked/);
  assert.equal((await table("linkVendor")).filter((v) => v.domain === "new-vendor.example").length, 1, "same domain, same row");

  // Edit an existing vendor: prices (null clears), tags, contacts keep their other fields, notes replace.
  const edit = await call("upsert_vendor", { vendor: "priced-blog.example", avgPrice: 130, minPrice: null, addTags: ["Tint"], removeTags: ["ceramic coating"], notes: "replaced note", appendNote: "asked for a discount", status: "shortlisted" });
  const pb = (await table("linkVendor")).find((v) => v.id === "v-priced");
  assert.equal(pb.minPrice, undefined, "null clears a price");
  assert.equal(pb.avgPrice, 130);
  assert.deepEqual(pb.tags, ["Tint"]);
  assert.match(pb.notes, /^replaced note\n\d{4}-\d{2}-\d{2} \(Claude\): asked for a discount$/);
  assert.equal(pb.status, "shortlisted");
  assert.equal(pb.importDomainRating, 50, "paid metrics untouched");
  assert.deepEqual(edit.changed.map((c) => c.field).sort(), ["avgPrice", "minPrice", "notes", "status", "tags"]);
  const c1 = await call("upsert_vendor", { vendor: "v-priced", contacts: [{ id: "c-old", label: "Renamed seller" }, { email: "second@priced-blog.example" }] });
  const pb2 = (await table("linkVendor")).find((v) => v.id === "v-priced");
  assert.equal(pb2.contacts.length, 2);
  assert.equal(pb2.contacts[0].label, "Renamed seller");
  assert.equal(pb2.contacts[0].email, "sell@priced-blog.example", "the contact keeps its other fields");
  assert.equal(pb2.contacts[0].badge, "responsive", "and the seller's badge");
  await call("upsert_vendor", { vendor: "priced-blog.example", removeContacts: ["second@priced-blog.example"] });
  assert.equal((await table("linkVendor")).find((v) => v.id === "v-priced").contacts.length, 1);
  await call("upsert_vendor", { vendor: "priced-blog.example", contacts: [{ id: "nope", label: "x" }] }, { expectError: true });
  await call("upsert_vendor", { vendor: "priced-blog.example", notes: "" });
  assert.equal((await table("linkVendor")).find((v) => v.id === "v-priced").notes, undefined, "an empty string clears the notes");
  await call("upsert_vendor", { vendor: "bare-blog.example", minPrice: 99 });
  assert.deepEqual(doms(await call("list_vendors", { needsData: true })), ["tagged-unpriced.example"], "a price takes it out of the Needs data queue");
  log("  ok: dry run adds nothing; add with createdBy claude; same domain = same row; null clears; tags/contacts/notes replace or edit; contacts keep badge; paid metrics untouched");

  // 3. Plan items, a kit, costs, link_plan's new fields, get_placement_kit.
  log("\n3. Link plan + kit");
  const planA = await call("create_link_plan_item", { pointsTo: "website", project: P1.id, month: M0, targetPage: "https://vendor-test.invalid/ceramic-coating/", anchorType: "branded", anchorText: "Vendor Test Detailer", vendor: "priced-blog.example", price: 120, status: "ordered", dedupeKey: "a" });
  const planB = await call("create_link_plan_item", { pointsTo: "website", project: P1.id, month: M1, targetPage: "https://vendor-test.invalid/", anchorType: "naked", vendor: "new-vendor.example", price: 75, status: "ordered", dedupeKey: "b" });
  const planC = await call("create_link_plan_item", { pointsTo: "website", project: P2.id, month: M0, targetPage: "https://second-vendor.invalid/", anchorType: "generic", vendor: "priced-blog.example", price: 200, currency: "EUR", status: "ordered", dedupeKey: "c" });
  const planD = await call("create_link_plan_item", { pointsTo: "website", project: P1.id, month: M5, targetPage: "https://vendor-test.invalid/", anchorType: "generic", vendor: "old-vendor.example", price: 500, status: "ordered", dedupeKey: "d" });
  await call("create_link_plan_item", { pointsTo: "website", project: P1.id, month: M0, targetPage: "https://vendor-test.invalid/", anchorType: "generic", vendor: "priced-blog.example", price: 60, dedupeKey: "e" }); // planned only: not spend
  const planF = await call("create_link_plan_item", { pointsTo: "website", project: P2.id, month: M1, targetPage: "https://second-vendor.invalid/", anchorType: "generic", vendor: "x-cancelled.example", price: 90, status: "cancelled", dedupeKey: "f" });
  await call("record_cost", { id: planA.item.id, fees: 10, paidAt: `${M0}-02`, invoiceRef: "INV-1001" });
  await call("record_cost", { id: planB.item.id, paidAt: `${M1}-03` });
  await call("update_link_plan_item", { id: planA.item.id, status: "verified" });
  await call("update_link_plan_item", { id: planB.item.id, status: "lost" });

  const lp = await call("link_plan", { project: P1.id, month: M0 });
  const rowA = lp.months[0].items.find((i) => i.id === planA.item.id);
  assert.equal(rowA.fees, 10);
  assert.equal(rowA.paidAt, `${M0}-02`);
  assert.equal(rowA.invoiceRef, "INV-1001");
  assert.equal(rowA.kit, null, "no kit yet");

  // A kit needs a saved author: a real profile the user confirmed (here a fixture), then the kit.
  await call("upsert_author_profile", { project: P1.id, name: "Pat Owner", bio: "Pat has detailed cars for years.", profileEvidence: "the About page names Pat as the owner" });
  const noKit = await call("get_placement_kit", { id: planA.item.id });
  assert.equal(noKit.kit, null);
  assert.match(noKit.note, /create_placement_kit/);
  await call("get_placement_kit", { id: "nope" }, { expectError: true });
  const made = await call("create_placement_kit", { project: P1.id, linkPlanItemId: planA.item.id, title: "Ceramic coating guide", copyHtml: '<p>Read about <a href="https://vendor-test.invalid/ceramic-coating/">Vendor Test Detailer</a> and ceramic coating in the area.</p>', author: "Pat Owner" });
  const kit = await call("get_placement_kit", { id: planA.item.id });
  assert.equal(kit.kit.id, `kit|${planA.item.id}`);
  assert.equal(kit.kit.status, "draft");
  assert.match(kit.kit.copyHtml, /ceramic coating/);
  assert.equal(kit.author.name, "Pat Owner");
  assert.equal(kit.plan.vendor, "priced-blog.example");
  assert.ok(Array.isArray(kit.checksNow.warnings) && typeof kit.checksNow.summary === "string");
  assert.equal(typeof kit.readiness.ok, "boolean");
  assert.equal(kit.sentVersion, null);
  const byKit = await call("get_placement_kit", { id: made.kit.id });
  assert.equal(byKit.kit.id, kit.kit.id, "by kit id too");
  const lp2 = await call("link_plan", { project: P1.id, month: M0 });
  assert.equal(lp2.months[0].items.find((i) => i.id === planA.item.id).kit.status, "draft");
  log("  ok: link_plan shows fees, paid date, invoice ref and kit status; get_placement_kit reads the kit, author, checks and readiness");

  // 4. link_spend.
  log("\n4. link_spend");
  const s = await call("link_spend", {});
  assert.equal(s.range.name, "3m");
  assert.equal(s.range.fromMonth, monthOffset(2));
  // Committed (ordered or later, price + fees): A 130 (verified), B 75 (lost) in USD; C 200 EUR. D is 5 months back; E is only planned; F cancelled.
  assert.deepEqual(s.totals.committed, { USD: 205, EUR: 200 });
  assert.deepEqual(s.totals.paid, { USD: 205 });
  assert.deepEqual(s.totals.unpaid, { EUR: 200 });
  assert.equal(s.totals.verifiedNow, 1);
  assert.equal(s.totals.lostOrWrongTarget, 1);
  assert.deepEqual(s.totals.costPerVerifiedLink, { USD: 205, EUR: 200 }, "all-in: every committed dollar over the one verified link");
  assert.deepEqual(s.totals.costPerVerifiedLinkVerifiedOnly, { USD: 130 });
  assert.equal(s.byClient.length, 2);
  const c1row = s.byClient.find((c) => c.client.id === P1.id);
  assert.deepEqual(c1row.committed, { USD: 205 });
  assert.equal(c1row.links, 2);
  assert.equal(c1row.client.name, P1.name);
  assert.deepEqual(s.byVendor.map((v) => v.vendor).sort(), ["new-vendor.example", "priced-blog.example"]);
  const pbv = s.byVendor.find((v) => v.vendor === "priced-blog.example");
  assert.deepEqual(pbv.committed, { USD: 130, EUR: 200 }, "money is per currency, never added");
  assert.ok(!JSON.stringify(s).includes("old-vendor") && !JSON.stringify(s).includes("x-cancelled"), "outside the range / cancelled are not spend");
  const all = await call("link_spend", { range: "all", by: "vendor" });
  assert.equal(all.byClient, undefined);
  assert.ok(all.byVendor.some((v) => v.vendor === "old-vendor.example"), "all time includes the old month");
  assert.deepEqual(all.totals.committed, { USD: 705, EUR: 200 });
  const month = await call("link_spend", { range: "month", by: "client" });
  assert.deepEqual(month.totals.committed, { USD: 130, EUR: 200 });
  const one = await call("link_spend", { project: "vendor-test.invalid" });
  assert.deepEqual(one.totals.committed, { USD: 205 });
  assert.equal(one.byClient.length, 1);
  await call("link_spend", { project: "nobody.example" }, { expectError: true });
  log("  ok: fleet by client and by vendor, ranges, per-currency, cancelled/planned/out-of-range left out");

  // 5. Activity and the no-disavow rule.
  const act = JSON.stringify(await call("list_activity", { limit: 300 }));
  assert.ok(/"type":"vendor"/.test(act) && /Link Marketplace/.test(act), "vendor writes show in list_activity");
  const everything = JSON.stringify([added, edit, kit, s]).toLowerCase();
  assert.ok(!everything.includes("disavow"));
  log("\nMCP vendors and link spend checks passed.");
} finally {
  await srv.stop();
}
process.exit(0);
