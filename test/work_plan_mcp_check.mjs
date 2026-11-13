// "Did it work?" and the monthly plan draft (roadmap 3.4 and 3.5), end to end: a REAL server on a throwaway
// state directory with a throwaway Search Console store seeded relative to today (a page that lost clicks, a
// keyword at position 7, a keyword that ranks well and isn't clicked), a real MCP client. Nothing real is read.
// Run: node test/work_plan_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { UNLOCKED } from "./lib/unlocked.mjs";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { hashPassword } from "../server/auth.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PASSWORD = "work plan check";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-workplan-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const log = (...a) => console.log(...a);
const VERBOSE = !!process.env.VERBOSE;



// --- server, browser, MCP ----------------------------------------------------------
let child;
let serverLog = "";
async function startServer() {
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
      GOOGLE_OAUTH_CLIENT_ID: "",
      GOOGLE_OAUTH_CLIENT_SECRET: "",
      RANKLENS_GSC_INGEST: "0",
      RANKLENS_PLACEMENT_MONITOR: "0",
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
let cookie;
async function browserLogin() {
  const res = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: PASSWORD }), redirect: "manual" });
  cookie = res.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
}
const realFetch = globalThis.fetch;
async function browserPut(data) {
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  const r = await realFetch(`${base}/__vault/snapshot`, { method: "PUT", headers: { cookie, "content-type": "application/json", "content-encoding": "gzip", "x-vault-counts": JSON.stringify(counts) }, body: zlib.gzipSync(JSON.stringify(data)) });
  return { status: r.status, body: await r.json() };
}
async function vaultTable(name) {
  const r = await realFetch(`${base}/__vault/tables?names=${name}`, { headers: { cookie } });
  return (await r.json()).tables[name] ?? [];
}
async function rawPatch(ops) {
  const meta = await (await realFetch(`${base}/__vault/meta`, { headers: { cookie } })).json();
  const r = await realFetch(`${base}/__vault/patch`, { method: "POST", headers: { cookie, "content-type": "application/json", "x-vault-base-mtime": String(meta.mtimeMs) }, body: JSON.stringify({ ops }) });
  return { status: r.status, body: await r.json() };
}

let client;
async function connectMcp() {
  process.env.RANKLENS_URL = base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const pr = await import("../mcp/tools/pr.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "pr-check", version: "1" });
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
  if (VERBOSE) log(`\n→ ${name} ${JSON.stringify(args).slice(0, 300)}\n${text.slice(0, 2500)}`);
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 400)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return body;
}

const P = { id: "p-plan", name: "Plan Test Detailer", reportingClassification: {status:"seo",source:"isolated test"}, client: "https://plan-test.invalid/", gscProperty: "sc-domain:plan-test.invalid", createdAt: 1, updatedAt: 1, ...UNLOCKED };
const P2 = { id: "p-nosc", name: "No Search Console Co", reportingClassification: {status:"seo",source:"isolated test"}, client: "https://nosc.invalid/", createdAt: 1, updatedAt: 1, ...UNLOCKED };
const EXTRA = Array.from({ length: 38 }, (_, i) => ({
  id: `p-extra-${i + 1}`,
  // Duplicate one client name to make sure batch files never overwrite each other.
  name: i === 0 ? P.name : `Fleet Client ${i + 1}`,
  client: `https://fleet-${i + 1}.invalid/`,
  reportingClassification: {status:"seo",source:"isolated test"},
  // Mirror the real fleet's 23 connected clients (including P); the rest have
  // no property and should still get a useful non-GSC report.
  ...(i < 22 ? { gscProperty: `sc-domain:fleet-${i + 1}.invalid` } : {}),
  createdAt: i + 2,
  updatedAt: i + 2,
}));
const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);
const TODAY = iso(Date.now());
const ago = (n) => iso(Date.now() - n * DAY);

