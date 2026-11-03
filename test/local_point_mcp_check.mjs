// Where rankings are checked from (docs/LOCAL-AND-AI-PLAN.md, phase L0), end to end: a REAL server on a throwaway state
// directory (no DataForSEO key: nothing can spend) and a real MCP client suggesting the shop pin and choosing where a
// keyword is checked from. The pin is only ever a SUGGESTION from Claude: the user confirms it in the app. Nothing real is read.
// Run: node test/local_point_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { hashPassword } from "../server/auth.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PASSWORD = "local point check";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-localpoint-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const log = (...a) => console.log(...a);
const DAY = 86_400_000;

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
      DATAFORSEO_LOGIN: "",
      DATAFORSEO_PASSWORD: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (c) => (serverLog += c));
  child.stderr.on("data", (c) => (serverLog += c));
  const deadline = Date.now() + 60_000;
  while (!new RegExp(`listening on :${port}\\b`).test(serverLog)) {
    if (child.exitCode !== null || Date.now() > deadline) throw new Error("server did not start:\n" + serverLog);
    await new Promise((r) => setTimeout(r, 100));
  }
  while (!/market\s+store on/.test(serverLog)) {
    if (Date.now() > deadline) throw new Error("the market store did not start:\n" + serverLog);
    await new Promise((r) => setTimeout(r, 100));
  }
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
const market = async (method, q) => {
  const r = await realFetch(`${base}/api/market/${q}`, { method, headers: { cookie, "sec-fetch-site": "same-origin" } });
  return { status: r.status, body: await r.json() };
};

let client;
async function connectMcp() {
  process.env.RANKLENS_URL = base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "local-point-check", version: "1" });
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
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 400)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return body;
}

