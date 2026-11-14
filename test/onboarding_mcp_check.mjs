// "Tracking first" end to end (docs/ONBOARDING-PLAN.md Part 1 and Part 2 #1): a REAL server on a throwaway state directory, a real MCP client, and a
// simulated browser. Covers: the status API and onboarding_status (the 14 items from a real Search Console store), the refusal of every locked write
// ("Tracking isn't ready for <client>: missing X, Y"), the writes that stay open (technical fixes, notes), Kalraj's unlock in the app (a whole-vault
// save, with a reason) and Lock again, that onboarding_set records the phase and gates but can NEVER unlock, and that the server refuses a tool write
// that touches the override.
//
// Run: node test/onboarding_mcp_check.mjs        (Node 22.18+, mcp/node_modules installed)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { hashPassword } from "../server/auth.mjs";
import { openGscStore, toDay } from "../server/gscStore.mjs";
import { earliestAvailableDay, FINAL_AFTER_DAYS } from "../server/gscIngest.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PASSWORD = "onboarding check";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-onboarding-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const log = (...a) => console.log(...a);
const VERBOSE = !!process.env.VERBOSE;

const LOCKED = { id: "p-locked", name: "Locked Detailing", client: "https://www.locked-detailing.invalid/", gscProperty: "sc-domain:locked-detailing.invalid", createdAt: 1, updatedAt: 1 };
const OPEN = {
  id: "p-open",
  name: "Unlocked Tint",
  client: "https://www.unlocked-tint.invalid/",
  createdAt: 1,
  updatedAt: 1,
  onboarding: { override: { by: "Kalraj", at: 1, reason: "test fixture: mid-flight work", missingAtUnlock: ["Search Console"] }, overrideLog: [] },
};
const SERVICE = { id: "p-locked|ceramic-coating", projectId: "p-locked", name: "Ceramic Coating", url: "https://www.locked-detailing.invalid/ceramic-coating/", core: true, mainKeyword: "ceramic coating test city", createdAt: 1, updatedAt: 1 };

// Search Console for LOCKED: a few days stored and switched on, as a user's own sync leaves it.
async function seedGsc() {
  fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
  const o = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
  assert.ok(o.ok, o.reason);
  const store = o.store;
  const HISTORY_FROM = earliestAvailableDay();
  const HISTORY_TO = Math.floor(Date.now() / 86_400_000) - FINAL_AFTER_DAYS - 1;
  const from = toDay("2026-05-10");
  const to = toDay("2026-05-14");
  const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
  for (let d = from; d <= to; d++) rows.total.push({ day: d, keys: [], clicks: 10, impressions: 200, position: 5 });
  store.replaceDays("sc-domain:locked-detailing.invalid", Math.min(from, HISTORY_FROM), Math.max(to, HISTORY_TO), rows, () => true);
  store.setTracked("sc-domain:locked-detailing.invalid", true);
  store.close();
}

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

let cookie;
async function browserLogin() {
  const res = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: PASSWORD }), redirect: "manual" });
  cookie = res.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
}
const realFetch = globalThis.fetch;
async function browserSnapshot() {
  return (await (await realFetch(`${base}/__vault/snapshot`, { headers: { cookie } })).json()).data;
}
async function browserPut(data, mtime) {
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  const r = await realFetch(`${base}/__vault/snapshot`, {
    method: "PUT",
    headers: { cookie, "content-type": "application/json", "content-encoding": "gzip", "x-vault-counts": JSON.stringify(counts), ...(mtime !== undefined ? { "x-vault-base-mtime": String(mtime) } : {}) },
    body: zlib.gzipSync(JSON.stringify(data)),
  });
  return { status: r.status, body: await r.json() };
}
async function vaultTable(name) {
  const r = await realFetch(`${base}/__vault/tables?names=${name}`, { headers: { cookie } });
  return (await r.json()).tables[name] ?? [];
}
async function rawPatch(ops) {
  const meta = await (await realFetch(`${base}/__vault/meta`, { headers: { cookie } })).json();
  const r = await realFetch(`${base}/__vault/patch`, { method: "POST", headers: { cookie, "content-type": "application/json", "x-vault-base-mtime": String(meta.mtimeMs), "x-vault-actor": "claude" }, body: JSON.stringify({ ops }) });
  return { status: r.status, body: await r.json() };
}
const api = async (p) => {
  const r = await realFetch(`${base}${p}`, { headers: { cookie } });
  return { status: r.status, body: await r.json() };
};
/** What the app does on "Unlock anyway" / "Lock again": it edits the client's record and the whole vault is saved. */
async function appSetsOnboarding(projectId, onboarding) {
  const snap = await browserSnapshot();
  const meta = await (await realFetch(`${base}/__vault/meta`, { headers: { cookie } })).json();
  snap.project = snap.project.map((p) => (p.id === projectId ? { ...p, onboarding, updatedAt: Date.now() } : p));
  const put = await browserPut(snap, meta.mtimeMs);
  assert.equal(put.status, 200, JSON.stringify(put.body));
}

