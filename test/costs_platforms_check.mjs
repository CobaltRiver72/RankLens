// The CloudPush platforms and the month grid (docs/COSTS-PLAN.md §9), the parts that need no server: the grid builder (active clients, the shared row, "N of M entered",
// totals, outside-the-count cells), and the store (the fixed list and its edits, a cell as a ledger line, idempotent entry, a correction that keeps the history, clearing and
// entering again, a new currency, a rename that reaches the cells, a dry run, an all-or-nothing bulk entry).
// Run: node test/costs_platforms_check.mjs
import assert from "node:assert/strict";
import { SEED_PLATFORMS, GRID_NOTE, CLEARED_REASON, buildPlatformGrid, cellDedupeKey, isGridKey, platformKey, platformOfKey, platformSlug } from "../src/lib/costs/platforms.ts";
import { openCostStore } from "../server/costStore.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, `${msg ?? ""} ${a} vs ${b}`);

// --- names and keys ---
assert.equal(SEED_PLATFORMS.length, 14);
assert.deepEqual([...SEED_PLATFORMS], ["AWS", "Azure", "DigitalOcean", "Vultr", "Wasabi", "Linode", "Oracle", "Backblaze", "Bunny", "IBM", "OVHcloud", "UpCloud", "Scaleway", "Netlify"]);
assert.equal(platformKey("OVH cloud"), platformKey("OVHcloud"), "case and spacing do not make a second platform");
assert.equal(platformSlug("Digital Ocean"), "digitalocean");
assert.equal(cellDedupeKey("aws", "c1", "2026-09"), "platform|aws|c1|2026-09");
assert.equal(cellDedupeKey("aws", null, "2026-09"), "platform|aws|shared|2026-09");
assert.equal(platformOfKey("platform|aws|c1|2026-09"), "aws");
assert.equal(platformOfKey("ahrefs-plan"), null);
assert.equal(isGridKey("platform|aws|shared|2026-09"), true);
ok("the 14 platforms in Kalraj's order; a name is one platform whatever its case or spacing; a cell's key says platform, client and month");

// --- the grid builder ---
const platforms = [{ id: "aws", name: "AWS", retired: false }, { id: "azure", name: "Azure", retired: false }, { id: "old", name: "Old Cloud", retired: true }, { id: "idle", name: "Idle", retired: true }];
const clients = [
  { id: "c1", name: "Alpha Shop" },
  { id: "c2", name: "Beta Shop" },
  { id: "c3", name: "Three", excluded: true },
  { id: "c4", name: "Four", startedMonth: "2026-11" },
];
const cell = (platformId, client, amount, currency = "USD") => ({ platformId, client, amount, currency, lineId: `${platformId}${client}` });
const cells = [cell("aws", "c1", 10), cell("azure", "c1", 5), cell("aws", "c2", 7.5), cell("aws", null, 3), cell("aws", "c3", 1), cell("old", "c1", 2)];
const g = buildPlatformGrid({ month: "2026-09", platforms, cells, clients });
assert.deepEqual(g.platforms.map((p) => p.id), ["aws", "azure", "old"], "a retired platform is a column only when it holds an amount that month");
assert.equal(g.expected, 4, "2 active clients × 2 platforms in use");
assert.equal(g.entered, 3);
assert.equal(g.extra, 3, "the shared row, an excluded client and a retired platform are outside the count");
assert.deepEqual(g.rows.map((r) => r.key), ["c1", "c2", "c3", "shared"], "active clients by name, then others, the shared row last");
assert.equal(g.rows.find((r) => r.key === "c3").active, false);
assert.equal(g.rows.find((r) => r.key === "c3").client.name, "Three");
near(g.rows[0].total.USD, 17);
near(g.columnTotals.aws.USD, 21.5);
near(g.total.USD, 28.5);
assert.deepEqual(g.rows[1].cells.azure, undefined, "not entered is not there, never zero");
const mixed = buildPlatformGrid({ month: "2026-09", platforms, cells: [cell("aws", "c2", 7.5), cell("azure", "c2", 4, "CAD")], clients });
assert.deepEqual(mixed.rows[1].total, { CAD: 4, USD: 7.5 }, "a row with two currencies shows each");
const empty = buildPlatformGrid({ month: "2026-09", platforms, cells: [], clients });
assert.deepEqual([empty.entered, empty.expected, empty.rows.map((r) => r.key)], [0, 4, ["c1", "c2", "shared"]]);
assert.deepEqual(empty.total, {});
const unknown = buildPlatformGrid({ month: "2026-09", platforms, cells: [cell("aws", "gone", 4)], clients });
assert.equal(unknown.rows.find((r) => r.key === "gone").client.name, "Unknown client (gone)");
ok("the month grid: active clients as rows, a shared row, N of M entered, totals per client, per platform and for the month, a cell that is not entered is absent");

