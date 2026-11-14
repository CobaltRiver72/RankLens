// Acceptance run for the MCP read/write tools (docs/ROADMAP-2026-09-25-seo-suite.md §2.10),
// end to end: a REAL hosted-server process on a throwaway state directory, a
// real MCP client talking to the real MCP server over an in-memory transport,
// and a simulated browser saving to the same vault in the middle of a write.
//
// SAFETY: RANKLENS_STATE_DIR is a fresh mkdtemp directory; the server listens
// on 127.0.0.1 on a random port and is killed on exit. The only projects are
// two throwaway test clients. The one outbound fetch (verify_link_placement)
// goes to a local fixture server. Nothing touches a real vault or host.
//
// Run: node test/mcp_write_check.mjs          (Node 22.18+, mcp/node_modules installed)
//      VERBOSE=1 node test/mcp_write_check.mjs   to print every tool's answer
import { afterSeed, beforeSeed } from "./lib/moveBacklinks.mjs";
import assert from "node:assert/strict";
import { UNLOCKED } from "./lib/unlocked.mjs";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { hashPassword } from "../server/auth.mjs";
import { openGscStore, toDay, fromDay } from "../server/gscStore.mjs";
import { earliestAvailableDay, FINAL_AFTER_DAYS } from "../server/gscIngest.mjs";
// The whole 16-month history marked fetched (days outside the test's window hold nothing), as a
// finished download leaves it: numbers are read only from a complete, synced history (lib/gsc/coverage.ts).
const HISTORY_FROM = earliestAvailableDay();
const HISTORY_TO = Math.floor(Date.now() / 86_400_000) - FINAL_AFTER_DAYS - 1;
import { startFakeR2 } from "./lib/fakeR2.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PASSWORD = "mcp write check";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-mcp-write-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const VERBOSE = !!process.env.VERBOSE;
const log = (...a) => console.log(...a);

// --- fixtures ---------------------------------------------------------------------

const P1 = { id: "p-test-1", name: "Test Detailer", client: null, gscProperty: "sc-domain:test-detailer.invalid", createdAt: 1, updatedAt: 1, ...UNLOCKED };
const P2 = { id: "p-test-2", name: "Second Test Shop", client: "https://www.second-test-shop.invalid/", createdAt: 1, updatedAt: 1, ...UNLOCKED };
const PLAYBOOK_MONTH = "2026-10";

// Search Console days for P1: a cliff on 2026-05-19, and a URL swap for one keyword.
async function seedGsc() {
  fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
  const o = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
  assert.ok(o.ok, o.reason);
  const store = o.store;
  const from = toDay("2026-05-10");
  const to = toDay("2026-05-28");
  const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
  for (let d = from; d <= to; d++) {
    const after = d >= toDay("2026-05-19");
    const clicks = after ? 20 : 100;
    rows.total.push({ day: d, keys: [], clicks, impressions: clicks * 20, position: after ? 9 : 4 });
    rows.query.push({ day: d, keys: ["ceramic coating test city"], clicks: clicks / 2, impressions: clicks * 10, position: after ? 11 : 3 });
    const page = after ? "https://test-detailer.invalid/blog/ceramic" : "https://test-detailer.invalid/ceramic-coating/";
    rows.queryPage.push({ day: d, keys: ["ceramic coating test city", page], clicks: clicks / 2, impressions: clicks * 10, position: after ? 11 : 3 });
    rows.page.push({ day: d, keys: [page], clicks, impressions: clicks * 20, position: after ? 9 : 4 });
  }
  store.replaceDays("sc-domain:test-detailer.invalid", Math.min(from, HISTORY_FROM), Math.max(to, HISTORY_TO), rows, () => true);
  // As the user's own sync on Imports would leave it: tracked. Numbers are
  // shown only for a client being synced.
  store.setTracked("sc-domain:test-detailer.invalid", true);
  store.close();
}

// A page that links to P1 (dofollow) — for verify_link_placement.
const fixture = http.createServer((req, res) => {
  res.setHeader("content-type", "text/html");
  if (req.url === "/guest-post") return res.end(`<html><body><p>Read <a href="https://www.test-detailer.invalid/ceramic-coating/" rel="noopener">ceramic coating in Test City</a> today.</p></body></html>`);
  if (req.url === "/nofollow") return res.end(`<a rel="nofollow ugc" href="https://test-detailer.invalid/">Test Detailer</a>`);
  if (req.url === "/homepage-link") return res.end(`<p><a href="https://test-detailer.invalid/?utm_source=GBP&amp;utm_medium=Click">Visit website</a></p>`);
  res.statusCode = 404;
  res.end("nope");
});

// The file store (round 7): a fake R2, so record_live_version can store its HTML snapshot.
const fakeR2 = await startFakeR2({ bucket: "ranklens-files", accessKeyId: "mcp-files-key", secretAccessKey: "mcp-files-secret" });

// --- server -----------------------------------------------------------------------

let child;
let serverLog = "";
async function startServer() {
  await seedGsc();
  child = spawn(process.execPath, [path.join(REPO, "server/index.mjs")], {
    env: {
      ...process.env,
      PORT: String(port),
      RANKLENS_PASSWORD_HASH: hashPassword(PASSWORD),
      RANKLENS_SESSION_SECRET: crypto.randomBytes(32).toString("hex"),
      RANKLENS_STATE_DIR: stateDir,
      RANKLENS_VAULT_DIR: "",
      RANKLENS_DATA_DIR: path.join(stateDir, "companion"),
      PUBLIC_BASE_URL: "",
      RANKLENS_TRUSTED_PROXIES: "0",
      RANKLENS_R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
      RANKLENS_R2_ACCESS_KEY_ID: "mcp-files-key",
      RANKLENS_R2_SECRET_ACCESS_KEY: "mcp-files-secret",
      RANKLENS_R2_BUCKET: "ranklens-backups",
      RANKLENS_R2_ENDPOINT: fakeR2.endpoint,
      RANKLENS_PLACEMENT_MONITOR: "0",
      GOOGLE_OAUTH_CLIENT_ID: "",
      GOOGLE_OAUTH_CLIENT_SECRET: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (c) => (serverLog += c));
  child.stderr.on("data", (c) => (serverLog += c));
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/healthz`)).ok) return;
    } catch {
      /* not yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start:\n" + serverLog);
}

// The "browser": a signed-in session that PUTs whole snapshots, as vault.ts does.
let browserCookie;
async function browserLogin() {
  const res = await fetch(`${base}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password: PASSWORD }),
    redirect: "manual",
  });
  browserCookie = res.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
}
const realFetch = globalThis.fetch;
async function browserGet() {
  const r = await realFetch(`${base}/__vault/snapshot`, { headers: { cookie: browserCookie } });
  return r.json();
}
async function browserPut(data, mtime) {
  const seeded = ["backlinkRow", "linkEntity", "domainEntity"].some((t) => Array.isArray(data[t]) && data[t].length > 0);
  if (seeded) await beforeSeed(base, browserCookie);
  const out = await browserPutRaw(data, mtime);
  if (seeded && out.status === 200) await afterSeed(base, browserCookie);
  return out;
}
async function browserPutRaw(data, mtime) {
  const body = zlib.gzipSync(JSON.stringify(data));
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  const r = await realFetch(`${base}/__vault/snapshot`, {
    method: "PUT",
    headers: {
      cookie: browserCookie,
      "content-type": "application/json",
      "content-encoding": "gzip",
      "x-vault-counts": JSON.stringify(counts),
      ...(mtime !== undefined ? { "x-vault-base-mtime": String(mtime) } : {}),
    },
    body,
  });
  return { status: r.status, body: await r.json() };
}

