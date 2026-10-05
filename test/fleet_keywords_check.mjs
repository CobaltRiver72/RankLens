// fleet_keywords, end to end: a REAL server on a throwaway state directory with a throwaway Search Console store
// for two clients in different cities, and a real MCP client adding their keywords up. Nothing real is read.
// Run: node test/fleet_keywords_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { hashPassword } from "../server/auth.mjs";
import { addRow, clientTop, toCsv, toRows } from "../mcp/tools/fleetKeywords.mjs";
import { serviceCategory } from "../src/lib/engine/serviceCategory.ts";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PASSWORD = "fleet keywords check";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-fleetkw-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const log = (...a) => console.log(...a);

// --- the pure parts ---------------------------------------------------------------------
{
  const m = new Map();
  addRow(m, "tint near me", { query: "tint near me", impressions: 100, clicks: 5, position: 4 }, "A");
  addRow(m, "tint near me", { query: "tint near me", impressions: 300, clicks: 3, position: 8 }, "B");
  addRow(m, "=cmd()", { query: "=cmd()", impressions: 1, clicks: 0, position: 50 }, "A");
  const rows = toRows(m, 10);
  assert.equal(rows[0].impressions, 400);
  assert.equal(rows[0].clients, 2);
  assert.equal(rows[0].avgPosition, 7, "impression-weighted: (100×4 + 300×8) / 400");
  assert.equal(rows[0].topClients[0].name, "B");
  assert.equal(toRows(m, 10, 2).length, 1, "minClients");
  assert.match(toCsv(rows), /\n'=cmd\(\)/, "a formula-looking keyword stays text in a spreadsheet");
  log("  ok: sums, impression-weighted position, clients, minClients, CSV safe for spreadsheets");
  const t = clientTop([{ query: "a", clicks: 1, impressions: 900, position: 9 }, { query: "b", clicks: 50, impressions: 100, position: 2 }, { query: "c", clicks: 5, impressions: 5, position: 1 }], 2, () => "Other");
  assert.deepEqual(t.byClicks.map((r) => r.keyword), ["b", "c"]);
  assert.deepEqual(t.byImpressions.map((r) => r.keyword), ["a", "b"]);
  assert.equal(t.byClicks[0].ctrPct, 50);
  for (const [q, cat] of [["ceramic tint near me", "Window Tint"], ["xpel prime xr plus", "Window Tint"], ["xpel ppf cost", "PPF / Clear Bra"], ["clear bra naples", "PPF / Clear Bra"], ["ceramic coating near me", "Ceramic Coating"], ["boat detailing near me", "Boat & RV"], ["windshield tint", "Window Tint"], ["windshield replacement", "Auto Glass"], ["windshield protection film near me", "PPF / Clear Bra"], ["mobile detailing", "Detailing"], ["paint correction cost", "Paint Correction"], ["vinyl wrap near me", "Vinyl Wrap"], ["florida tint laws", "Window Tint"], ["graphene coating", "Ceramic Coating"], ["paintless dent repair", "Dent Repair"], ["what time is it", "Other"]])
    assert.equal(serviceCategory(q), cat, q);
  log("  ok: per-client top by clicks / by impressions; service categories (tint before coating, boat before detailing, windshield tint vs glass)");
}

let child;
let serverLog = "";
async function startServer() {
  child = spawn(process.execPath, [path.join(REPO, "server/index.mjs")], {
    env: { ...process.env, PORT: String(port), RANKLENS_PASSWORD_HASH: hashPassword(PASSWORD), RANKLENS_SESSION_SECRET: crypto.randomBytes(32).toString("hex"), RANKLENS_STATE_DIR: stateDir, RANKLENS_VAULT_DIR: "", RANKLENS_DATA_DIR: path.join(stateDir, "companion"), PUBLIC_BASE_URL: "", RANKLENS_TRUSTED_PROXIES: "0", GOOGLE_OAUTH_CLIENT_ID: "", GOOGLE_OAUTH_CLIENT_SECRET: "", RANKLENS_GSC_INGEST: "0", RANKLENS_PLACEMENT_MONITOR: "0", RANKLENS_RANK_SCHEDULER: "0", DATAFORSEO_LOGIN: "", DATAFORSEO_PASSWORD: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (c) => (serverLog += c));
  child.stderr.on("data", (c) => (serverLog += c));
  const deadline = Date.now() + 60_000;
  while (!new RegExp(`listening on :${port}\\b`).test(serverLog)) {
    if (child.exitCode !== null || Date.now() > deadline) throw new Error("server did not start:\n" + serverLog);
    await new Promise((r) => setTimeout(r, 100));
  }
}
let cookie;
const realFetch = globalThis.fetch;
let client;
async function call(name, args = {}, { expectError = false } = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "";
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 300)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

const A = { id: "p-a", name: "Alpha Detail Naples", client: "https://alpha.invalid/", gscProperty: "sc-domain:alpha.invalid", createdAt: 1, updatedAt: 1 };
const B = { id: "p-b", name: "Bravo Tint Keller", client: "https://bravo.invalid/", gscProperty: "sc-domain:bravo.invalid", createdAt: 1, updatedAt: 1 };
const DAYS = 10;

async function seedGsc() {
  const { openGscStore, toDay } = await import("../server/gscStore.mjs");
  fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
  const o = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
  assert.ok(o.ok, o.reason);
  const to = Math.floor(Date.now() / 86_400_000) - 5;
  const from = to - DAYS + 1;
  const seed = (site, perDay) => {
    const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
    for (let d = from; d <= to; d++) {
      rows.total.push({ day: d, keys: [], clicks: 1, impressions: 1, position: 1 });
      for (const [q, imp, clicks, pos] of perDay) rows.query.push({ day: d, keys: [q], clicks, impressions: imp, position: pos });
    }
    o.store.replaceDays(site, from, to, rows, () => true);
    o.store.setTracked(site, true);
  };
  seed(A.gscProperty, [["ceramic coating near me", 100, 2, 12], ["ceramic coating naples fl", 50, 3, 6], ["alpha detail naples", 80, 40, 1], ["window tint near me", 5, 0, 30]]);
  seed(B.gscProperty, [["ceramic coating near me", 70, 1, 20], ["ceramic coating keller tx", 40, 2, 5], ["window tint near me", 30, 1, 9], ["bravo tint", 60, 30, 1]]);
  o.store.close();
  return { from: new Date(from * 86_400_000).toISOString().slice(0, 10), to: new Date(to * 86_400_000).toISOString().slice(0, 10) };
}

async function main() {
  const range = await seedGsc();
  await startServer();
  const login = await realFetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ password: PASSWORD }), redirect: "manual" });
  cookie = login.headers.getSetCookie().find((c) => c.startsWith("rl_session=")).split(";")[0];
  const data = { project: [A, B], "~tombstones": [] };
  const put = await realFetch(`${base}/__vault/snapshot`, { method: "PUT", headers: { cookie, "content-type": "application/json", "content-encoding": "gzip", "x-vault-counts": JSON.stringify({ project: 2, "~tombstones": 0 }) }, body: zlib.gzipSync(JSON.stringify(data)) });
  assert.equal(put.status, 200, await put.text());
  const reg = [A, B].map((p) => ({ clientId: p.id, projectId: p.id, name: p.name, domain: new URL(p.client).hostname, gscProperty: p.gscProperty, rules: { brandTerms: p.id === A.id ? ["alpha detail"] : ["bravo tint"], cities: p.id === A.id ? ["naples"] : ["keller"] } }));
  const sync = await realFetch(`${base}/api/companion/v1/clients/sync`, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify({ clients: reg }) });
  assert.equal(sync.status, 200, await sync.text());

  process.env.RANKLENS_URL = base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [x, y] = InMemoryTransport.createLinkedPair();
  await server.connect(x);
  client = new Client({ name: "fleet-check", version: "1" });
  await client.connect(y);

  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-fleetkw-out-"));
  const r = await call("fleet_keywords", { start: range.from, end: range.to, outDir });
  assert.equal(r.clientsRead.length, 2);
  assert.equal(r.topKeywords[0].keyword, "ceramic coating near me");
  assert.equal(r.topKeywords[0].impressions, 170 * DAYS, "added up across both clients");
  assert.equal(r.topKeywords[0].clients, 2);
  assert.ok(!r.topKeywords.some((k) => /alpha detail|bravo tint$/.test(k.keyword)), "each client's own brand left out");
  const pat = r.topPatterns.find((p) => p.keyword === "ceramic coating {city}");
  assert.ok(pat, JSON.stringify(r.topPatterns.map((p) => p.keyword)));
  assert.equal(pat.impressions, 90 * DAYS, "naples fl + keller tx are one pattern");
  assert.equal(pat.clients, 2);
  const svc = r.topServices.find((p) => p.keyword === "ceramic coating");
  assert.equal(svc.impressions, 260 * DAYS, "the service: near me + every city");
  assert.equal(r.topServices.find((p) => p.keyword === "window tint").clients, 2);
  assert.ok(fs.readFileSync(r.files.patterns, "utf8").includes("ceramic coating {city}"));
  const coat = r.categories.find((c) => c.category === "Ceramic Coating");
  assert.equal(coat.impressions, 260 * DAYS);
  assert.equal(coat.clicks, 8 * DAYS);
  assert.equal(coat.clients, 2);
  assert.equal(coat.topKeywords[0].keyword, "ceramic coating near me");
  assert.equal(r.categories[0].category, "Ceramic Coating", "biggest category first");
  assert.equal(r.categories.find((c) => c.category === "Window Tint").impressions, 35 * DAYS);
  const alpha = r.perClient.find((p) => p.client === A.name);
  assert.equal(alpha.topByClicks[0].keyword, "ceramic coating naples fl", "most clicks, brand left out");
  assert.equal(alpha.topByImpressions[0].keyword, "ceramic coating near me");
  assert.equal(alpha.topByImpressions[0].category, "Ceramic Coating");
  assert.equal(alpha.totals.impressions, 155 * DAYS);
  assert.equal(alpha.categories["Window Tint"].impressions, 5 * DAYS);
  const pc = fs.readFileSync(r.files.perClient, "utf8");
  assert.match(pc, /Bravo Tint Keller,top by clicks,1,ceramic coating keller tx,Ceramic Coating/);
  assert.match(fs.readFileSync(r.files.categories, "utf8"), /Window Tint,window tint near me,350,10,/);
  const one = await call("fleet_keywords", { start: range.from, end: range.to, perClient: 1 });
  assert.equal(one.perClient[0].topByClicks.length, 1);
  const shared = await call("fleet_keywords", { start: range.from, end: range.to, minClients: 2 });
  assert.ok(shared.topKeywords.every((k) => k.clients >= 2));
  const withBrand = await call("fleet_keywords", { start: range.from, end: range.to, includeBranded: true });
  assert.ok(withBrand.topKeywords.some((k) => k.keyword === "alpha detail naples"));
  await call("fleet_keywords", { outDir: "relative/dir" }, { expectError: true });
  await call("fleet_keywords", { outDir: "/etc/ranklens" }, { expectError: true });
  fs.rmSync(outDir, { recursive: true, force: true });
  log("  ok: fleet_keywords — exact, pattern ({city}) and service across clients, categories and each client's top lists, brands left out unless asked, minClients, CSV files only to a safe folder");
}

main()
  .then(() => {
    log("\nfleet keywords check: passed");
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