// --- the platform list ---
const { store } = await openCostStore(":memory:");
const list = store.platforms();
assert.equal(list.length, 14);
assert.deepEqual(list.map((p) => p.id).slice(0, 3), ["aws", "azure", "digitalocean"]);
assert.equal(list[10].id, "ovhcloud");
assert.equal(store.seedPlatforms(), false, "seeded once, ever");
assert.equal(store.lines().length, 0, "no amount is seeded");
assert.equal(store.findPlatform("OVH cloud").id, "ovhcloud");
assert.equal(store.findPlatform("ibm").name, "IBM");
const added = store.editPlatforms({ add: ["Hetzner"] }, { by: "claude" });
assert.equal(added.platforms.at(-1).id, "hetzner");
assert.equal(added.platforms.at(-1).position, 15);
assert.throws(() => store.editPlatforms({ add: ["hetzner"] }), (e) => e.code === "platform-exists");
assert.throws(() => store.editPlatforms({ add: ["OVH Cloud"] }), (e) => e.code === "platform-exists");
assert.throws(() => store.editPlatforms({ add: ["   "] }), /needs a name/);
assert.throws(() => store.editPlatforms({ retire: ["nowhere"] }), (e) => e.code === "unknown-platform");
assert.throws(() => store.editPlatforms({ add: ["pay 4242 4242 4242 4242"] }), (e) => e.code === "payment-details");
const dryList = store.editPlatforms({ retire: ["bunny"], add: ["Dry One"] }, { dryRun: true });
assert.equal(dryList.platforms.find((p) => p.id === "bunny").retired, true);
assert.equal(store.findPlatform("bunny").retired, false, "a dry run changes nothing");
assert.equal(store.findPlatform("dry one"), null);
store.editPlatforms({ retire: ["bunny"] });
assert.equal(store.platforms({ includeRetired: false }).length, 14, "14 seeded - 1 retired + 1 added");
assert.equal(store.platforms().length, 15, "a retired platform is kept");
store.editPlatforms({ restore: ["Bunny"] });
assert.equal(store.findPlatform("bunny").retired, false);
assert.deepEqual(store.platformEdits("bunny").map((e) => e.kind), ["retired", "restored"]);
ok("the platform list: seeded once, add / retire / restore, a duplicate name is refused, a dry run changes nothing, nothing is deleted");

// --- a cell is a ledger line ---
const M = "2026-09";
const first = store.setCells(M, [{ platform: "AWS", client: "c1", amount: 10 }, { platform: "aws", client: null, amount: 3 }], { by: "claude", evidence: "aws-billing-2026-09.csv" });
assert.deepEqual(first.results.map((r) => r.status), ["added", "added"]);
assert.equal(first.counts.added, 2);
const c1line = store.lines().find((l) => l.client === "c1");
assert.deepEqual([c1line.vendor, c1line.category, c1line.recurrence, c1line.month, c1line.amount, c1line.currency, c1line.note], ["AWS", "publishing", "once", M, 10, "USD", GRID_NOTE]);
assert.equal(c1line.dedupeKey, "platform|aws|c1|2026-09");
assert.equal(c1line.createdBy, "claude");
assert.equal(c1line.evidence, "aws-billing-2026-09.csv");
assert.equal(store.lines().find((l) => l.client === null).dedupeKey, "platform|aws|shared|2026-09");
const again = store.setCells(M, [{ platform: "aws", client: "c1", amount: 10 }, { platform: "aws", client: null, amount: 3 }]);
assert.deepEqual(again.results.map((r) => r.status), ["unchanged", "unchanged"]);
assert.equal(store.lines().length, 2, "the same report twice changes nothing");
ok("a cell is a once-line: vendor the platform, category publishing, the client, the month, a dedupe key naming the cell; entering it again changes nothing");

const fix = store.setCells(M, [{ platform: "aws", client: "c1", amount: 12 }]);
assert.equal(fix.results[0].status, "corrected");
assert.deepEqual(fix.results[0].before, { amount: 10, currency: "USD" });
store.setCells(M, [{ platform: "aws", client: "c1", amount: 12 }]);
store.setCells(M, [{ platform: "aws", client: "c1", amount: 12.5 }]);
assert.equal(store.lines().length, 2, "a correction is not a second line");
assert.equal(store.getLine(c1line.id).amount, 10, "the line keeps what was first entered");
near(store.gridCells(M).find((c) => c.client === "c1").amount, 12.5);
assert.deepEqual(store.events(c1line.id).map((e) => e.kind), ["created", "corrected", "corrected"]);
assert.equal(store.events(c1line.id)[2].before.amount, 12, "and each correction says what it replaced");
ok("a changed amount corrects the same line and the history stays");

