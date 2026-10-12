// Audit fix session D (2026-10-12): the MCP answers as the app does.
// Run: node test/mcp_audit_d_check.mjs
import assert from "node:assert/strict";
import { withoutExcluded } from "../mcp/gscSource.mjs";
import { refuseTrashed, refuseTrashedForWrites } from "../mcp/toolkit.mjs";
import { startPatch, startedDay } from "../src/lib/report/startDate.ts";

// --- #11: excluded pages leave the totals ---
const ex = (u) => u.includes("/spam/");
const totals = { clicks: 100, impressions: 10_000, ctr: 0.01, position: 10 };
const pages = [
  { page: "https://a.com/", clicks: 90, impressions: 2_000, position: 4 },
  { page: "https://a.com/spam/x", clicks: 10, impressions: 8_000, position: 11.5 },
];
const t = withoutExcluded(totals, pages, ex);
assert.equal(t.clicks, 90);
assert.equal(t.impressions, 2_000);
assert.equal(t.ctr, 90 / 2_000);
assert.ok(Math.abs(t.position - 4) < 1e-9, "position re-weighted without the spam's impressions");
assert.equal(withoutExcluded(totals, pages, null), totals, "no exclusions: unchanged");
assert.equal(withoutExcluded(totals, [pages[0]], ex), totals, "nothing excluded matched: unchanged");
assert.equal(withoutExcluded({ ...totals, impressions: 100 }, pages, ex).impressions, 0, "never below zero");

// --- #62: the start day is written to both fields, in step ---
const patch = startPatch("2026-03-01");
assert.equal(patch.startedOn, "2026-03-01");
assert.equal(patch.startedAt, Date.parse("2026-03-01T00:00:00Z"));
assert.equal(startedDay({ startedAt: Date.parse("2026-03-01T00:00:00Z") }), "2026-03-01", "an old row with only startedAt still reads");
assert.equal(startPatch("").startedOn, undefined, "empty clears");

// --- #67: write and spend tools refuse a trashed client; reads find it ---
const registered = new Map();
const fake = { registerTool: (name, def, handler) => registered.set(name, handler) };
refuseTrashedForWrites(fake);
const trashed = { id: "p1", name: "Gone Shop", trashedAt: 1 };
fake.registerTool("a_read", { inputSchema: { project: {} } }, async () => refuseTrashed(trashed));
fake.registerTool("a_write", { inputSchema: { project: {}, dryRun: {} } }, async () => refuseTrashed(trashed));
fake.registerTool("a_spend", { inputSchema: { project: {}, confirm: {} } }, async () => refuseTrashed(trashed));
assert.equal(await registered.get("a_read")({}), trashed, "a read still finds a trashed client");
await assert.rejects(() => registered.get("a_write")({}), /in the trash/);
await assert.rejects(() => registered.get("a_spend")({}), /in the trash/);
assert.equal(refuseTrashed(trashed), trashed, "outside a write tool nothing is refused");
const live = { id: "p2", name: "Live Shop" };
fake.registerTool("b_write", { inputSchema: { project: {}, dryRun: {} } }, async () => refuseTrashed(live));
assert.equal(await registered.get("b_write")({}), live, "a live client passes");

console.log("mcp_audit_d_check: ok");