// Search Console days, relative to today: 70 days, the last 28 settled ones against the 28 before.
async function seedGsc() {
  const { openGscStore, toDay } = await import("../server/gscStore.mjs");
  const { earliestAvailableDay, FINAL_AFTER_DAYS } = await import("../server/gscIngest.mjs");
  // The whole 16-month history marked fetched (days outside the test's window hold nothing), as a finished
  // download leaves it: numbers are read only from a complete, synced history (lib/gsc/coverage.ts).
  const HISTORY_FROM = earliestAvailableDay();
  const HISTORY_TO = Math.floor(Date.now() / 86_400_000) - FINAL_AFTER_DAYS - 1;
  fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
  const o = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
  assert.ok(o.ok, o.reason);
  const store = o.store;
  const from = toDay(ago(75));
  const to = toDay(ago(3));
  const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
  const recent = toDay(ago(30)); // the last ~28 settled days start here
  const home = "https://plan-test.invalid/";
  const dying = "https://plan-test.invalid/ceramic-coating/";
  const rising = "https://plan-test.invalid/ppf/";
  for (let d = from; d <= to; d++) {
    const now = d >= recent;
    rows.total.push({ day: d, keys: [], clicks: now ? 60 : 90, impressions: now ? 2400 : 2600, position: 6 });
    rows.page.push({ day: d, keys: [dying], clicks: now ? 10 : 40, impressions: 600, position: now ? 6 : 4 });
    rows.page.push({ day: d, keys: [rising], clicks: 20, impressions: 700, position: 7 });
    rows.page.push({ day: d, keys: [home], clicks: 30, impressions: 900, position: 3 });
    // striking distance: "ppf naples" at 7 on /ppf/; a good ranking nobody clicks: "window tint" at 3 on the home page
    rows.query.push({ day: d, keys: ["ppf naples"], clicks: 3, impressions: 60, position: 7 });
    rows.queryPage.push({ day: d, keys: ["ppf naples", rising], clicks: 3, impressions: 60, position: 7 });
    rows.query.push({ day: d, keys: ["window tint"], clicks: 1, impressions: 60, position: 3 });
    rows.queryPage.push({ day: d, keys: ["window tint", home], clicks: 1, impressions: 60, position: 3 });
    rows.query.push({ day: d, keys: ["plan test detailer"], clicks: 25, impressions: 120, position: 1 });
    rows.queryPage.push({ day: d, keys: ["plan test detailer", home], clicks: 25, impressions: 120, position: 1 });
  }
  store.replaceDays("sc-domain:plan-test.invalid", Math.min(from, HISTORY_FROM), Math.max(to, HISTORY_TO), rows, () => true);
  store.setTracked("sc-domain:plan-test.invalid", true);
  for (const p of EXTRA.filter((x) => x.gscProperty)) {
    const oldHost = "plan-test.invalid";
    const newHost = new URL(p.client).hostname;
    const withHost = (entry) => ({ ...entry, keys: entry.keys.map((key) => typeof key === "string" ? key.replace(oldHost, newHost) : key) });
    store.replaceDays(p.gscProperty, Math.min(from, HISTORY_FROM), Math.max(to, HISTORY_TO), {
      ...rows,
      page: rows.page.map(withHost),
      queryPage: rows.queryPage.map(withHost),
    }, () => true);
    // Connected clients are synced in the background (gscAutoSync): tracked, as live.
    store.setTracked(p.gscProperty, true);
  }
  store.close();
}