const P = { id: "p-lp", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/", createdAt: 1, updatedAt: 1, business: { gmbName: "So Fresh Test Detailers", addressLocality: "Naples", addressRegion: "FL" } };
const kw = (query, extra = {}) => ({ id: `${P.id}|${query}`, projectId: P.id, query, status: "active", addedAt: 1, location: "Naples, FL", ...extra });
const DATA = (project) => ({
  project: [project],
  trackedKeyword: [kw("auto detailing near me"), kw("ceramic coating estero", { location: "Estero, FL" })],
  serpCheck: [
    // The map pack: the client's own listing (found by its website) and a rival, with their pins.
    { id: "mm1", projectId: P.id, keyword: "auto detailing near me", kind: "maps", locationScope: "local", locationName: "Naples,Florida,United States", device: "desktop", checkedAt: Date.now() - DAY, depth: 100, itemTypes: ["maps"], items: [{ type: "maps", rankGroup: 1, title: "Rival Detailing", domain: "rival.invalid", cid: "9", lat: 26.2, lng: -81.8 }, { type: "maps", rankGroup: 2, title: "So Fresh Test Detailers", domain: "sofresh.invalid", cid: "42", placeId: "ChIJtest", lat: 26.1421, lng: -81.7948, address: "1 Main St, Naples, FL" }] },
    // A Google check that says how it was run.
    { id: "oc1", projectId: P.id, keyword: "auto detailing near me", locationScope: "local", locationName: "Naples,Florida,United States", device: "desktop", checkedAt: Date.now() - DAY + 5000, depth: 20, itemTypes: ["organic"], items: [{ type: "organic", rankGroup: 1, domain: "sofresh.invalid", url: "https://sofresh.invalid/", title: "So Fresh" }], checkUrl: "https://www.google.com/search?q=auto+detailing+near+me", checkedFrom: { kind: "city-center", label: "Naples (city center)" }, resultsCount: 123000 },
    // A check that was set aside (a bad run): serp_snapshot must flag it the way /api/v1/clients/:id/serp does.
    { id: "oc2", projectId: P.id, keyword: "ceramic coating estero", locationScope: "local", locationName: "Estero,Florida,United States", device: "desktop", checkedAt: Date.now() - DAY + 9000, depth: 20, itemTypes: ["organic"], items: [{ type: "organic", rankGroup: 1, domain: "forum.invalid", url: "https://forum.invalid/t/1", title: "Forum" }], suspect: "only 1 organic result came back, 20 were asked for" },
  ],
  workItem: [], annotation: [], issue: [], "~tombstones": [],
});

async function main() {
  await startServer();
  await browserLogin();
  const seeded = await browserPut(DATA(P));
  assert.equal(seeded.status, 200, JSON.stringify(seeded.body));
  await market("POST", `run?client=${P.id}&wait=1`); // copies the hand-made checks into the market store (wait=1: in full)
  await connectMcp();
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ["set_home_point", "set_keyword_check_from"]) assert.ok(tools.includes(t), t);

  // No pin yet: the client's own listing is found in the stored map checks (free) and offered.
  const none = await call("set_home_point", { project: P.id });
  assert.equal(none.homePoint, null);
  assert.equal(none.usedForChecks, false);
  assert.deepEqual(none.candidates.map((c) => [c.cid, c.lat, c.lng, c.matchedBy]), [["42", 26.1421, -81.7948, "website"]], "found by its website; the rival is not offered");
  log("  ok: set_home_point with no arguments: the client's own listing is found in the stored map checks");

  // A dry run writes nothing; with confirm it writes a SUGGESTION: never a confirmed pin.
  const dry = await call("set_home_point", { project: P.id, listing: "42", dryRun: true });
  assert.equal(dry.wrote, false);
  assert.ok(!(await vaultTable("project"))[0].homePoint, "a dry run writes nothing");
  const noConfirm = await call("set_home_point", { project: P.id, listing: "42" });
  assert.equal(noConfirm.wrote, false, "without confirm it only says what it would do");
  const set = await call("set_home_point", { project: P.id, listing: "42", confirm: true });
  assert.equal(set.homePoint.confirmed, false);
  assert.match(set.summary || set.note || JSON.stringify(set), /confirms it in RankLens/);
  const hp = (await vaultTable("project"))[0].homePoint;
  assert.deepEqual([hp.lat, hp.lng, hp.cid, hp.placeId, hp.source], [26.1421, -81.7948, "42", "ChIJtest", "gbp"]);
  assert.equal(hp.confirmedAt, undefined, "Claude never confirms the pin: the user does, in the app");
  assert.equal((await call("set_home_point", { project: P.id })).usedForChecks, false, "until the user confirms it, checks keep using the city");
  await call("set_home_point", { project: P.id, listing: "nope" }, { expectError: true });
  await call("set_home_point", { project: P.id, lat: 200, lng: 1 }, { expectError: true });
  log("  ok: set_home_point: dry run first, a suggestion only (never confirmed), unknown listing and bad coordinates refused");

  // find: true spends; without confirm it shows the cost, and this server has no DataForSEO key so nothing can spend.
  const est = await call("set_home_point", { project: P.id, find: true });
  assert.equal(est.wrote, false);
  assert.equal(est.costUsd, 0.002);
  assert.ok(est.confirmToken, "the preview carries the server's signed quote");
  assert.equal((await call("set_home_point", { project: P.id, find: true, confirm: true })).dryRun, true, "confirm: true without the token only answers with the quote");
  await call("set_home_point", { project: P.id, find: true, confirm: true, confirmToken: est.confirmToken }, { expectError: true });
  log("  ok: find shows its cost ($0.002) first; with confirm it needs a DataForSEO key and a spend guard");

  // Where a keyword is checked from.
  await call("set_keyword_check_from", { project: P.id, keyword: "auto detailing near me", from: "home" }, { expectError: true });
  const dryFrom = await call("set_keyword_check_from", { project: P.id, keyword: "ceramic coating estero", from: "city", lat: 26.4381, lng: -81.8068, label: "Estero center", dryRun: true });
  assert.equal(dryFrom.wrote, false);
  assert.equal(dryFrom.plan.after, "Estero center");
  assert.ok(!(await vaultTable("trackedKeyword")).some((k) => k.checkFrom), "a dry run writes nothing");
  const est2 = await call("set_keyword_check_from", { project: P.id, keyword: "ceramic coating estero", from: "city", lat: 26.4381, lng: -81.8068, label: "Estero center" });
  assert.equal(est2.plan.before, "Estero, FL");
  assert.deepEqual((await vaultTable("trackedKeyword")).find((k) => k.query === "ceramic coating estero").checkFrom, { kind: "city", lat: 26.4381, lng: -81.8068, label: "Estero center" });
  await call("set_keyword_check_from", { project: P.id, keyword: "ceramic coating estero", from: "point" }, { expectError: true });
  await call("set_keyword_check_from", { project: P.id, keyword: "not tracked", from: "default" }, { expectError: true });
  const back = await call("set_keyword_check_from", { project: P.id, keyword: "ceramic coating estero", from: "default" });
  assert.equal(back.plan.checkFrom, "default");
  assert.ok(!(await vaultTable("trackedKeyword")).find((k) => k.query === "ceramic coating estero").checkFrom, "back to the automatic rule");
  log("  ok: set_keyword_check_from: dry run first, a city's point, back to default, 'the shop' refused until the user confirms the pin");

  // The user confirms the pin in the app (here: the same vault write the app makes). Now the shop can be chosen and is used.
  const meta = await (await realFetch(`${base}/__vault/meta`, { headers: { cookie } })).json();
  const cur = (await vaultTable("project"))[0];
  const put = await realFetch(`${base}/__vault/patch`, {
    method: "POST",
    headers: { cookie, "content-type": "application/json", "x-vault-base-mtime": String(meta.mtimeMs) },
    body: JSON.stringify({ ops: [{ op: "put", table: "project", keyPath: "id", row: { ...cur, homePoint: { ...cur.homePoint, confirmedAt: Date.now() } } }] }),
  });
  assert.equal(put.status, 200, await put.text());
  const used = await call("set_home_point", { project: P.id });
  assert.equal(used.usedForChecks, true);
  assert.equal(used.homePoint.confirmed, true);
  const same = await call("set_home_point", { project: P.id, listing: "42", confirm: true });
  assert.equal(same.homePoint.confirmed, true, "the same pin stays confirmed");
  // Since 2026-11-03 a confirmed pin does not move the ordinary Google checks by itself: the client's Check location (default: the city name) decides.
  const reading = await call("set_check_location", { project: P.id });
  assert.deepEqual([reading.checkLocation.mode, reading.checkLocation.nearMe, reading.checkLocation.isDefault, reading.checkLocation.pinConfirmed], ["city", "pin", true, true]);
  const dryPin = await call("set_check_location", { project: P.id, mode: "pin", dryRun: true });
  assert.equal(dryPin.wrote, false);
  assert.ok("Shop pin" in dryPin.plan.keywordsAfter, "the dry run says where the keywords would be checked from");
  assert.equal((await vaultTable("project"))[0].checkLocation, undefined, "a dry run writes nothing");
  await call("set_check_location", { project: P.id, mode: "zip" }, { expectError: true }); // no postal code on this client
  const setPin = await call("set_check_location", { project: P.id, mode: "pin" });
  assert.deepEqual(setPin.plan.to, { mode: "pin", nearMe: "pin" });
  assert.equal((await vaultTable("project"))[0].checkLocation.mode, "pin");
  const plan = await call("set_keyword_check_from", { project: P.id, keyword: "auto detailing near me", from: "home", dryRun: true });
  assert.equal(plan.plan.after, "Shop pin");
  assert.equal(plan.plan.before, "Shop pin", "with the pin as the Check location, near me is checked from the shop");
  const run = await call("run_serp_check", { project: P.id, keywords: ["auto detailing near me", "ceramic coating estero"], recheck: true });
  const g = run.plan.groups.flatMap((x) => Object.entries(x.checkedFrom));
  assert.deepEqual(Object.fromEntries(g), { "auto detailing near me": "Shop pin", "ceramic coating estero": "Estero, FL" }, "the plan says where each keyword would be checked from");
  assert.equal(run.dryRun, true, "nothing is run without confirm");
  const moved = await call("set_home_point", { project: P.id, lat: 26.15, lng: -81.79, confirm: true });
  assert.equal(moved.homePoint.confirmed, false, "moving the pin needs a new confirmation");
  log("  ok: once the user confirms the pin it is used; a moved pin needs confirming again; run_serp_check's plan shows where each keyword is checked from");

  // serp_snapshot shows where it was run from and the link to compare.
  const snap = await call("serp_snapshot", { project: P.id, keyword: "auto detailing near me" });
  assert.deepEqual(snap.checkedFrom, { kind: "city-center", label: "Naples (city center)" }, "a check stored before 2026-11-03 keeps what it was stored with");
  assert.equal(snap.checkUrl, "https://www.google.com/search?q=auto+detailing+near+me");
  assert.equal(snap.googleReportedResults, 123000);
  log("  ok: serp_snapshot shows checkedFrom, checkUrl and Google's result count");
  assert.equal(snap.suspect, undefined, "a good check carries no suspect field");
  const aside = await call("serp_snapshot", { project: P.id, keyword: "ceramic coating estero" });
  assert.equal(aside.suspect, true);
  assert.equal(aside.suspectReason, "only 1 organic result came back, 20 were asked for");
  log("  ok: serp_snapshot flags a set-aside check (suspect: true + suspectReason), like /api/v1 serp");
}

main()
  .then(() => {
    log("\nlocal point MCP check: passed");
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
