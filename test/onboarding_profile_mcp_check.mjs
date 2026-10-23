// The onboarding profile and the AI prompt builder through a REAL server and a real MCP client (docs/ONBOARDING-PLAN.md Part 2 #6, #7, #8, #10): the profiles
// API, apply_onboarding_profile dry run vs confirm, what it sets and what it leaves alone, onboarding_status, build_ai_prompts and set_ai_prompts, the GBP list,
// the Pacific spend day. A throwaway state directory; nothing is bought.
// Run: node test/onboarding_profile_mcp_check.mjs        (Node 22.18+, mcp/node_modules installed)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { hashPassword } from "../server/auth.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PASSWORD = "profile check";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-profile-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const log = (...a) => console.log(...a);
const VERBOSE = !!process.env.VERBOSE;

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
  client = new Client({ name: "profile-check", version: "1" });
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

const P = { id: "p-prof", name: "Profile Detailing", client: "https://www.profile-detailing.invalid/", createdAt: 1, updatedAt: 1, gscProperty: "sc-domain:profile-detailing.invalid", business: { gmbName: "Profile Detailing GA", addressLocality: "Alpharetta", addressRegion: "GA" }, cities: ["Roswell"], onboarding: { override: { by: "Kalraj", at: 1, reason: "fixture", missingAtUnlock: [] }, overrideLog: [] } };
const LOC = "Alpharetta,Georgia,United States";
const kw = (q, o = {}) => ({ id: `p-prof|${q}`, projectId: "p-prof", query: q, status: "active", addedAt: 1, location: LOC, ...o });
const KEYWORDS = [kw("window tinting alpharetta", { tier: "money" }), kw("ppf alpharetta", { tier: "money" }), kw("window tint roswell ga", { tags: ["location"] }), kw("ceramic coating canton ga", { status: "retired", tags: ["location"] })];
const SERVICES = [
  { id: "p-prof|window-tinting", projectId: "p-prof", name: "Window Tinting", core: true, createdAt: 1, updatedAt: 1 },
  { id: "p-prof|ppf", projectId: "p-prof", name: "Paint Protection Film", core: true, createdAt: 1, updatedAt: 1 },
  { id: "p-prof|ceramic", projectId: "p-prof", name: "Ceramic Coating", core: true, createdAt: 1, updatedAt: 1 },
];