async function main() {
  await seedGsc();
  await startServer();
  await browserLogin();
  const seeded = await browserPut({
    project: [P, P2, ...EXTRA], workItem: [], annotation: [], linkPlanItem: [], prRelease: [], syndication: [], playbook: [], gamePlanItem: [], trackedKeyword: [], linkVendor: [], linkBudget: [], googleUpdate: [],
    issue: [
      { id: "iss|p-plan|h1", projectId: P.id, title: "Homepage has two H1s", category: "headings", severity: "high", url: "https://plan-test.invalid/", sourceTool: "manual", status: "open", firstSeen: "2026-09-01", linkedWorkItemIds: [], createdAt: 1, updatedAt: 1 },
    ],
    "~tombstones": [],
  });
  assert.equal(seeded.status, 200, JSON.stringify(seeded.body));
  const registryClients = [P, ...EXTRA.filter((p) => p.gscProperty)].map((p) => ({
    clientId: p.id === P.id ? "plan-test" : p.id,
    projectId: p.id,
    name: p.name,
    domain: new URL(p.client).hostname,
    gscProperty: p.gscProperty,
    rules: { brandTerms: p.id === P.id ? ["plan test detailer"] : [] },
  }));
  const sync = await realFetch(`${base}/api/companion/v1/clients/sync`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ clients: registryClients }) });
  assert.equal(sync.status, 200, await sync.text());
  await connectMcp();
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ["draft_monthly_plan", "work_results", "bulk_create_work_items"]) assert.ok(tools.includes(t), t);

  // --- the draft ------------------------------------------------------------------------
  const draft = await call("draft_monthly_plan", { project: P.id, month: "2026-12" });
  log(`  ${draft.drafts.length} drafts: ${draft.drafts.map((d) => d.title).join(" | ")}`);
  assert.equal(draft.searchConsole.connected, true);
  assert.equal(draft.diagnosticIdeasCount, draft.diagnosticIdeas.length);
  const by = (sig) => draft.diagnosticIdeas.filter((d) => d.signal === sig);
  const refresh = by("page-decline")[0];
  assert.ok(refresh, "the page that lost clicks");
  assert.equal(refresh.title, "Refresh /ceramic-coating/");
  assert.match(refresh.reason, /Clicks down 75% \(1\d{3} → 2\d{2}\)|Clicks down 7\d(\.\d)?%/);
  assert.equal(refresh.priority, "high");
  const strike = by("striking-distance").find((d) => /ppf/.test(d.title));
  assert.ok(strike, "ppf naples at position 7 on /ppf/");
  assert.equal(strike.subjectValue, "https://plan-test.invalid/ppf/");
  assert.ok(!by("striking-distance").some((d) => /plan test detailer/.test(d.reason)), "the brand search is left out");
  const ctr = by("low-ctr")[0];
  assert.ok(ctr, "window tint ranks at 3 and gets 1.7% clicks");
  assert.equal(ctr.kind, "title-meta");
  const issue = by("issue")[0];
  assert.equal(issue.title, "Fix: Homepage has two H1s");
  assert.equal(issue.kind, "headings");
  assert.equal(by("recurring").length, 1);
  assert.deepEqual(draft.drafts, [], "Package not set creates no package proposals");
  assert.equal(((await vaultTable("workItem")) || []).length, 0, "the draft wrote nothing");
  log("  ok: draft_monthly_plan — page decline, striking distance (brand left out), low CTR, open issue, monthly report; nothing written");

  // --- approve some: they become planned items, once ------------------------------------------
  const chosen = [refresh, strike].map((d) => ({project:P.id,kind:d.kind,title:d.title,subjectKind:d.subjectKind,subjectValue:d.subjectValue,plannedFor:d.plannedFor,priority:d.priority,notes:d.reason,evidence:d.evidence,dedupeKey:d.dedupeKey}));
  const dry = await call("bulk_create_work_items", { items: chosen, dryRun: true });
  assert.equal(dry.wrote, false);
  const made = await call("bulk_create_work_items", { items: chosen });
  assert.equal(made.items.length, 2);
  const rows = await vaultTable("workItem");
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.status === "planned" && r.plannedFor === "2026-12" && r.createdBy === "claude" && r.evidence && r.notes));
  const again = await call("draft_monthly_plan", { project: P.id, month: "2026-12" });
  assert.ok(!again.diagnosticIdeas.some((d) => d.dedupeKey === refresh.dedupeKey || d.dedupeKey === strike.dedupeKey), "approved items aren't proposed again");
  assert.ok(again.skipped.some((s) => /already/i.test(s.why) && /Refresh/.test(s.title)));
  assert.equal((await call("bulk_create_work_items", { items: chosen })).items.every((i) => i.status === "exists" || i.id), true);
  assert.equal((await vaultTable("workItem")).length, 2, "writing the same approval twice adds nothing");
  log("  ok: approved items are written as planned work (with the reason as notes) and never proposed again");

  // --- did it work? ------------------------------------------------------------------------------
  const done = await call("create_work_item", { project: P.id, kind: "title-meta", subjectValue: "https://plan-test.invalid/ppf/", title: "Rewrite the PPF title", status: "done", doneOn: ago(45) });
  const res = await call("work_results", { project: P.id });
  const r = res.results.find((x) => x.id === done.item.id);
  assert.ok(r, "a finished item is read");
  assert.equal(r.windows[0].ready, true);
  assert.ok(r.windows[0].before.clicks > 0);
  assert.ok(["flat", "improved", "declined", "mixed", "too-little-data"].includes(r.verdict));
  assert.ok(r.windows[0].restOfSiteChange, "the rest of the site's move is beside it");
  // Audit fix #67: which KINDS of work tend to work is what_works (the app's What Worked), not this tool.
  assert.equal(res.byKind, undefined);
  assert.match(res.note, /what_works/);
  log(`  ok: work_results — ${r.verdict}: ${r.note}`);

  // --- the monthly client report ----------------------------------------------------------------
  const LM = (() => { const [y, m] = TODAY.slice(0, 7).split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; })();
  await call("create_work_item", { project: P.id, kind: "blog", title: "Blog: ceramic coating aftercare", status: "done", doneOn: `${LM}-10`, observed: "Published and shared" });
  // The server builds reports itself (on the 4th); the MCP reads what is stored and can build a DRAFT on request.
  const pre = await call("client_report", { project: P.id, month: LM });
  assert.equal(pre.stored, false, "nothing is composed by reading: no report built yet");
  const dryBuild = await call("build_client_report", { project: P.id, month: LM, dryRun: true });
  assert.equal(dryBuild.dryRun, true);
  assert.equal((await call("client_report", { project: P.id, month: LM })).stored, false, "a dry run builds nothing");
  const madeDraft = await call("build_client_report", { project: P.id, month: LM, preparedBy: "Test Agency" });
  assert.equal(madeDraft.status, "draft");
  const one = await call("client_report", { project: P.id, month: LM });
  assert.equal(one.stored, true);
  assert.equal(one.status, "draft", "a draft until the owner approves it");
  assert.match(one.note, /DRAFT/);
  assert.equal(one.report.client.name, "Plan Test Detailer");
  assert.ok(one.report.search.totals.clicks > 0, "last month's Search Console numbers");
  assert.ok(one.report.search.vsPrevious, "against the month before");
  assert.equal(one.report.search.vsLastYear, null, "no data stored for a year ago: not invented");
  assert.ok(one.report.workGroups.some((g) => g.items.some((w) => /blog post: Ceramic coating aftercare\./.test(w.line))), "the work in plain lines, grouped: the Fix 10 blog line, with the item's own title");
  assert.ok(!JSON.stringify(one.report.workGroups).includes("Blog: ceramic"), "the Work Plan label is not what the client reads");
  assert.match(one.html, /^<!doctype html>/);
  assert.match(one.html, /prepared by Test Agency/);
  assert.match(one.html, /Plan Test Detailer/);
  assert.equal(one.hasPrivateLink, false);
  const bare = await call("client_report", { project: P.id, month: LM, includeHtml: false });
  assert.equal(bare.html, undefined);
  // the owner approves (a click, never the MCP's); then a rebuild is refused
  const ap = await realFetch(`${base}/api/reports/approve?client=${P.id}&month=${LM}`, { method: "POST", headers: { cookie, "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ confirm: true }) });
  assert.equal(ap.status, 200);
  const lockedErr = await call("build_client_report", { project: P.id, month: LM }, { expectError: true });
  assert.match(lockedErr.error ?? String(lockedErr), /approved and locked/);
  const approvedRead = await call("client_report", { project: P.id, month: LM });
  assert.equal(approvedRead.status, "approved");
  assert.equal(approvedRead.hasPrivateLink, true);
  assert.doesNotMatch(JSON.stringify(approvedRead), /\/r\/[A-Za-z0-9_-]{20,}/, "the private link is never handed to Claude");
  // the monthly pass over the whole fleet (what the 4th does): a draft for every client that has none
  const pass = await realFetch(`${base}/api/reports/build-all`, { method: "POST", headers: { cookie, "sec-fetch-site": "same-origin" } });
  assert.equal(pass.status, 200);
  const passBody = await pass.json();
  assert.equal(passBody.run.month, LM);
  assert.equal(passBody.run.failed, 0, JSON.stringify(passBody));
  assert.equal(passBody.run.built, 39, "the 39 clients without a report get a draft; the approved one is left alone");
  assert.equal(passBody.run.skipped, 1);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-reports-"));
  const all = await call("client_reports", { month: LM, outDir: out });
  assert.equal(all.clients, 40, "batch includes the full roughly-40-client fleet");
  assert.equal(all.written, 40);
  assert.deepEqual([all.notBuilt, all.drafts, all.approved], [0, 39, 1]);
  assert.ok(all.reports.every((r) => !r.error), "every client's report completed");
  const files = fs.readdirSync(out).sort();
  assert.equal(files.length, 40, "one file per client");
  assert.deepEqual(files.filter((f) => f.startsWith("plan-test-detailer-")).sort(), [`plan-test-detailer-p-extra-1-${LM}-draft.html`, `plan-test-detailer-p-plan-${LM}.html`], "duplicate display names get unique export filenames; drafts say so");
  assert.ok(files.includes(`no-search-console-co-${LM}-draft.html`));
  const nosc = await call("client_report", { project: P2.id, month: LM });
  assert.equal(nosc.report.search, null);
  assert.ok(nosc.report.notes.some((n) => /isn't connected to Search Console/.test(n)), "no Search Console: said plainly, still a report");
  assert.doesNotMatch(nosc.html, /prepared by/, "the agency name is only there when it is passed in");
  assert.match(fs.readFileSync(path.join(out, `plan-test-detailer-p-plan-${LM}.html`), "utf8"), /Plan Test Detailer/);
  await call("client_reports", { month: LM, outDir: "relative/dir" }, { expectError: true });
  fs.rmSync(out, { recursive: true, force: true });
  log(`  ok: client_report and client_reports for ${LM} — 40 client files with unique names, traffic against the month before (no last-year data: none invented), finished work, HTML only with the agency name when passed, a client without Search Console still reported, files written only to the folder given`);
}


main()
  .then(() => {
    log("\nwork plan MCP check: passed");
    cleanup();
  })
  .catch((e) => {
    console.error(e);
    console.error("--- server log ---\n" + serverLog.slice(-3000));
    cleanup();
    process.exitCode = 1;
  });
function cleanup() {
  try {
    child?.kill();
  } catch {}
  fs.rmSync(stateDir, { recursive: true, force: true });
  setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref();
}