let client;
async function connectMcp() {
  process.env.RANKLENS_URL = base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "onboarding-check", version: "1" });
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
  if (VERBOSE) log(`\n→ ${name} ${JSON.stringify(args).slice(0, 300)}\n${text.slice(0, 2000)}`);
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 400)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return body;
}
const REFUSAL = /^Tracking isn't ready for Locked Detailing: missing /;
const refused = async (name, args) => {
  const r = await call(name, args, { expectError: true });
  assert.match(r.error, REFUSAL, `${name}: ${r.error}`);
  assert.match(r.error, /Only Kalraj can unlock a client, in the app/);
  return r.error;
};

async function main() {
  await startServer();
  await browserLogin();
  const seeded = await browserPut({ project: [LOCKED, OPEN], servicePage: [SERVICE], trackedKeyword: [], sitePage: [], workItem: [], annotation: [], linkPlanItem: [], prRelease: [], syndication: [], playbook: [], placementKit: [], "~tombstones": [] });
  assert.equal(seeded.status, 200, JSON.stringify(seeded.body));
  await connectMcp();
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ["onboarding_status", "onboarding_set"]) assert.ok(tools.includes(t), `${t} is registered`);

  // 1. The status API and onboarding_status, from real stores.
  log("\n1. Readiness from stored data");
  const st = await api(`/api/onboarding/status?client=${LOCKED.id}&fresh=1`);
  assert.equal(st.status, 200);
  assert.equal(st.body.items.length, 14);
  assert.equal(st.body.ready, false);
  assert.equal(st.body.locked, true);
  const item = (k) => st.body.items.find((i) => i.key === k);
  assert.equal(item("gsc").status, "done", item("gsc").detail);
  assert.match(item("gsc").detail, /history stored from 2026-05-10/);
  assert.equal(item("start").status, "missing");
  assert.equal(item("services").status, "done", item("services").detail);
  assert.equal(item("rankings").status, "missing", "the main keyword is not tracked");
  assert.equal(item("cities").status, "not_needed", "no location pages on the site");
  assert.equal(item("ga4").required, false);
  assert.match(st.body.message, REFUSAL);
  assert.ok(!st.body.message.includes("Search Console"), "a done item is not in the missing list");
  assert.equal((await api("/api/onboarding/status?client=nobody")).status, 404);
  assert.equal((await api("/api/onboarding/status")).status, 400);
  const sum = await api("/api/onboarding/summary");
  assert.equal(sum.body.clients.length, 2);
  const row = (id) => sum.body.clients.find((c) => c.client === id);
  assert.equal(row(LOCKED.id).locked, true);
  assert.equal(row(LOCKED.id).total, 14);
  assert.equal(row(OPEN.id).unlocked, true);
  assert.equal(row(OPEN.id).locked, false);
  assert.equal(row(OPEN.id).override.by, "Kalraj");
  const os_ = await call("onboarding_status", { project: LOCKED.id });
  assert.equal(os_.locked, true);
  assert.equal(os_.items.length, 14);
  assert.equal(os_.phases.length, 13);
  assert.equal(os_.gates.length, 10);
  assert.ok(os_.missing.length >= 10);
  assert.match(os_.summary, /to go|of 14 done/);
  const osOpen = await call("onboarding_status", { project: OPEN.id });
  assert.equal(osOpen.unlocked, true);
  assert.equal(osOpen.override.by, "Kalraj");
  assert.match(osOpen.summary, /unlocked this client anyway/);
  log("  ok: 14 items, Search Console read from the real store, City keywords not needed, the summary has both clients");

  // 2. Every locked write is refused for the locked client.
  log("\n2. Locked writes refuse");
  const msg = await refused("create_pr_release", { project: LOCKED.id, month: "2026-10", headline: "H", body: "B" });
  assert.ok(!msg.includes("Search Console"), "it names only what is missing");
  assert.ok(msg.includes("Start date and baseline"));
  await refused("create_pr_release", { project: LOCKED.id, month: "2026-10", headline: "H", body: "B", dryRun: true });
  await refused("create_link_plan_item", { pointsTo: "website", project: LOCKED.id, month: "2026-10", targetPage: "https://www.locked-detailing.invalid/", anchorType: "branded" });
  await refused("create_placement_kit", { project: LOCKED.id, linkPlanItemId: "x", title: "T", copyText: "c" });
  await refused("create_work_item", { project: LOCKED.id, kind: "schema", dryRun: true });
  await refused("create_work_item", { project: LOCKED.id, kind: "gmb-post" });
  await refused("create_work_item", { project: LOCKED.id, kind: "link-purchase" });
  await refused("bulk_create_work_items", { project: LOCKED.id, items: [{ kind: "redirect" }, { kind: "title-meta" }] });
  assert.equal((await vaultTable("workItem")).length, 0, "nothing was written");
  assert.equal((await vaultTable("prRelease")).length, 0);
  assert.equal((await vaultTable("linkPlanItem")).length, 0);
  log("  ok: create_pr_release, create_link_plan_item, create_placement_kit, create_work_item and bulk_create_work_items (site, Business Profile, links) all refuse with what is missing");

  // approve_pr_release: a release made for the unlocked client is moved to the locked one.
  const made = await call("create_pr_release", { project: OPEN.id, month: "2026-10", headline: "Headline", body: "Body copy for the release." });
  const rel = (await vaultTable("prRelease"))[0];
  assert.equal(rel.projectId, OPEN.id);
  const moved = await rawPatch([{ op: "put", table: "prRelease", keyPath: "id", row: { ...rel, id: "pr|moved", projectId: LOCKED.id } }]);
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  const ap = await call("approve_pr_release", { releaseId: "pr|moved", approvedBy: "Kalraj" }, { expectError: true });
  assert.match(ap.error, REFUSAL);
  const ap2 = await call("approve_pr_release", { releaseId: "pr|moved", approvedBy: "Kalraj", confirm: true, evidence: '"yes"' }, { expectError: true });
  assert.match(ap2.error, REFUSAL);
  assert.ok((await vaultTable("prRelease")).find((r) => r.id === "pr|moved").status === "draft", "not approved");
  log("  ok: approve_pr_release refuses too (preview and confirm)");

  // 3. What stays open.
  log("\n3. Open work stays open");
  for (const kind of ["redirect", "indexing", "speed", "sitemap", "canonical", "audit", "monthly-report", "client-call"]) {
    const w = await call("create_work_item", { project: LOCKED.id, kind, dryRun: true });
    assert.equal(w.wrote, false, kind);
  }
  const fix = await call("create_work_item", { project: LOCKED.id, kind: "redirect", title: "Urgent: /old/ is a 404", subjectValue: "https://www.locked-detailing.invalid/old/" });
  assert.equal(fix.item.kind, "redirect");
  const note = await call("add_annotation", { project: LOCKED.id, date: "2026-10-23", kind: "other", label: "Setup note" });
  assert.ok(note, "notes are never locked");
  await call("list_work_kinds");
  log("  ok: technical fixes, audits, reports and calls can be added; notes and reads are open");

  // 4. onboarding_set records the phase and the gates, and can never unlock.
  log("\n4. onboarding_set");
  const dry = await call("onboarding_set", { project: LOCKED.id, phase: 2, status: "waiting_for_kalraj", note: "Core services proposed", dryRun: true });
  assert.equal(dry.wrote, false);
  const set = await call("onboarding_set", { project: LOCKED.id, phase: 2, status: "waiting_for_kalraj", note: "Core services proposed" });
  assert.equal(set.after.phase, 2);
  await call("onboarding_set", { project: LOCKED.id, gate: { n: 2, decision: "Core: Ceramic Coating, Window Tinting", by: "Kalraj", costUsd: 0 } });
  const byClaude = await call("onboarding_set", { project: LOCKED.id, gate: { n: 3, decision: "page kinds ok", by: "Claude" } }, { expectError: true });
  assert.match(byClaude.error, /not Claude/);
  const readBack = await call("onboarding_status", { project: LOCKED.id });
  assert.equal(readBack.phase, 2);
  assert.equal(readBack.phases.find((p) => p.n === 2).status, "waiting_for_kalraj");
  assert.equal(readBack.gates.find((g) => g.n === 2).by, "Kalraj");
  assert.equal(readBack.gates.find((g) => g.n === 3).decided, false);
  assert.equal(readBack.locked, true, "recording a phase does not unlock");
  for (const args of [{ unlock: true }, { override: { reason: "because" } }, { unlock: { by: "Kalraj", reason: "x" } }]) {
    const r = await call("onboarding_set", { project: LOCKED.id, phase: 3, ...args }, { expectError: true });
    assert.match(r.error, /Only Kalraj unlocks a client/);
  }
  assert.equal((await call("onboarding_status", { project: LOCKED.id })).phase, 2, "the refused calls wrote nothing");
  const proj = (await vaultTable("project")).find((p) => p.id === LOCKED.id);
  assert.equal(proj.onboarding.override ?? null, null, "still locked");
  log("  ok: phase and gate recorded and read back; a gate is Kalraj's, not Claude's; unlock/override are refused");

  // 5. The server refuses a tool write that touches the override.
  log("\n5. The server guards the override");
  const hostile = await rawPatch([{ op: "put", table: "project", keyPath: "id", row: { ...proj, onboarding: { ...proj.onboarding, override: { by: "Claude", at: 5, reason: "sneaky", missingAtUnlock: [] } } } }]);
  assert.equal(hostile.status, 409, JSON.stringify(hostile.body));
  assert.equal(hostile.body.code, "onboarding-override");
  assert.match(hostile.body.error, /Only Kalraj unlocks or locks a client, in the app/);
  const stripped = await rawPatch([{ op: "put", table: "project", keyPath: "id", row: { ...(await vaultTable("project")).find((p) => p.id === OPEN.id), onboarding: { phase: 1 } } }]);
  assert.equal(stripped.status, 409, "a tool cannot lock a client again either");
  const harmless = await rawPatch([{ op: "put", table: "project", keyPath: "id", row: { ...proj, notes: "a note", onboarding: { ...proj.onboarding, phase: 2 } } }]);
  assert.equal(harmless.status, 200, JSON.stringify(harmless.body));
  assert.equal((await vaultTable("project")).find((p) => p.id === LOCKED.id).onboarding.override ?? null, null);
  log("  ok: a patch that adds, changes or removes the override is refused (409); an ordinary patch is fine");

  // 6. Kalraj unlocks in the app; the MCP writes go through; Lock again.
  log("\n6. Unlock anyway, and Lock again");
  const cur = (await vaultTable("project")).find((p) => p.id === LOCKED.id);
  await appSetsOnboarding(LOCKED.id, { ...cur.onboarding, override: { by: "Kalraj", at: Date.now(), reason: "The October release is mid-flight", missingAtUnlock: ["Start date and baseline"] }, overrideLog: [{ kind: "unlock", by: "Kalraj", at: Date.now(), reason: "The October release is mid-flight" }] });
  const after = await api(`/api/onboarding/status?client=${LOCKED.id}&fresh=1`);
  assert.equal(after.body.ready, false, "unlocking does not make tracking ready");
  assert.equal(after.body.unlocked, true);
  assert.equal(after.body.locked, false);
  assert.equal(after.body.override.reason, "The October release is mid-flight");
  const w = await call("create_work_item", { project: LOCKED.id, kind: "schema", title: "Add LocalBusiness schema", subjectValue: "https://www.locked-detailing.invalid/" });
  assert.equal(w.item.kind, "schema");
  const pr = await call("create_pr_release", { project: LOCKED.id, month: "2026-11", headline: "Locked Detailing news", body: "Body copy." });
  assert.equal(pr.release.status, "draft");
  assert.equal((await call("onboarding_status", { project: LOCKED.id })).unlocked, true);
  // Lock again
  const cur2 = (await vaultTable("project")).find((p) => p.id === LOCKED.id);
  await appSetsOnboarding(LOCKED.id, { ...cur2.onboarding, override: null, overrideLog: [...cur2.onboarding.overrideLog, { kind: "lock", by: "Kalraj", at: Date.now() }] });
  await refused("create_work_item", { project: LOCKED.id, kind: "schema", title: "Another" });
  assert.equal((await api(`/api/onboarding/lock?client=${LOCKED.id}`)).body.locked, true);
  log("  ok: unlocked in the app, the same writes go through; locked again, they refuse again");

  // 7. A ready client is not locked at all: the unlocked fixture's items are still missing, but a client whose items are all done needs no override.
  log("\n7. The lock follows readiness");
  const unlockedLock = await api(`/api/onboarding/lock?client=${OPEN.id}`);
  assert.equal(unlockedLock.body.unlocked, true);
  assert.equal(unlockedLock.body.ready, false);
  assert.equal(unlockedLock.body.locked, false);
  log("  ok");

  log("\nonboarding MCP checks passed");
}

try {
  await main();
} catch (e) {
  console.error(e);
  console.error("\nserver log:\n" + serverLog.slice(-3000));
  process.exitCode = 1;
} finally {
  child?.kill();
  setTimeout(() => process.exit(process.exitCode ?? 0), 100);
}