// --- the MCP client ------------------------------------------------------------------

let client;
async function connectMcp() {
  process.env.RANKLENS_URL = base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  // The placement tools read pages through the guarded fetch (no loopback): this check's fixture page IS on loopback, so it gets a plain fetch.
  (await import("../mcp/placementFetch.mjs")).placementNet.fetchImpl = (u, init = {}) => fetch(u, { ...init, redirect: "follow" });
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "mcp-write-check", version: "1" });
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
  if (VERBOSE) log(`\n→ ${name} ${JSON.stringify(args)}\n${text.slice(0, 3000)}`);
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 400)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return body;
}

// --- the run ----------------------------------------------------------------------

async function main() {
  await new Promise((r) => fixture.listen(0, "127.0.0.1", r));
  const fixtureBase = `http://127.0.0.1:${fixture.address().port}`;
  await startServer();
  await browserLogin();

  // The browser seeds the vault with two test clients and pushes its client list.
  const seed = { project: [P1, P2], workItem: [], playbook: [], annotation: [], gamePlanItem: [], trackedKeyword: [], linkVendor: [
    { id: "v1", domain: "goodblog.example", status: "available", minPrice: 150, importDomainRating: 45, importTraffic: 3000, importMetricsAt: Date.now() - 5 * 86_400_000, tags: ["Ceramic Coating"], contacts: [], source: "manual", createdAt: 1, updatedAt: 1 },
    { id: "v2", domain: "junk.example", status: "rejected", minPrice: 5, contacts: [], source: "manual", createdAt: 1, updatedAt: 1 },
  ], issue: [], linkPlanItem: [], linkBudget: [], serpCheck: [], domainFlag: [], "~tombstones": [],
    // Backlinks for links_to_page: two to the page, one to its old URL (which
    // redirects there), one to another page, and Google's own count.
    backlinkImport: [
      { id: "bi-ahrefs", projectId: P1.id, tool: "ahrefs", reportType: "ahrefs_backlinks", asOf: "2026-09-01", importedAt: 1 },
      { id: "bi-gsc-targets", projectId: P1.id, tool: "gsc", reportType: "gsc_top_target_pages", asOf: "2026-09-01", importedAt: 1 },
    ],
    backlinkRow: [
      ...[
        ["https://news-one.example/story", "test-detailer.invalid/ceramic-coating", "ceramic coating", 60],
        ["https://blog-two.example/post", "test-detailer.invalid/ceramic-coating", "Test Detailer", undefined], // no DR in the export
        ["https://old-three.example/page", "test-detailer.invalid/coating.html", "coating", 20],
        ["https://blog-two.example/tint", "test-detailer.invalid/window-tint", "window tint", undefined],
      ].map(([src, target, anchor, dr], i) => {
        const srcKey = src.replace(/^https:\/\//, "");
        return { id: `br${i}`, importId: "bi-ahrefs", projectId: P1.id, granularity: "link", sourceUrlRaw: src, targetUrlRaw: `https://${target}/`, sourceUrlKey: srcKey, sourceUrlLenient: srcKey, sourceDomainKey: srcKey.split("/")[0], sourceRegDomain: srcKey.split("/")[0], targetUrlKey: target, linkKey: `${srcKey} ${target}`, anchor, domainRating: dr };
      }),
      { id: "br-gsc", importId: "bi-gsc-targets", projectId: P1.id, granularity: "targetPage", targetUrlRaw: "https://test-detailer.invalid/ceramic-coating/", targetUrlKey: "test-detailer.invalid/ceramic-coating", linkCount: 9 },
    ],
    // The app's DR cache: fills blog-two (no DR exported), never overrides old-three's exported 20.
    domainMetricsResult: [
      { id: "dm1", domainKey: "blog-two.example", host: "blog-two.example", kind: "dr-free", domainRating: 45, source: "live", checkedAt: Date.now() - 86_400_000 },
      { id: "dm2", domainKey: "old-three.example", host: "old-three.example", kind: "dr-free", domainRating: 75, source: "live", checkedAt: Date.now() - 86_400_000 },
    ],
    redirectResult: [{ id: "test-detailer.invalid/coating.html", url: "https://test-detailer.invalid/coating.html", chain: [{ url: "https://test-detailer.invalid/coating.html", status: 301 }], finalUrl: "https://test-detailer.invalid/ceramic-coating/", finalStatus: 200, checkedAt: 1 }],
  };
  let r = await browserPut(seed);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const sync = await realFetch(`${base}/api/companion/v1/clients/sync`, {
    method: "POST",
    headers: { cookie: browserCookie, "content-type": "application/json" },
    body: JSON.stringify({ clients: [
      { clientId: "test-detailer", projectId: P1.id, name: P1.name, domain: "test-detailer.invalid", gscProperty: P1.gscProperty, rules: { brandTerms: ["test detailer"] } },
      { clientId: "second-test-shop", projectId: P2.id, name: P2.name, domain: "second-test-shop.invalid" },
    ] }),
  });
  assert.equal(sync.status, 200, await sync.text());

  await connectMcp();
  const tools = (await client.listTools()).tools;
  log(`MCP server: ${tools.length} tools`);

  // 0. Project resolution: by name, by domain in any spelling, by id; unknown refused.
  log("\n0. Project resolution");
  for (const q of ["Test Detailer", "https://www.test-detailer.invalid/", "test-detailer.invalid", "p-test-1"]) {
    const w = await call("list_work_items", { project: q });
    assert.equal(w.project.id, P1.id, `"${q}" resolves to Test Detailer`);
  }
  assert.equal((await call("list_work_items", { project: "second-test-shop.invalid" })).project.id, P2.id, "a client field with https://www. still resolves");
  await call("list_work_items", { project: "nobody.example" }, { expectError: true });
  log("  ok: name, domain (any spelling) and id resolve; unknown is refused");

  // 1. Work item: dry run, create, idempotent re-create, update, complete, soft-drop.
  log("\n1. Work item lifecycle");
  const dry = await call("create_work_item", { project: "test-detailer.invalid", kind: "title-meta", subjectValue: "https://test-detailer.invalid/ceramic-coating/", title: "Rewrite ceramic title", dedupeKey: "title:/ceramic", evidence: "SEO-Main/clients/test/audit.md", dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.wrote, false);
  assert.match(dry.summary, /^Would /, "a dry run says what it would do");
  const dryUpdate = await call("set_project_domain", { project: P1.id, domain: "test-detailer.invalid", dryRun: true });
  assert.match(dryUpdate.summary, /^Would /, "update summaries on a dry run say Would, too");
  assert.equal(dry.changes[0].before, null);
  assert.equal((await browserGet()).data.workItem.length, 0, "dry run wrote nothing");
  // Warm the whole-vault cache BEFORE the write, so the freshness check below means something.
  assert.equal((await call("work_plan", { project: P1.id })).openTotal, 0);
  const created = await call("create_work_item", { project: "test-detailer.invalid", kind: "title-meta", subjectValue: "https://test-detailer.invalid/ceramic-coating/", title: "Rewrite ceramic title", dedupeKey: "title:/ceramic", evidence: "SEO-Main/clients/test/audit.md", priority: "high" });
  const wid = created.item.id;
  assert.equal(created.changes[0].status, "inserted");
  assert.equal(created.changes[0].after.createdBy, "claude");
  assert.equal(created.changes[0].after.evidence, "SEO-Main/clients/test/audit.md");
  // work_plan reads the table, not the 5-minute cached copy: the item just added is there at once (2026-10-09).
  assert.equal((await call("work_plan", { project: P1.id })).openTotal, 1, "work_plan sees a new item straight away");
  const again = await call("create_work_item", { project: "Test Detailer", kind: "title-meta", title: "Different words", dedupeKey: "title:/ceramic" });
  assert.equal(again.item.id, wid, "same dedupeKey returns the same item");
  assert.equal(again.changes[0].status, "exists");
  assert.equal((await browserGet()).data.workItem.length, 1, "no duplicate");
  const upd = await call("update_work_item", { id: wid, status: "doing", notes: "drafted" });
  assert.equal(upd.changes[0].before.status, "planned");
  assert.equal(upd.changes[0].after.status, "doing");
  const done = await call("complete_work_item", { id: wid, doneOn: "2026-09-25", observed: "CTR up next week?" });
  assert.equal(done.item.status, "done");
  assert.equal(done.item.doneOn, "2026-09-25");
  const reopened = await call("update_work_item", { id: wid, status: "planned" });
  assert.equal(reopened.item.doneOn, null, "moving off done clears doneOn");
  const dropped = await call("update_work_item", { id: wid, status: "dropped" });
  assert.equal(dropped.item.status, "dropped");
  assert.equal((await browserGet()).data.workItem.length, 1, "soft-dropped, still stored");
  await call("create_work_item", { project: P1.id, kind: "disavow" }, { expectError: true });
  const listed = await call("list_work_items", { project: P1.id, status: "dropped" });
  assert.equal(listed.total, 1);
  log("  ok: dryRun, create, idempotent, update, complete (doneOn), reopen clears doneOn, soft-drop, disavow refused");

  // 2. Issue: create, idempotent, verify, link to a work item, summary.
  log("\n2. Issue register");
  const issue = await call("create_issue", { project: P1.id, title: "Ceramic page title missing city", category: "on-page", severity: "high", url: "https://test-detailer.invalid/ceramic-coating/", evidence: "title is 'Ceramic Coating'", evidencePath: "SEO-Main/clients/test/audit.md#L12", sourceTool: "linkmap", dedupeKey: "title-no-city:/ceramic-coating" });
  assert.equal(issue.issue.status, "open");
  const issueAgain = await call("create_issue", { project: P1.id, title: "dup", category: "on-page", severity: "low", dedupeKey: "title-no-city:/ceramic-coating" });
  assert.equal(issueAgain.issue.id, issue.issue.id);
  assert.equal(issueAgain.issue.severity, "high", "the existing issue is returned untouched");
  const verified = await call("verify_issue", { id: issue.issue.id, verifiedHow: "live curl 200, <title> checked" });
  assert.equal(verified.issue.status, "verified");
  assert.ok(verified.issue.lastVerifiedAt);
  const fix = await call("create_work_item", { project: P1.id, kind: "title-meta", title: "Add city to ceramic title", dedupeKey: "fix:title-no-city" });
  await call("link_issue_to_work_item", { issueId: issue.issue.id, workItemId: fix.item.id });
  const issues = await call("list_issues", { project: P1.id });
  assert.deepEqual(issues.rows[0].linkedWorkItemIds, [fix.item.id]);
  await call("bulk_create_issues", { project: P2.id, issues: [
    { title: "No LocalBusiness schema", category: "schema", severity: "critical", dedupeKey: "schema:lb" },
    { title: "Thin location page", category: "content", severity: "medium", dedupeKey: "thin:/loc" },
  ] });
  const fleetIssues = await call("issue_summary", {});
  assert.equal(fleetIssues.clients[0].project.id, P2.id, "the fleet rollup puts the client with a critical first");
  assert.equal(fleetIssues.fleet.open, 3);
  log("  ok: create, idempotent, verify (lastVerifiedAt + verifiedHow), linked to its work item, fleet rollup");

  // 3. Playbook applied to a month for two projects, idempotently; grid.
  log("\n3. Playbook across two clients");
  const pb = await call("create_playbook", { name: "Monthly basics", steps: [{ kind: "monthly-report", priority: "high" }, { kind: "gmb-post" }] });
  const applied = await call("apply_playbook", { playbook: "Monthly basics", month: PLAYBOOK_MONTH, projects: [P1.id, "second-test-shop.invalid"] });
  assert.match(applied.summary, /Created 4 work item/);
  const reapplied = await call("apply_playbook", { playbook: pb.playbook.id, month: PLAYBOOK_MONTH, projects: "all" });
  assert.match(reapplied.summary, /Created 0 work item/, "re-applying creates nothing");
  const gridItem = (await browserGet()).data.workItem.find((w) => w.playbookId === pb.playbook.id && w.projectId === P2.id && w.kind === "monthly-report");
  await call("complete_work_item", { id: gridItem.id });
  const grid = await call("campaign_grid", { playbook: "Monthly basics", month: PLAYBOOK_MONTH });
  const g2 = grid.rows.find((x) => x.projectId === P2.id);
  assert.equal(g2.cells["Monthly SEO report"], "done");
  assert.equal(grid.rows.find((x) => x.projectId === P1.id).cells["Monthly SEO report"], "planned");
  const upb = await call("update_playbook", { playbook: pb.playbook.id, retireSteps: ["gmb-post"] });
  assert.equal(upb.playbook.steps.length, 1);
  const revived = await call("update_playbook", { playbook: pb.playbook.id, addSteps: [{ kind: "gmb-post" }] });
  assert.equal(revived.playbook.steps.find((s) => s.kind === "gmb-post").key, pb.playbook.steps.find((s) => s.kind === "gmb-post").key, "re-adding revives the same step key");
  log("  ok: 4 items for 2 clients, re-apply idempotent, grid shows done vs planned, retire/revive keeps the key");

  // 4. Annotation shows up in gsc_history (and rank_history), lined up with the cliff.
  log("\n4. Annotation in gsc_history");
  await call("add_annotation", { project: "test-detailer.invalid", date: "2026-05-19", label: "Site rebuild went live", kind: "launch", evidence: "SEO-Main/clients/test/timeline.md" });
  const again2 = await call("add_annotation", { project: "test-detailer.invalid", date: "2026-05-19", label: "site rebuild went live", kind: "launch" });
  assert.match(again2.summary, /Added 0/, "the same event is not logged twice");
  const hist = await call("gsc_history", { project: "test-detailer.invalid", start: "2026-05-15", end: "2026-05-25" });
  assert.equal(hist.annotations.length, 1);
  assert.equal(hist.annotations[0].label, "Site rebuild went live");
  const before = hist.days.find((d) => d.date === "2026-05-18");
  const after = hist.days.find((d) => d.date === "2026-05-19");
  assert.ok(before.clicks > after.clicks, "the cliff is on the annotated day");
  log(`  ok: gsc_history returns the annotation; clicks ${before.clicks} → ${after.clicks} on 2026-05-19`);

  // 5. Tracked keyword, target page, rank history with URL swap + cannibalization.
  log("\n5. Rank tracker");
  const tk = await call("add_tracked_keyword", { project: P1.id, keyword: "Ceramic Coating Test City", targetPage: "https://test-detailer.invalid/ceramic-coating/", location: "Test City, FL", device: "mobile", priority: "high", tags: ["money"] });
  assert.equal(tk.keyword.keyword, "ceramic coating test city");
  assert.equal((await call("add_tracked_keyword", { project: P1.id, keyword: "ceramic coating test city" })).changes[0].status, "exists");
  const rh = await call("rank_history", { project: P1.id, keyword: "ceramic coating test city", start: "2026-05-15", end: "2026-05-25" });
  assert.ok(rh.points.every((p) => p.source && p.location && "fetchedAt" in p), "every point carries source, location, fetchedAt");
  assert.equal(rh.urlSwaps.length, 1);
  assert.equal(rh.urlSwaps[0].date, "2026-05-19");
  assert.equal(rh.cannibalization, true);
  assert.equal(rh.annotations.length, 1);
  assert.equal(rh.rankingUrl, "https://test-detailer.invalid/ceramic-coating/", "the page with most impressions over the range (4 days at 1,000 beat 7 at 200)");
  assert.equal(rh.daysRankingUrlWasNotTarget, 7, "the blog post was the top page on each of the 7 days after the swap");
  assert.ok(rh.byUrl.some((u) => u.isTarget), "the target page is listed with its own position");
  const serpPlan = await call("run_serp_check", { project: P1.id });
  assert.equal(serpPlan.dryRun, true, "without confirm nothing runs");
  assert.equal(serpPlan.plan.checks, 1);
  assert.equal(serpPlan.plan.groups[0].location, "Test City,Florida,United States");
  assert.equal(serpPlan.plan.groups[0].device, "mobile");
  assert.ok(serpPlan.plan.estimatedCostUsd > 0);
  assert.equal(serpPlan.plan.depth, 100, "reads the top 100 by default");
  assert.equal(serpPlan.plan.costPerKeywordUsd, 0.006, "DataForSEO bills per 10 results: 10 × $0.0006");
  const shallow = await call("run_serp_check", { project: P1.id, depth: 10 });
  assert.equal(shallow.plan.costPerKeywordUsd, 0.0006);
  assert.match(serpPlan.summary, /^Would run 1 SERP check\(s\) reading the top 100/);

  // Game Plan: archive (the app's Remove) and bring back, never deleted.
  const gp = await call("create_game_plan_item", { project: P1.id, kind: "keyword", value: "ceramic coating test city", targetPage: "https://test-detailer.invalid/ceramic-coating/" });
  const gpDry = await call("update_game_plan_item", { id: gp.item.id, archive: true, dryRun: true });
  assert.match(gpDry.summary, /^Would archive/);
  assert.equal((await call("game_plan", { project: P1.id })).items.length, 1, "a dry run archives nothing");
  const gpArch = await call("update_game_plan_item", { id: gp.item.id, archive: true });
  assert.equal(gpArch.item.archived, true);
  assert.equal((await call("game_plan", { project: P1.id })).items.length, 0, "archived items leave the Game Plan");
  assert.equal((await call("game_plan", { project: P1.id })).archivedHidden, 1, "…and says how many it hid");
  assert.equal((await call("game_plan", { project: P1.id, includeArchived: true })).items[0].archived, true, "…and are still there when asked for");
  const gpBack = await call("update_game_plan_item", { id: gp.item.id, archive: false });
  assert.match(gpBack.summary, /restored/);
  assert.equal((await call("game_plan", { project: P1.id })).items.length, 1);
  const movers = await call("rank_movers", { project: P1.id, start: "2026-05-19", end: "2026-05-28", compareStart: "2026-05-10", compareEnd: "2026-05-18" });
  assert.equal(movers.losses[0].keyword, "ceramic coating test city");
  assert.equal(movers.top3.left[0].keyword, "ceramic coating test city");
  const cr = await call("cannibalisation_report", { project: P1.id, start: "2026-05-10", end: "2026-05-28" });
  const crk = cr.keywords.find((k) => k.keyword === "ceramic coating test city");
  assert.ok(crk, "the keyword two pages trade places for is reported");
  assert.equal(crk.pages.length, 2);
  assert.equal(crk.targetPage, "https://test-detailer.invalid/ceramic-coating/");
  assert.equal(crk.issueDedupeKey, "cannibal:ceramic coating test city");
  const crd = await call("cannibalisation_report", { project: P1.id, start: "2026-05-10", end: "2026-05-28", keyword: "Ceramic Coating Test City" });
  assert.equal(crd.cannibalised, true);
  assert.equal(crd.dailyTopPageChanges, 1, "the one swap, on 2026-05-19");
  assert.ok(cr.pairs.length >= 1);
  log(`  ok: tracked, idempotent; URL swap on ${rh.urlSwaps[0].date}; ranking URL ≠ target flagged; movers shows it leaving the top 3`);

  // 6. Link plan item + verified placement (and a nofollow one marked lost).
  log("\n6. Link plan and placement check");
  await call("set_link_budget", { project: P1.id, month: PLAYBOOK_MONTH, amount: 500 });
  const lp = await call("create_link_plan_item", { pointsTo: "website", project: P1.id, month: PLAYBOOK_MONTH, targetPage: "https://test-detailer.invalid/ceramic-coating/", anchorType: "partial", anchorText: "ceramic coating in Test City", vendor: "goodblog.example", status: "ordered", createWorkItem: true, dedupeKey: "oct-goodblog" });
  assert.equal(lp.item.price, 150, "price defaults to the vendor's");
  // Round 8: a site that isn't in the Marketplace (a link-gap site) is planned by its domain, like the app; nonsense is refused.
  const gapSite = await call("create_link_plan_item", { pointsTo: "website", project: P1.id, month: PLAYBOOK_MONTH, targetPage: "https://test-detailer.invalid/ceramic-coating/", anchorType: "branded", vendor: "https://www.ZZ-Not-A-Real-Vendor-123.com/", dryRun: true });
  assert.equal(gapSite.wrote, false);
  assert.equal(gapSite.item.vendor, "zz-not-a-real-vendor-123.com", "kept as the site's domain");
  assert.match(gapSite.notes[0], /not in the Link Marketplace/);
  await assert.rejects(call("create_link_plan_item", { pointsTo: "website", project: P1.id, month: PLAYBOOK_MONTH, targetPage: "https://test-detailer.invalid/", anchorType: "branded", vendor: "not a site" }), /neither a vendor/);
  const moved = await call("update_link_plan_item", { id: lp.item.id, vendor: "other-site.example", dryRun: true });
  assert.equal(moved.item.vendor, "other-site.example", "the vendor can be changed");
  assert.ok(lp.item.workItemId);
  const plan = await call("link_plan", { project: P1.id, month: PLAYBOOK_MONTH });
  assert.equal(plan.months[0].committed, 150);
  assert.equal(plan.months[0].remaining, 350);
  const vp = await call("verify_link_placement", { liveUrl: `${fixtureBase}/guest-post`, planItemId: lp.item.id });
  assert.equal(vp.check.found, true);
  assert.equal(vp.check.rel, "dofollow");
  assert.equal(vp.check.anchor, "ceramic coating in Test City");
  assert.equal(vp.check.anchorMatch, "exact");
  assert.equal(vp.check.pointsToTarget, true);
  assert.equal(vp.item.status, "verified");
  // The live version: the page's link context and a snapshot in the file store (round 7, session D).
  const rlvDry = await call("record_live_version", { planItemId: lp.item.id, dryRun: true });
  assert.match(rlvDry.summary, /^Would record/);
  assert.equal(fakeR2.objects.size, 0, "a dry run stores no snapshot");
  const rlv = await call("record_live_version", { planItemId: lp.item.id, evidence: "mcp_write_check", dedupeKey: "first" });
  assert.match(rlv.summary, /^Recorded the live version: the page links to the target page, dofollow/);
  assert.match(rlv.summary, /No Sent version to compare with/);
  assert.equal(rlv.version.linkContext.anchor, "ceramic coating in Test City");
  assert.equal(rlv.version.linkContext.sentence, "Read ceramic coating in Test City today.");
  assert.equal(rlv.version.linkContext.rel, "dofollow");
  assert.equal(rlv.version.links, 1);
  assert.equal(rlv.version.snapshot.size, [...fakeR2.objects.values()][0].body.length, "the gzipped page is in the file store");
  assert.match(rlv.snapshotLink.url, /X-Amz-Signature/, "a short-lived link, never the bytes");
  assert.equal((await call("record_live_version", { planItemId: lp.item.id, dedupeKey: "first" })).changes.find((c) => c.table === "placementVersion").status, "exists", "the same dedupeKey adds nothing");
  assert.equal(fakeR2.objects.size, 1, "the same page is stored once");
  assert.equal(rlv.indexed.status, "not-checked", "asked at verification; the server's monitor is off here, so it says so");
  // A full or missing file store must not lose the version: saved without the snapshot.
  fakeR2.faults.failWhen = () => true;
  const noSnap = await call("record_live_version", { planItemId: lp.item.id, dedupeKey: "no-store" });
  fakeR2.faults.failWhen = null;
  assert.match(noSnap.summary, /^Recorded the live version/);
  assert.match(noSnap.summary, /No snapshot stored/);
  assert.equal(noSnap.version.snapshot, null);
  assert.equal(noSnap.version.linkContext.anchor, "ceramic coating in Test City", "the link context is still kept");
  // An ordered link that record_live_version finds live gets its live date and the "link live" annotation, once.
  const ordered = await call("create_link_plan_item", { pointsTo: "website", project: P1.id, month: PLAYBOOK_MONTH, targetPage: "https://test-detailer.invalid/ceramic-coating/", anchorType: "partial", anchorText: "ceramic coating in Test City", status: "ordered", liveUrl: `${fixtureBase}/guest-post`, dedupeKey: "rlv-live-date" });
  const liveRun = await call("record_live_version", { planItemId: ordered.item.id, dedupeKey: "live-1" });
  assert.equal(liveRun.item.status, "verified");
  const linkAnn = async () => (await call("list_annotations", { project: P1.id, kind: "links" })).annotations.filter((a) => a.evidence === `${fixtureBase}/guest-post` && a.label.startsWith("Link live:"));
  assert.equal((await linkAnn()).length >= 1, true, "the link-live annotation is on the timeline");
  assert.ok((await linkAnn()).some((a) => a.date === new Date().toISOString().slice(0, 10) && a.createdBy === "claude"), "dated the day it was found live");
  const annBefore = (await linkAnn()).length;
  await call("record_live_version", { planItemId: ordered.item.id, dedupeKey: "live-2" });
  assert.equal((await linkAnn()).length, annBefore, "written once");
  await call("update_link_plan_item", { id: ordered.item.id, status: "cancelled" }); // out of the way of the totals below
  const apc = await call("anchor_plan_check", { project: P1.id, targetPage: "https://test-detailer.invalid/ceramic-coating/" });
  assert.deepEqual(apc.planned.map((i) => i.id), [lp.item.id], "a verified plan item still counts until a backlink import picks it up");
  const wrong = await call("create_link_plan_item", { pointsTo: "website", project: P1.id, month: PLAYBOOK_MONTH, targetPage: "https://test-detailer.invalid/paint-protection-film/", anchorType: "partial", anchorText: "paint protection film in Test City", status: "live", liveUrl: `${fixtureBase}/homepage-link` });
  const vw = await call("verify_link_placement", { liveUrl: `${fixtureBase}/homepage-link`, planItemId: wrong.item.id });
  assert.equal(vw.item.status, "wrong-target", "a homepage link is not the paid placement for another page");
  assert.equal(vw.check.anchorMatch, "different");
  assert.ok(!vw.check.linkUrl.includes("&amp;"), "entities are decoded in the stored link");
  assert.match(vw.summary, /^Marked wrong-target/);
  const lp2 = await call("create_link_plan_item", { pointsTo: "website", project: P1.id, month: PLAYBOOK_MONTH, targetPage: "https://test-detailer.invalid/", anchorType: "branded", status: "live", liveUrl: `${fixtureBase}/nofollow` });
  const vp2 = await call("verify_link_placement", { liveUrl: `${fixtureBase}/nofollow`, planItemId: lp2.item.id });
  assert.equal(vp2.check.rel, "ugc");
  assert.equal(vp2.item.status, "lost", "a link that is not dofollow is marked lost");
  const vendors = await call("list_vendors", { tag: "ceramic coating" });
  assert.deepEqual(vendors.rows.map((v) => v.domain), ["goodblog.example"], "rejected vendors hidden");
  await call("update_vendor_status", { vendor: "goodblog.example", status: "purchased", note: "Oct guest post for Test Detailer" });
  const vd = await call("vendor_detail", { vendor: "goodblog.example" });
  assert.equal(vd.status, "purchased");
  assert.equal(vd.linkPlanItems.length, 1);
  assert.equal(vd.dr, 45);
  log("  ok: budget, planned link (vendor price, work item), verified dofollow placement, nofollow → lost, vendor status");

  // Links to a page: exact, through a redirect, Google's count, and the plan.
  const ltp = await call("links_to_page", { project: P1.id, page: "/ceramic-coating/" });
  assert.equal(ltp.page, "test-detailer.invalid/ceramic-coating", "a path is read on the client's own domain");
  assert.equal(ltp.summary.links, 3, "two to the page, one to its old URL; not the window-tint link");
  assert.equal(ltp.summary.viaRedirect, 1);
  assert.equal(ltp.links.find((l) => l.reaches === "redirect").via, "test-detailer.invalid/coating.html");
  assert.equal(ltp.summary.referringDomains, 3);
  assert.equal(ltp.summary.gscIncomingLinks, 9, "Search Console's Top target pages count");
  assert.equal(ltp.domains[0].domain, "news-one.example", "highest DR first among equals");
  assert.ok(ltp.planned.some((i) => i.id === lp.item.id && i.status === "verified"), "the Link Plan item bought for this page is listed");
  assert.ok(ltp.anchorMix.branded && ltp.anchorMix.branded.links === 1, "the brand-name anchor reads as branded");
  const blogTwo = ltp.domains.find((d) => d.domain === "blog-two.example");
  assert.equal(blogTwo.bestDr, 45, "DR the export lacked comes from the app's metrics cache");
  assert.equal(ltp.domains.find((d) => d.domain === "old-three.example").bestDr, 20, "an exported DR is never overwritten by the cache");
  assert.deepEqual(ltp.domains.map((d) => d.domain), ["news-one.example", "blog-two.example", "old-three.example"], "so the order matches the app's");
  const bl = await call("list_backlinks", { project: P1.id, target: "ceramic-coating" });
  const blogTwoLink = bl.links.find((l) => l.domain === "blog-two.example");
  assert.equal(blogTwoLink.domainRating, 45);
  assert.equal(blogTwoLink.domainRatingFrom, "ahrefs check");
  const rd = await call("refdomain_summary", { project: P1.id });
  assert.equal(rd.domains.find((d) => d.domainKey === "blog-two.example").bestDomainRating, 45, "and the domain rollup too");
  const ltpNone = await call("links_to_page", { project: P1.id, page: "https://test-detailer.invalid/nothing-here/" });
  assert.equal(ltpNone.summary.links, 0);
  assert.match(ltpNone.note, /No imported export/);
  assert.match(await call("links_to_page", { project: P1.id, page: "javascript:alert(1)" }, { expectError: true }), /Cannot read/);
  log("  ok: links_to_page finds the page's links (exact and via redirect), Google's count and the plan items");

  // 7. A stale-base write is refused and retried, and a concurrent browser edit survives.
  log("\n7. Stale-base write vs a concurrent browser save");
  let injected = false;
  globalThis.fetch = async (url, init = {}) => {
    if (!injected && String(url).endsWith("/__vault/patch")) {
      injected = true;
      // The browser saves between Claude's read and Claude's write: it renames
      // Test Detailer and edits a work item's notes.
      const snap = await browserGet();
      const data = snap.data;
      data.project = data.project.map((p) => (p.id === P1.id ? { ...p, name: "Test Detailer (renamed in browser)", updatedAt: Date.now() } : p));
      data.workItem = data.workItem.map((w) => (w.id === fix.item.id ? { ...w, notes: "operator note typed in the browser", updatedAt: Date.now() } : w));
      const put = await browserPut(data, snap.mtimeMs);
      assert.equal(put.status, 200, JSON.stringify(put.body));
    }
    return realFetch(url, init);
  };
  const stale = await call("create_issue", { project: P1.id, title: "Blog post outranks the service page", category: "duplication", severity: "high", dedupeKey: "cannibal:ceramic" });
  globalThis.fetch = realFetch;
  assert.equal(stale.conflictsRetried, 1, "the first patch met 412 stale-base and was recomputed");
  assert.equal(stale.wrote, true);
  const final = (await browserGet()).data;
  assert.equal(final.project.find((p) => p.id === P1.id).name, "Test Detailer (renamed in browser)", "the browser's rename survived");
  assert.equal(final.workItem.find((w) => w.id === fix.item.id).notes, "operator note typed in the browser", "the browser's note survived");
  assert.ok(final.issue.some((i) => i.dedupeKey === "cannibal:ceramic"), "and Claude's issue landed");
  log("  ok: 412 stale-base → re-read → re-applied → 200; the browser's concurrent edits are intact");

  // A tool that edits a row it read must not change what the next read sees.
  const { readTables } = await import("../mcp/vaultWrite.mjs");
  const first = await readTables(["issue"]);
  first.tables.issue[0].title = "edited in place, never written";
  const reread = await readTables(["issue"]); // same vault version: served from the cache
  assert.equal(reread.mtimeMs, first.mtimeMs);
  assert.notEqual(reread.tables.issue[0].title, "edited in place, never written", "the cache hands out copies");
  log("  ok: cached tables are copies; an unsaved in-place edit does not leak into the next read");

  // 8. The raw route refuses a stale base outright (what the retry is protecting against).
  const meta = await (await realFetch(`${base}/__vault/meta`, { headers: { cookie: browserCookie } })).json();
  const raw = await realFetch(`${base}/__vault/patch`, {
    method: "POST",
    headers: { cookie: browserCookie, "content-type": "application/json", "x-vault-base-mtime": String(meta.mtimeMs - 10_000) },
    body: JSON.stringify({ ops: [{ op: "put", table: "issue", keyPath: "id", row: { id: "x", projectId: P1.id } }] }),
  });
  assert.equal(raw.status, 412);
  log("  ok: a patch on a stale base is refused by the server (412 stale-base)");

  // 9. Reads: fleet overview, site data, quarantine, no disavow wording.
  log("\n9. Fleet overview and reads");
  const fleet = await call("fleet_overview", { end: "2026-05-28" });
  const f1 = fleet.rows.find((x) => x.projectId === P1.id);
  assert.equal(f1.issues.high, 2);
  assert.equal(f1.gsc.clicks > 0, true);
  assert.equal(fleet.rows[0].projectId, P2.id, "the client with a critical issue leads");
  await call("list_site_pages", { project: P1.id });
  await call("intake_answers", { project: P1.id });
  const backfill = await call("backfill_project_domains", { dryRun: true });
  assert.equal(backfill.changes.length, 2);

  // connect_gsc_property: without confirm it only previews; with Google not
  // connected (this test server has none) even a confirmed call is refused,
  // and the project is left exactly as it was.
  const propBefore = (await readTables(["project"])).tables.project.find((x) => x.id === P2.id)?.gscProperty ?? null;
  const preview = await call("connect_gsc_property", { project: P2.id, property: "sc-domain:p2-test.invalid" });
  assert.equal(preview.changed, false);
  assert.equal(preview.ok, false);
  assert.equal(preview.problem.code, "gsc-not-connected");
  assert.match(JSON.stringify(await call("connect_gsc_property", { project: P2.id, property: "sc-domain:p2-test.invalid", confirm: true }, { expectError: true })), /not connected/i);
  assert.equal((await readTables(["project"])).tables.project.find((x) => x.id === P2.id)?.gscProperty ?? null, propBefore, "nothing written");
  log("  ok: connect_gsc_property previews without confirm, and refuses while Google is not connected, writing nothing");

  // Google updates: the built-in list, a window, and adding one only from Google's own page.
  const gu = await call("list_google_updates", { start: "2026-04-01", end: "2026-04-30" });
  assert.deepEqual(gu.updates.map((u) => u.name), ["March 2026 core update"]);
  assert.ok((await call("list_google_updates")).total >= 18);
  assert.match(JSON.stringify(await call("add_google_update", { name: "October 2026 core update", date: "2026-10-07", sourceUrl: "https://searchengineland.com/x" }, { expectError: true })), /Google's own page/);
  const addGu = await call("add_google_update", { name: "October 2026 core update", date: "2026-10-07", sourceUrl: "https://status.search.google.com/incidents/test123", dryRun: true });
  assert.equal(addGu.dryRun, true);
  log("  ok: list_google_updates (built-in + window), add_google_update refuses a third-party source");

  // Acceptance 7: a link marked live on a date → an annotation, and placement_report's
  // 28-day before/after with the overlapping Google update listed.
  const a7 = await call("create_link_plan_item", { pointsTo: "website", project: P1.id, month: PLAYBOOK_MONTH, targetPage: "https://test-detailer.invalid/ceramic-coating/", anchorType: "branded", status: "ordered", price: 250, dedupeKey: "a7-link" });
  const a7id = a7.item.id;
  await call("update_link_plan_item", { id: a7id, status: "live", liveAt: "2026-05-19", liveUrl: "https://goodblog.example/a7" });
  const annRows = (await readTables(["annotation"])).tables.annotation.filter((x) => x.id === `ann|link-live|${a7id}`);
  assert.equal(annRows.length, 1, "annotation created");
  assert.equal(annRows[0].date, "2026-05-19");
  assert.equal(annRows[0].kind, "links");
  await call("update_link_plan_item", { id: a7id, status: "verified" });
  assert.equal((await readTables(["linkPlanItem"])).tables.linkPlanItem.find((x) => x.id === a7id).liveAt, "2026-05-19", "live date never moved");
  assert.equal((await readTables(["annotation"])).tables.annotation.filter((x) => x.id === `ann|link-live|${a7id}`).length, 1, "not added twice");
  // Costs: a card number is refused; a receipt number goes on.
  assert.match(JSON.stringify(await call("record_cost", { id: a7id, invoiceRef: "4111 1111 1111 1111" }, { expectError: true })), /card number/);
  await call("record_cost", { id: a7id, fees: 25, paidAt: "2026-05-18", invoiceRef: "INV-A7" });
  const rep = await call("placement_report", { project: P1.id, month: PLAYBOOK_MONTH });
  const r7 = rep.results.find((x) => x.item.id === a7id);
  assert.ok(r7, "the live link has a result");
  const w28 = r7.windows.find((w) => w.days === 28);
  assert.equal(w28.ready, true);
  assert.ok(w28.before.clicks > 0, "clicks before, from the lifetime store");
  assert.ok(r7.overlaps.googleUpdates.some((u) => u.name === "May 2026 core update"), "the overlapping Google update is listed");
  assert.equal(r7.label, "indicative-not-proof");
  assert.match(r7.labelText, /Indicative, not proof/);
  assert.ok(rep.spend.verifiedLinks >= 1);
  assert.match(rep.spend.committed, /\$/);
  log("  ok: acceptance 7 — live on a date → annotation (once, date kept), record_cost (no card numbers), placement_report 28-day before/after with the May 2026 core update listed, indicative not proof");
  // "Did it work?" (roadmap 3.5): a finished page item, read against the stored Search Console history.
  {
    const wr = await call("create_work_item", { project: P1.id, kind: "title-meta", subjectValue: "https://test-detailer.invalid/ceramic-coating/", title: "Rewrite the ceramic title (did-it-work test)", dedupeKey: "diw-1" });
    await call("complete_work_item", { id: wr.item.id, doneOn: "2026-05-19" });
    const open = await call("create_work_item", { project: P1.id, kind: "title-meta", subjectValue: "https://test-detailer.invalid/ceramic-coating/", title: "Still to do", dedupeKey: "diw-2" });
    const res = await call("work_results", { project: P1.id, kind: "title-meta" });
    assert.equal(res.searchConsole.connected, true);
    const r = res.results.find((x) => x.id === wr.item.id);
    assert.ok(r, "the finished item is read");
    assert.equal(r.subject.kind, "page");
    assert.equal(r.verdict, "declined", "the page lost its clicks when the ranking URL swapped on that day");
    assert.equal(r.windows.length, 3);
    assert.equal(r.windows[0].ready, true);
    assert.ok(r.windows[0].restOfSiteChange, "the rest of the site's move in the same days is beside it");
    assert.ok(!res.results.some((x) => x.id === open.item.id), "an item that isn't done has no result");
    assert.ok(r.overlaps.googleUpdates.some((u) => /May 2026 core update/.test(u.name)), "the May update is listed beside it");
    assert.equal(r.label, "indicative-not-proof");
    assert.equal(res.byKind, undefined, "audit fix #67: the kinds table is what_works, not work_results");
    const none = await call("work_results", { project: P2.id });
    assert.equal(none.searchConsole.connected, false, "no Search Console connection: nothing is read, and it says so");
    log("  ok: work_results — a finished page item judged against the site, with the May update beside it; unfinished items skipped; no Search Console, no result");
  }
  const kinds = await call("list_work_kinds");
  assert.ok(!JSON.stringify(kinds).toLowerCase().includes("disavow"), "no disavow anywhere in the kinds");
  log("  ok: fleet overview ranks by attention; domain backfill dry run; no disavow in outputs");

  // 10. Every Claude write is in the activity log, with its before and after.
  const act = await (await realFetch(`${base}/__vault/activity?project=${P1.id}&limit=500`, { headers: { cookie: browserCookie } })).json();
  assert.ok(act.entries.length > 10, "Claude's writes are logged");
  const wiLog = act.entries.filter((e) => e.table === "workItem" && e.key === wid);
  assert.ok(wiLog.some((e) => e.status === "inserted" && e.before === null && e.actor === "claude"), "the create is logged");
  assert.ok(wiLog.some((e) => e.status === "updated" && e.before?.status === "planned" && e.after?.status === "doing"), "an update carries before and after");
  assert.ok(!act.entries.some((e) => e.after?.name === "Test Detailer (renamed in browser)"), "browser saves are not in Claude's log");
  const la = await call("list_activity", { project: P1.id, limit: 200 });
  assert.ok(la.entries.some((e) => e.type === "playbook" && e.client === "all clients"), "playbooks are in every client's activity");
  const changedIssue = la.entries.find((e) => e.type === "work item" && e.action === "changed" && Array.isArray(e.changes) && e.changes.some((c) => c.startsWith("Status: planned → doing")));
  assert.ok(changedIssue, "changes read as words, e.g. Status: planned → doing");
  assert.equal(changedIssue.screen, "Work Plan");
  const laSince = await call("list_activity", { project: "all", since: "2999-01-01" });
  assert.equal(laSince.total, 0, "since filters");
  log("\n10. Activity log");
  log(`  ok: ${act.entries.length} entries for Test Detailer, creates and updates with before/after; browser saves excluded`);

  log(`\nAll MCP write checks passed (${tools.length} tools on the server).`);
}

try {
  await main();
} catch (e) {
  console.error("\nFAILED:", e?.stack || e);
  if (serverLog) console.error("\nserver log (tail):\n" + serverLog.slice(-3000));
  process.exitCode = 1;
} finally {
  child?.kill();
  fixture.close();
  await fakeR2.close();
  await client?.close().catch(() => {});
  fs.rmSync(stateDir, { recursive: true, force: true });
  setTimeout(() => process.exit(process.exitCode ?? 0), 100).unref();
}
void fromDay;