async function main() {
  await startServer();
  await browserLogin();
  const seeded = await browserPut({ project: [P], servicePage: SERVICES, trackedKeyword: KEYWORDS, sitePage: [], brand: [], "~tombstones": [] });
  assert.equal(seeded.status, 200, JSON.stringify(seeded.body));
  await connectMcp();
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ["apply_onboarding_profile", "build_ai_prompts"]) assert.ok(tools.includes(t), `${t} is registered`);

  log("\n1. The profiles: shipped defaults, then saved by the app and read back");
  const g1 = await api("/api/onboarding/profiles");
  assert.equal(g1.status, 200);
  assert.deepEqual(g1.body.profiles.map((p) => p.id), ["standard", "light"]);
  assert.equal(g1.body.saved, false);
  assert.equal(g1.body.profiles[0].grid.size, 7);
  assert.deepEqual(g1.body.profiles[0].volumes, { on: true, once: true });
  const put = await realFetch(`${base}/api/onboarding/profiles`, { method: "PUT", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ profiles: [{ ...g1.body.profiles[0], grid: { size: 7, spacingMiles: 2, zoom: 12 } }, g1.body.profiles[1]] }) });
  assert.equal(put.status, 200, await put.text());
  const g2 = await api("/api/onboarding/profiles");
  assert.equal(g2.body.saved, true);
  assert.equal((await realFetch(`${base}/api/onboarding/profiles`, { method: "PUT", headers: { cookie, "content-type": "application/json" }, body: "{}" })).status, 400);
  log("  ok");

  log("\n2. apply_onboarding_profile: dry run writes nothing");
  const before = (await vaultTable("project"))[0];
  const dry = await call("apply_onboarding_profile", { project: "p-prof" });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.wrote, false);
  assert.equal(dry.switches.length, 9);
  assert.equal(dry.profile.id, "standard");
  assert.ok(dry.notDone.some((t) => /Search Console and Google Analytics/.test(t)));
  const gbpLine = dry.switches.find((s) => s.switch === "Business Profile reading");
  assert.ok(gbpLine.notSet, "no stored Maps checks: GBP is left alone and says why");
  const sumLines = +dry.switches.reduce((n, s) => n + s.monthlyUsdAfter, 0).toFixed(2);
  assert.equal(dry.monthlyCost.after, sumLines, "the total is the sum of the lines");
  assert.ok(dry.monthlyCost.after > 0 && dry.monthlyCost.whenFilled.total > dry.monthlyCost.after);
  assert.match(dry.summary, /Nothing was written/);
  const afterDry = (await vaultTable("project"))[0];
  assert.equal(afterDry.rankSchedule, undefined);
  assert.equal(afterDry.updatedAt, before.updatedAt, "the client record is untouched");
  const dry2 = await call("apply_onboarding_profile", { project: "p-prof", profile: "light", confirm: true, dryRun: true });
  assert.equal(dry2.dryRun, true, "dryRun wins over confirm");
  assert.ok(dry2.monthlyCost.after < dry.monthlyCost.after, "light costs less");
  await call("apply_onboarding_profile", { project: "p-prof", profile: "huge" }, { expectError: true });
  log(`  ok: 9 switches, $${dry.monthlyCost.after} a month (light $${dry2.monthlyCost.after}), nothing written`);

  log("\n3. confirm applies them all in one go");
  const done = await call("apply_onboarding_profile", { project: "p-prof", confirm: true });
  assert.equal(done.wrote, true);
  const p = (await vaultTable("project"))[0];
  assert.deepEqual(p.rankSchedule, { cadence: "weekly", depth: 20, device: "both" });
  assert.equal(p.mapsSchedule.on, true);
  assert.deepEqual([p.mapGrid.size, p.mapGrid.spacingMiles, p.mapGrid.zoom], [7, 2, 12]);
  assert.deepEqual([p.keywordVolumes.on, p.keywordVolumes.once], [true, true], "volumes: on, read once");
  assert.ok(dry.oneTimeCost.now >= 0 && "whenFilled" in dry.oneTimeCost);
  assert.equal(p.aiTracking.on, true);
  assert.equal(p.aiTracking.keywords, true);
  assert.equal(p.gbpTracking, undefined, "GBP waits for stored Maps checks");
  assert.equal(p.gscProperty, P.gscProperty);
  assert.equal(p.ga4, undefined, "Google Analytics was not connected");
  assert.equal(p.onboarding.override.by, "Kalraj", "the override is carried over");
  assert.deepEqual([p.onboarding.profile.id, p.onboarding.profile.by], ["standard", "claude"]);
  assert.equal(p.onboarding.profile.monthlyUsd, dry.monthlyCost.after);
  const ks = await vaultTable("trackedKeyword");
  const by = (q) => ks.find((k) => k.query === q);
  assert.equal(by("window tint roswell ga").schedule.cadence, "biweekly", "the city keyword is every 2 weeks");
  assert.equal(by("ceramic coating canton ga").schedule.cadence, "biweekly", "a filed city keyword is ready for when it is tracked");
  assert.equal(by("ceramic coating canton ga").status, "retired", "filing never starts tracking");
  assert.equal(by("ppf alpharetta").schedule, undefined);
  log("  ok");

  log("\n4. onboarding_status shows the profile, and its cost is the dry run's");
  const st = await call("onboarding_status", { project: "p-prof" });
  assert.equal(st.profile.id, "standard");
  assert.equal(st.profile.by, "claude");
  assert.equal(st.monthlyCostTotal, dry.monthlyCost.after, "the screens' costs add up to the profile's total");
  const again = await call("apply_onboarding_profile", { project: "p-prof" });
  assert.match(again.summary, /Already set/);
  assert.equal(again.wrote, false);
  log(`  ok: $${st.monthlyCostTotal} a month read back`);

  log("\n5. build_ai_prompts drafts, set_ai_prompts saves (nothing auto-saved)");
  const draft = await call("build_ai_prompts", { project: "p-prof" });
  assert.equal(draft.prompts.length, 16);
  assert.deepEqual(draft.mix, { commercial: 6, question: 3, "near-me": 3, compare: 2, brand: 2 });
  assert.equal(draft.starred, 5);
  assert.equal(draft.savedNow, 0);
  assert.equal((await vaultTable("project"))[0].aiPrompts, undefined, "a draft saves nothing");
  assert.equal(draft.saveWith.tool, "set_ai_prompts");
  const dryS = await call("set_ai_prompts", { ...draft.saveWith.args, dryRun: true });
  assert.equal(dryS.wrote, false);
  // AI tracking is ON (the profile switched it on), so 16 prompts raise its cost: the save asks for the owner's yes first, and the rise is Kalraj's $0.65 for AI Core.
  const held = await call("set_ai_prompts", { ...draft.saveWith.args, aliases: { client: ["Profile Detailing LLC"] } });
  assert.equal(held.needsConfirm, true);
  assert.equal(held.costChange.monthlyAfterUsd, 0.65, "AI Core weekly on 16 prompts and 5 platforms");
  assert.equal((await vaultTable("project"))[0].aiPrompts, undefined, "nothing was saved without the confirm");
  const dryAgain = await call("apply_onboarding_profile", { project: "p-prof", profile: "standard" });
  assert.equal(dryAgain.switches.find((s) => s.switch === "AI visibility (Core)").monthlyUsdAfter, 0, "no prompts saved yet: nothing asked, nothing spent");
  const saved = await call("set_ai_prompts", { ...draft.saveWith.args, aliases: { client: ["Profile Detailing LLC"] }, confirm: true });
  assert.equal(saved.prompts.length, 16);
  const p2 = (await vaultTable("project"))[0];
  assert.equal(p2.aiPrompts.length, 16);
  assert.deepEqual(p2.aiAliases.client, ["Profile Detailing LLC"]);
  await call("set_ai_prompts", { ...draft.saveWith.args, aliases: { client: ["profile detailing llc", "PD"] }, confirm: true });
  assert.deepEqual((await vaultTable("project"))[0].aiAliases.client, ["Profile Detailing LLC", "PD"], "aliases are added to, never repeated or removed");
  assert.equal((await call("build_ai_prompts", { project: "p-prof" })).savedNow, 16);
  log("  ok");

  log("\n6. set_gbp_tracking takes the explicit list and cap");
  const g = await call("set_gbp_tracking", { project: "p-prof", on: true, list: "chosen", cap: 6 });
  assert.equal(g.dryRun, true);
  assert.match(g.summary, /no map pack checks stored yet/);
  const tl = tools.includes("set_gbp_tracking");
  assert.ok(tl);
  log("  ok");

  log("\nspend_status says Pacific");
  const sp = await call("spend_status");
  assert.match(sp.resets, /Pacific/);
  assert.match(sp.day, /^\d{4}-\d{2}-\d{2}$/);
  log("  ok");
}

main()
  .then(() => {
    log("\nonboarding profile MCP checks passed");
  })
  .catch((e) => {
    console.error(e);
    console.error("--- server log ---\n" + serverLog.slice(-2500));
    process.exitCode = 1;
  })
  .finally(() => {
    child?.kill();
    fs.rmSync(stateDir, { recursive: true, force: true });
    setTimeout(() => process.exit(process.exitCode ?? 0), 200);
  });