const zero = store.setCells(M, [{ platform: "aws", client: "c2", amount: 0 }]);
assert.equal(zero.results[0].status, "added");
assert.equal(store.gridCells(M).filter((c) => c.client === "c2").length, 1, "a typed $0 is an entered cell");
const clear = store.setCells(M, [{ platform: "aws", client: "c1", amount: null }]);
assert.equal(clear.results[0].status, "cleared");
const voided = store.getLine(c1line.id);
assert.deepEqual([voided.voidReason, voided.voidedAt != null], [CLEARED_REASON, true]);
assert.ok(!store.gridCells(M).some((c) => c.client === "c1"), "a cleared cell is not entered");
assert.equal(store.setCells(M, [{ platform: "aws", client: "c1", amount: null }]).results[0].status, "empty", "clearing what is empty does nothing");
const back = store.setCells(M, [{ platform: "aws", client: "c1", amount: 9 }]);
assert.equal(back.results[0].status, "added", "a cleared cell can be entered again");
assert.notEqual(store.gridCells(M).find((c) => c.client === "c1").lineId, c1line.id, "on a new line: the voided one stays on record");
assert.ok(store.getLine(c1line.id).voidedAt != null);
ok("a $0 must be typed and counts as entered; clearing voids the line ('cleared in the grid') and frees the cell to be entered again");

const cad = store.setCells(M, [{ platform: "aws", client: "c2", amount: 5, currency: "CAD" }]);
assert.equal(cad.results[0].status, "replaced");
assert.deepEqual(store.gridCells(M).find((c) => c.client === "c2"), { platformId: "aws", client: "c2", amount: 5, currency: "CAD", lineId: store.gridCells(M).find((c) => c.client === "c2").lineId });
ok("a new currency voids the old line and writes a new one: nothing is converted");

// dry run and all-or-nothing
const before = JSON.stringify(store.gridCells(M));
const dry = store.setCells(M, [{ platform: "azure", client: "c1", amount: 99 }], { dryRun: true });
assert.equal(dry.results[0].status, "added");
assert.equal(JSON.stringify(store.gridCells(M)), before, "a dry run writes nothing");
assert.throws(() => store.setCells(M, [{ platform: "azure", client: "c1", amount: 99 }, { platform: "azure", client: "c2", amount: Number.NaN }]), /amount must be/);
assert.equal(JSON.stringify(store.gridCells(M)), before, "one bad row stops the whole entry: none of it is half applied");
assert.throws(() => store.setCells(M, [{ platform: "nowhere", client: "c1", amount: 1 }]), (e) => e.code === "unknown-platform");
assert.throws(() => store.setCells("2026-13", [{ platform: "aws", client: "c1", amount: 1 }]), /month must be/);
assert.throws(() => store.setCells(M, [{ platform: "aws", client: "c1", amount: 1 }], { evidence: "card 4111111111111111" }), (e) => e.code === "payment-details");
ok("a dry run writes nothing; one bad row leaves the grid exactly as it was");

// the list and the counts
assert.equal(store.gridLineCount(), 3, "c1 (entered again), shared and c2 (in CAD): the voided lines are not counted");
assert.deepEqual(store.platformCellCounts(), { aws: 3 });
assert.equal(store.lines({ excludeGrid: true }).length, 0, "the ledger a person reads leaves the grid's lines out");
store.addLine({ vendor: "Ahrefs", category: "seo-tools", amount: 99, recurrence: "monthly", month: M, dedupeKey: "ahrefs-plan" });
assert.equal(store.lines({ excludeGrid: true }).length, 1);
assert.ok(store.lines().length > store.lines({ excludeGrid: true }).length);

// a rename reaches the cells
const ren = store.editPlatforms({ rename: [{ platform: "aws", name: "Amazon AWS" }] }, { by: "owner" });
assert.equal(ren.changes[0].cells >= 3, true);
assert.equal(store.findPlatform("aws").name, "Amazon AWS");
assert.ok(store.lines().filter((l) => l.dedupeKey?.startsWith("platform|aws|") && !l.voidedAt).every((l) => l.vendor === "Amazon AWS"));
assert.equal(store.setCells(M, [{ platform: "Amazon AWS", client: "c1", amount: 9 }]).results[0].status, "unchanged", "a cell is still found after its platform is renamed");
assert.ok(store.events(store.gridCells(M).find((c) => c.client === "c1").lineId).some((e) => e.kind === "edited" && /renamed/.test(e.reason)));
assert.equal(store.platformEdits("aws").at(-1).kind, "renamed");
assert.throws(() => store.editPlatforms({ rename: [{ platform: "azure", name: "Amazon aws" }] }), (e) => e.code === "platform-exists");
ok("renaming a platform puts the new name on its amounts, and they are still found by the same key");

console.log("costs_platforms_check: all passed");
