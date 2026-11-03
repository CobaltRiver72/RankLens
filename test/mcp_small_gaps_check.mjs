// MCP session A §13: update_annotation, list_serp_checks, screenshot_of_check, upload_file, file_link, storage_usage, offsite_backup_status,
// and the new filters on list_issues / review_serp_change, through a real MCP client on a throwaway server with a stand-in file store.
// Nothing real is read; no keys; nothing can spend.
// Run: node test/mcp_small_gaps_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { startFakeR2 } from "./lib/fakeR2.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const DAY = 86_400_000;
const now = Date.now();
const r2 = await startFakeR2({ bucket: "ranklens-files", accessKeyId: "gaps-key", secretAccessKey: "gaps-secret" });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-gaps-"));
// a 1x1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const png = path.join(tmp, "shop.png");
fs.writeFileSync(png, PNG);

const srv = await startThrowawayServer({
  password: PASSWORD,
  env: {
    RANKLENS_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
    RANKLENS_R2_ACCESS_KEY_ID: "gaps-key",
    RANKLENS_R2_SECRET_ACCESS_KEY: "gaps-secret",
    RANKLENS_R2_BUCKET: "ranklens-backups",
    RANKLENS_R2_ENDPOINT: r2.endpoint,
    MAX_DATAFORSEO_USD_PER_DAY: "0.001",
  },
  async beforeStart(stateDir) {
    const m = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    const chk = (id, ago, extra = {}) => ({ id, projectId: "p-a", keyword: "ceramic coating naples", locationName: "Naples,Florida,United States", device: "desktop", depth: 20, checkedAt: now - ago * DAY, items: [{ type: "organic", rankGroup: 1, rankAbsolute: 1, title: "Rival", domain: "rival.invalid", url: "https://rival.invalid/" }], itemTypes: ["organic"], ...extra });
    m.addCheck(chk("c-recent", 2, { taskId: "task-1" }), "schedule");
    m.addCheck(chk("c-notask", 3), "schedule");
    m.addCheck(chk("c-old", 31, { taskId: "task-2" }), "schedule");
    m.close();
  },
});
try {
  const A = { id: "p-a", name: "Alpha Detail", client: "alpha.invalid", domain: "alpha.invalid", createdAt: 1, updatedAt: 1 };
  const issue = (id, title, extra = {}) => ({ id, projectId: "p-a", title, category: "content", severity: "medium", sourceTool: "manual", status: "open", firstSeen: "2026-10-01", linkedWorkItemIds: [], createdAt: 1, updatedAt: 1, ...extra });
  const empty = { trackedKeyword: [], linkPlanItem: [], placementKit: [], placementVersion: [], authorProfile: [], workItem: [], "~tombstones": [] };
  const put = await srv.putVault({
    project: [A],
    annotation: [{ id: "an1", projectId: "p-a", date: "2026-09-01", label: "Site relaunch", kind: "launch", createdAt: 1, updatedAt: 1 }],
    issue: [issue("i1", "Thin page /ppf/", { notes: "short copy" }), issue("i2", "Missing alt text", { createdBy: "claude", url: "https://alpha.invalid/gallery/" })],
    ...empty,
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "small-gaps-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 700)}`);
    return expectError ? text : JSON.parse(text);
  };
  const table = async (name) => (await srv.app("GET", `/__vault/tables?names=${name}`)).body.tables[name];
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["update_annotation", "list_serp_checks", "screenshot_of_check", "upload_file", "file_link", "storage_usage", "offsite_backup_status"]) assert.ok(tools.includes(n), n);

  // --- annotation edit
  const dry = await call("update_annotation", { project: "p-a", annotationId: "an1", date: "2026-09-15", dryRun: true });
  assert.match(dry.summary, /^Would change date/);
  assert.equal((await table("annotation"))[0].date, "2026-09-01");
  const moved = await call("update_annotation", { project: "p-a", annotationId: "an1", date: "2026-09-15", label: "Site relaunch (moved)" });
  assert.equal(moved.wrote, true);
  const an = (await table("annotation"))[0];
  assert.deepEqual([an.date, an.label, an.updatedBy, an.kind], ["2026-09-15", "Site relaunch (moved)", "claude", "launch"]);
  assert.match((await call("update_annotation", { project: "p-a", annotationId: "an1", date: "2026-09-15" })).summary, /Nothing to change/);
  await call("update_annotation", { project: "p-a", annotationId: "nope", date: "2026-09-15" }, true);
  await call("update_annotation", { project: "p-a", annotationId: "an1", label: "By Shop Positioner" }, true);
  await call("update_annotation", { project: "p-a", annotationId: "an1" }, true);
  // keywords: add (dry run first), identical is nothing, replace, clear; a banned word is refused
  const dryKw = await call("update_annotation", { project: "p-a", annotationId: "an1", keywords: ["ceramic coating", "ppf"], dryRun: true });
  assert.match(dryKw.summary, /^Would change keywords/);
  assert.equal((await table("annotation"))[0].keywords, undefined);
  await call("update_annotation", { project: "p-a", annotationId: "an1", keywords: ["ceramic coating", "Ceramic  coating", "ppf"] });
  assert.deepEqual((await table("annotation"))[0].keywords, ["ceramic coating", "ppf"], "tidied and de-duplicated");
  assert.match((await call("update_annotation", { project: "p-a", annotationId: "an1", keywords: ["ceramic coating", "ppf"] })).summary, /Nothing to change/);
  await call("update_annotation", { project: "p-a", annotationId: "an1", keywords: null });
  assert.equal((await table("annotation"))[0].keywords, undefined, "null clears");
  await call("update_annotation", { project: "p-a", annotationId: "an1", keywords: ["disavow file"] }, true);
  ok("update_annotation: dry run writes nothing, the date moves, the rest is kept, keywords can be added, replaced or cleared, bad input refused");

  // --- review_serp_change annotationId
  await call("review_serp_change", { project: "p-a", id: "chg|x", annotationId: "no-such-annotation" }, true);
  const rv = await call("review_serp_change", { project: "p-a", id: "chg|x", annotationId: "an1", dryRun: true });
  assert.equal(rv.would.annotationId, "an1");
  ok("review_serp_change takes annotationId (checked against the client's annotations)");

  // --- list_issues filters
  assert.deepEqual((await call("list_issues", { project: "p-a", recordedBy: "claude" })).rows.map((r) => r.id), ["i2"]);
  assert.deepEqual((await call("list_issues", { project: "p-a", recordedBy: "you" })).rows.map((r) => r.id), ["i1"]);
  assert.deepEqual((await call("list_issues", { project: "p-a", text: "SHORT COPY" })).rows.map((r) => r.id), ["i1"]);
  assert.deepEqual((await call("list_issues", { project: "p-a", text: "gallery" })).rows.map((r) => r.id), ["i2"]);
  assert.equal((await call("list_issues", { project: "p-a", text: "no such words" })).rows.length, 0);
  ok("list_issues: filter by who made it, search by text");

  // --- list_serp_checks
  const list = await call("list_serp_checks", { project: "p-a", days: 60 });
  assert.deepEqual(list.checks.map((c) => c.id), ["c-old", "c-notask", "c-recent"]);
  assert.equal(list.checks[0].first, "rival.invalid");
  assert.deepEqual((await call("list_serp_checks", { project: "p-a", days: 7 })).checks.map((c) => c.id), ["c-notask", "c-recent"]);
  assert.equal((await call("list_serp_checks", { project: "p-a", keyword: "window tint" })).total, 0);
  ok("list_serp_checks: every stored check in the period, oldest first, by id");

  // --- screenshot_of_check
  const cant = await call("screenshot_of_check", { project: "p-a", checkId: "c-notask" });
  assert.match(cant.summary, /No picture can be taken/);
  assert.match((await call("screenshot_of_check", { project: "p-a", checkId: "c-old" })).summary, /No picture can be taken/);
  const pv = await call("screenshot_of_check", { project: "p-a", checkId: "c-recent" });
  assert.equal(pv.needsConfirm, true);
  assert.equal(pv.costUsd, 0.004);
  assert.equal(pv.spendToday.ceilingUsd, 0.001);
  assert.match(pv.summary, /Pass confirm: true/);
  assert.ok(pv.confirmToken, "the preview carries the server's signed quote");
  assert.equal((await call("screenshot_of_check", { project: "p-a", checkId: "c-recent", confirm: true })).needsConfirm, true, "confirm: true without the token only answers with the quote");
  assert.match(await call("screenshot_of_check", { project: "p-a", checkId: "c-recent", confirm: true, confirmToken: pv.confirmToken }, true), /only \$0\.00\d* is left|is left of today's ceiling/);
  assert.equal((await call("spend_status")).dataforseo.usedUsd, 0, "nothing was spent");
  ok("screenshot_of_check: a chosen older check; no task id or too old is explained; a preview with the cost; confirm is refused past the ceiling; nothing spent");

  // --- files
  await call("upload_file", { path: "shop.png" }, true);
  await call("upload_file", { path: path.join(tmp, "missing.png") }, true);
  fs.writeFileSync(path.join(tmp, "notes.txt"), "x");
  assert.match(await call("upload_file", { path: path.join(tmp, "notes.txt") }, true), /Only PNG/);
  fs.mkdirSync(path.join(tmp, ".private"));
  fs.writeFileSync(path.join(tmp, ".private", "a.png"), PNG);
  assert.match(await call("upload_file", { path: path.join(tmp, ".private", "a.png") }, true), /hidden or credential/);
  fs.writeFileSync(path.join(tmp, "big.png"), Buffer.alloc(11 * 1024 * 1024));
  assert.match(await call("upload_file", { path: path.join(tmp, "big.png") }, true), /over the 10 MB/);
  assert.equal(r2.objects.size, 0, "refusals store nothing");
  const fdry = await call("upload_file", { path: png, dryRun: true });
  assert.match(fdry.summary, /^Would store shop\.png/);
  assert.equal(fdry.changes[0].bytes, PNG.length);
  assert.equal(r2.objects.size, 0, "a dry run stores nothing");
  const up = await call("upload_file", { path: png, name: "Shop front" });
  assert.equal(up.wrote, true);
  assert.equal(up.ref.sha256, fdry.changes[0].sha256);
  assert.equal(r2.objects.size, 1);
  await call("upload_file", { path: png });
  assert.equal(r2.objects.size, 1, "the same bytes are stored once");
  const link = await call("file_link", { sha256: up.ref.sha256 });
  assert.match(link.url, /^https?:\/\//);
  assert.ok(link.expiresAt);
  await call("file_link", { sha256: "0".repeat(64) }, true);
  await call("file_link", { sha256: "abc" }, true);
  ok("upload_file / file_link: dry run stores nothing, an image is stored once and gets a signed link; other types, big files, hidden folders and relative paths are refused");

  // --- storage and backups
  const st = await call("storage_usage");
  assert.ok(st.fileStore.usedMB >= 0 && st.fileStore.files === 1, JSON.stringify(st.fileStore));
  assert.equal(typeof st.fileStore.capMB, "number");
  assert.equal(typeof st.marketStore.checks, "number");
  assert.equal(st.marketStore.checks, 3);
  assert.ok("backups" in st.vault);
  const bk = await call("offsite_backup_status");
  assert.equal(typeof bk.configured, "boolean");
  assert.equal(bk.running, false);
  assert.ok(!JSON.stringify(bk).includes("gaps-secret"), "no secret in the status");
  ok("storage_usage and offsite_backup_status: sizes and state, no secret");
} finally {
  await srv.stop();
  await r2.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
