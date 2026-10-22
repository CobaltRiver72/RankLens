// Round 7 acceptance 6, on the REAL fixture: SFSC's August 2026 press-release wave
// (test/fixtures/sfsc_pr_wave_2026_08.json: 24 URLs of ONE release, read from SFSC's backlink
// data). They are entered as syndication URLs through the MCP on a REAL server with a throwaway
// state directory; the network is an in-process fake (no real site is fetched), and the pages
// are laid out the way the fixture says they are: 23 on one /article/<slug>/<id> network template,
// the 24th (financialcontent) on its own.
//
// Expected: 24 placements, each with a control-test result, and the report shows ONE independent
// source (one release, one distribution partner) beside the 24 total.
// Run: node test/pr_wave_fixture_check.mjs        (mcp/node_modules installed)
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
const PASSWORD = "pr wave check";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-prwave-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const log = (...a) => console.log(...a);
const VERBOSE = !!process.env.VERBOSE;



import { readFileSync } from "node:fs";
const FIX = JSON.parse(readFileSync(path.join(REPO, "test/fixtures/sfsc_pr_wave_2026_08.json"), "utf8"));
const P = { id: "p-sfsc", name: "So Fresh So Clean Detailers (test copy)", client: FIX.target, createdAt: 1, updatedAt: 1, ...UNLOCKED };

// --- the fake network -----------------------------------------------------------
const blocks = (n, kind) => Array.from({ length: n }, (_, i) => `<div class="${kind}-b${i % 2 ? "x" : "y"}"><ul class="${kind}-l"></ul></div><section class="${kind}-s${i}"></section>`).join("");
const tpl = (kind, inner) =>
  `<html><head><meta name="generator" content="${kind}"></head><body class="b"><header class="${kind}-head"><nav class="${kind}-nav"><ul class="menu"></ul></nav>${blocks(6, `${kind}-top`)}</header>
<main class="${kind}-main"><article class="${kind}-post">${inner}</article><aside class="${kind}-side"><div class="w"></div><form class="s"></form></aside></main>
<footer class="${kind}-foot"><div class="cols"><ul class="l"></ul></div><div class="c"></div>${blocks(6, `${kind}-bot`)}</footer></body></html>`;
const linkHtml = (rel) => `<p>${FIX.release}. Learn about <a href="${FIX.target}"${rel === "nofollow" ? ' rel="nofollow"' : ""}>${FIX.anchor}</a> from the team.</p>`;
const pageFor = new Map(); // url -> html
for (const u of FIX.urls) {
  const networkTemplate = /\/article\/[^/]+\/[0-9a-f]{24}$/.test(new URL(u.url).pathname);
  pageFor.set(u.url, tpl(networkTemplate ? "gatehouse" : "fincontent", linkHtml(u.rel)));
}
const counters = { client: 0, controls: 0, pages: 0 };
const fakeFetch = async (url) => {
  const u = new URL(url);
  const html = { "content-type": "text/html" };
  if (u.host.endsWith("sofreshsocleandetailers.com")) {
    counters.client++;
    return new Response("", { status: 200 });
  }
  if (u.pathname.includes("ranklens-control-")) {
    counters.controls++;
    return new Response("not found", { status: 404 }); // every host here answers an invented URL honestly
  }
  const page = pageFor.get(url) ?? pageFor.get(url.replace(/\/$/, ""));
  if (page) {
    counters.pages++;
    return new Response(page, { status: 200, headers: html });
  }
  return new Response("nope", { status: 404 });
};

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
  pr.checkNetwork.fetchImpl = fakeFetch;
  pr.checkNetwork.guard = async () => {};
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

async function main() {
  await startServer();
  await browserLogin();
  const seeded = await browserPut({ project: [P], workItem: [], annotation: [], linkPlanItem: [], prRelease: [], syndication: [], "~tombstones": [] });
  assert.equal(seeded.status, 200, JSON.stringify(seeded.body));
  await connectMcp();
  assert.equal(FIX.urls.length, 24, "the fixture has the 24 URLs");

  // The release, approved on the user's say-so (quoted), with its distribution partner.
  const created = await call("create_pr_release", {
    project: P.id,
    month: "2026-08",
    headline: FIX.release,
    body: "Naples auto detailers now offer advanced paint protection film. Test copy for the acceptance run.",
    links: [{ url: FIX.target, anchor: FIX.anchor }],
    distributionService: FIX.distribution.service,
    evidence: "acceptance 6 fixture",
  });
  const rid = created.release.id;
  await call("update_pr_release", { releaseId: rid, facts: [{ fact: "SFSC serves Naples", pass: true, evidenceUrl: FIX.target }], distribution: { sentAt: FIX.distribution.sentAt } });
  await call("approve_pr_release", { releaseId: rid, approvedBy: "Kalraj", confirm: true, evidence: 'test: "yes, approve"' });

  // The wave, as the 24 URLs of the fixture.
  const wave = await call("add_syndication_urls", { project: P.id, releaseId: rid, urls: FIX.urls.map((u) => u.url), publishedAt: FIX.distribution.sentAt });
  log(`  ${wave.summary}`);
  assert.equal(wave.checked, true);
  assert.equal(wave.newPlacements, 24, "all 24 entered");
  assert.deepEqual(wave.rejected ?? [], []);
  assert.ok(wave.placements.every((p) => p.statusCode === 200), "each page was read");
  assert.ok(wave.placements.every((p) => p.control === "honest-404"), "each has a control-test result");
  assert.ok(counters.controls >= 1 && counters.controls <= 24, `control tests ran per host folder (${counters.controls})`);

  const rep = await call("pr_syndication_report", { project: P.id, month: "2026-08" });
  log(`  ${rep.headline}`);
  assert.equal(rep.totals.totalPlacements, 24, "24 placements in total");
  assert.equal(rep.totals.live, 24, "the link is on every page (one is nofollow, still live)");
  assert.equal(rep.totals.liveDofollow, 23, "the Holliston page is nofollow");
  assert.equal(rep.totals.independentSources, 1, "ONE release, one distribution partner: one independent source, not 24");
  assert.equal(rep.networks.length, 1);
  assert.equal(rep.networks[0].placements, 24);
  assert.equal(rep.networks[0].distributionPartner, FIX.distribution.service);
  assert.match(rep.headline, /24 placements, 24 live, from 1 independent source/);
  assert.ok(rep.placements.every((p) => p.control && "indexed" in p && "statusCode" in p && "firstSeenAt" in p && "lastCheckedAt" in p), "the report has every column");
  const nof = rep.placements.filter((p) => p.rel && p.rel !== "dofollow");
  assert.equal(nof.length, 1);
  assert.ok(nof[0].url.includes("hollistontownnews"));
  assert.ok(counters.client < 24 * 4, `the client's own link was followed from a cache (${counters.client} fetches for 24 pages)`);

  // The same 24 URLs entered a second time are the same placements.
  const again = await call("add_syndication_urls", { project: P.id, releaseId: rid, urls: FIX.urls.map((u) => u.url) });
  assert.equal(again.newPlacements, 0);
  assert.equal(again.alreadyRecorded, 24);
  assert.equal((await vaultTable("syndication")).length, 24, "no duplicates in the vault");
  log("  ok: acceptance 6 — 24 URLs of one release: 24 placements, each with a control test, 1 independent source");
}

main()
  .then(() => {
    log("\nPR wave fixture check: passed");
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
