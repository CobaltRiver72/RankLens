// Monthly PR end to end (round 7, session C; acceptance 6): a REAL server on a
// throwaway state directory, a real MCP client, and an "August wave" of
// syndication URLs checked against a fake network. No real site is fetched:
// the MCP's check network is swapped for an in-process fake (checkNetwork).
//
// Covers: versioned releases, the fact check, the approval preview and confirm,
// the copy lock on the SERVER (a raw patch is refused), the agency-name rule,
// bulk syndication with a 404 control test per host, networks, and the report
// with independent sources beside total placements; a lost link is dated.
//
// Run: node test/pr_mcp_check.mjs        (mcp/node_modules installed)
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
const PASSWORD = "pr check";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-pr-"));
const port = 20000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const log = (...a) => console.log(...a);
const VERBOSE = !!process.env.VERBOSE;

const P = { id: "p-sfsc", name: "SFSC Test Detailers", client: "https://www.sfsc-test.invalid/", createdAt: 1, updatedAt: 1, ...UNLOCKED };

// --- the fake network -----------------------------------------------------------
const CLIENT = "https://www.sfsc-test.invalid/ceramic-coating/";
const link = (rel = "") => `<p>Read about <a href="${CLIENT}"${rel ? ` rel="${rel}"` : ""}>ceramic coating</a> here.</p>`;
const blocks = (n, kind) => Array.from({ length: n }, (_, i) => `<div class="${kind}-b${i % 2 ? "x" : "y"}"><ul class="${kind}-l"></ul></div><section class="${kind}-s${i}"></section>`).join("");
const tpl = (kind, inner) =>
  `<html><head><meta name="generator" content="${kind}"></head><body class="b"><header class="${kind}-head"><nav class="${kind}-nav"><ul class="menu"></ul></nav>${blocks(6, `${kind}-top`)}</header>
<main class="${kind}-main"><article class="${kind}-post">${inner}</article><aside class="${kind}-side"><div class="w"></div><form class="s"></form></aside></main>
<footer class="${kind}-foot"><div class="cols"><ul class="l"></ul></div><div class="c"></div>${blocks(6, `${kind}-bot`)}</footer></body></html>`;
// host -> { soft?: true (answers 200 to anything), pages: { path: { html, status? } } }
const SITES = {
  "a-news.test": { pages: { "/pr": { html: tpl("wire", link()) } } },
  "b-daily.test": { pages: { "/pr": { html: tpl("wire", link()) } } },
  "c-times.test": { pages: { "/pr": { html: tpl("wire", link()) } } },
  "soft.test": { soft: true, pages: { "/pr": { html: tpl("softy", link()) }, "/ghost": { html: "<p>Sorry, nothing here. Try our home page.</p>" } } },
  "gone.test": { pages: { "/pr": { status: 404, html: "gone" } } },
  "indie.test": { pages: { "/review": { html: tpl("indie", link()) } } },
  "blog-x.test": { pages: { "/post": { html: tpl("blogcms", link()) } } },
  "blog-y.test": { pages: { "/post": { html: tpl("blogcms", link()) } } },
  "nofollow.test": { pages: { "/pr": { html: tpl("nof", link("nofollow")) } } },
};
// Each bulk site has a skeleton of its own (class names with digits are ignored by the fingerprint, so the kind is spelled in letters).
const letters = (i) => String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26));
for (let i = 0; i < 60; i++) SITES[`bulk${i}.test`] = { pages: { "/pr": { html: tpl(`site${letters(i)}`, link()) } } };
const counters = { client: 0, controls: 0 };
const fakeFetch = async (url) => {
  const u = new URL(url);
  const html = { "content-type": "text/html" };
  if (u.host.endsWith("sfsc-test.invalid")) {
    counters.client++;
    return new Response("", { status: 200 });
  }
  if (u.pathname.includes("ranklens-control-")) counters.controls++;
  const site = SITES[u.host];
  if (!site) throw new Error(`ENOTFOUND ${u.host}`);
  const page = site.pages[u.pathname];
  if (page) return new Response(page.html, { status: page.status ?? 200, headers: html });
  return site.soft ? new Response("<p>Not found, but here is the home page</p>", { status: 200, headers: html }) : new Response("nope", { status: 404 });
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

const BODY = "SFSC Test Detailers in San Diego now offers ceramic coating for every vehicle they detail. Owner Jess Carter says the coating lasts for years.";

async function main() {
  await startServer();
  await browserLogin();
  const seeded = await browserPut({ project: [P], workItem: [], annotation: [], linkPlanItem: [], prRelease: [], syndication: [], "~tombstones": [] });
  assert.equal(seeded.status, 200, JSON.stringify(seeded.body));
  await connectMcp();
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ["create_pr_release", "update_pr_release", "approve_pr_release", "add_syndication_urls", "list_pr_releases", "pr_syndication_report"]) assert.ok(tools.includes(t), t);

  // 1. A release, as a draft. The agency's name is refused.
  log("\n1. Create a release");
  const bad = await call("create_pr_release", { project: P.id, month: "2026-08", headline: "SFSC Test adds ceramic coating", body: `${BODY} Written by Shop Positioner.`, links: [{ url: CLIENT, anchor: "ceramic coating" }] }, { expectError: true });
  assert.match(bad.error, /agency's name/i);
  await call("create_pr_release", { project: P.id, month: "2026-08" }, { expectError: true });
  const dry = await call("create_pr_release", { project: P.id, month: "2026-08", headline: "SFSC Test adds ceramic coating", body: BODY, links: [{ url: CLIENT, anchor: "ceramic coating" }], distributionService: "EIN Presswire", dryRun: true });
  assert.equal(dry.wrote, false);
  assert.equal((await vaultTable("prRelease")).length, 0, "a dry run wrote nothing");
  const created = await call("create_pr_release", { project: P.id, month: "2026-08", headline: "SFSC Test adds ceramic coating", body: BODY, links: [{ url: CLIENT, anchor: "ceramic coating" }], distributionService: "EIN Presswire", evidence: "SOP-PR", dedupeKey: "aug-2026" });
  const v1 = created.release.id;
  assert.equal(created.release.version, 1);
  assert.equal(created.release.status, "draft");
  assert.equal((await call("create_pr_release", { project: P.id, month: "2026-08", headline: "x", body: "y", dedupeKey: "aug-2026" })).changes[0].status, "exists", "the same dedupeKey is the same release");
  await call("create_pr_release", { project: P.id, month: "2026-08", headline: "another", body: "draft" }, { expectError: true }); // a draft already exists
  log("  ok: draft v1; agency name refused; dry run; dedupe; one draft per month");

  // 2. Placements can't attach to a draft. Fact check, approval preview, confirm.
  log("\n2. Fact check and approval");
  const early = await call("add_syndication_urls", { project: P.id, releaseId: v1, urls: ["https://a-news.test/pr"] }, { expectError: true });
  assert.match(early.error, /draft/);
  const pv = await call("approve_pr_release", { releaseId: v1, approvedBy: "Kalraj" });
  assert.equal(pv.preview, true);
  assert.equal(pv.wrote, false);
  assert.ok(pv.warnings.some((w) => /fact check/i.test(w)), "no fact check is a warning, not a block");
  await call("approve_pr_release", { releaseId: v1, approvedBy: "Claude", confirm: true, evidence: "yes" }, { expectError: true });
  const noYes = await call("approve_pr_release", { releaseId: v1, approvedBy: "Kalraj", confirm: true }, { expectError: true });
  assert.match(noYes.error, /yes, quoted/i, "approving through the MCP needs the user's yes as evidence");
  const noEvidence = await call("update_pr_release", { releaseId: v1, facts: [{ fact: "Owner is Jess Carter", pass: true }] }, { expectError: true });
  assert.match(noEvidence.error, /evidence URL/i, "a passing fact without evidence is refused");
  await call("update_pr_release", { releaseId: v1, facts: [{ fact: "Owner is Jess Carter", pass: true, evidenceUrl: "not a url" }] }, { expectError: true });
  const failed = await call("update_pr_release", { releaseId: v1, facts: [{ fact: "Owner is Jess Carter", pass: true, evidenceUrl: "https://sfsc-test.invalid/about" }, { fact: "Coating lasts for years", pass: false, note: "the site says 5 years" }] });
  assert.equal(failed.release.factCheck.result, "fail");
  const blocked = await call("approve_pr_release", { releaseId: v1, approvedBy: "Kalraj", confirm: true, evidence: '"yes, approve it"' }, { expectError: true });
  assert.match(blocked.error, /fact check failed/i);
  const edited = await call("update_pr_release", { releaseId: v1, body: BODY.replace("for years", "for up to 5 years") });
  assert.equal(edited.release.factCheck, null, "a copy edit drops the fact check");
  assert.match(edited.summary, /fact check was dropped/);
  const passed = await call("update_pr_release", { releaseId: v1, facts: [{ fact: "Owner is Jess Carter", pass: true, evidenceUrl: "https://sfsc-test.invalid/about" }, { fact: "Coating lasts up to 5 years", pass: true, evidenceUrl: "https://sfsc-test.invalid/ceramic-coating/" }] });
  assert.equal(passed.release.factCheck.result, "pass");
  const approved = await call("approve_pr_release", { releaseId: v1, approvedBy: "Kalraj", confirm: true, evidence: 'Kalraj in chat: "yes, approve the August release"' });
  assert.equal(approved.release.status, "approved");
  assert.equal(approved.release.approvedBy, "Kalraj");
  assert.equal(approved.release.approvedVia, "mcp");
  assert.equal((await vaultTable("prRelease")).find((r) => r.id === v1).approvalEvidence, 'Kalraj in chat: "yes, approve the August release"');
  assert.equal(approved.release.locked, true);
  log("  ok: preview writes nothing; Claude can't approve as itself; a failed fact check blocks; a copy edit drops the check; approved and locked");

  // 3. The lock, on the tool and on the server.
  log("\n3. The copy lock");
  const locked = await call("update_pr_release", { releaseId: v1, headline: "A different headline" }, { expectError: true });
  assert.match(locked.error, /locked/);
  const row = (await vaultTable("prRelease")).find((r) => r.id === v1);
  const raw = await rawPatch([{ op: "put", table: "prRelease", keyPath: "id", row: { ...row, body: "rewritten behind the tool's back" } }]);
  assert.equal(raw.status, 409, "the server refuses an edit to an approved release's copy");
  assert.equal(raw.body.code, "placement-rule");
  assert.match(JSON.stringify(raw.body.violations), /locked/);
  const rawOk = await rawPatch([{ op: "put", table: "prRelease", keyPath: "id", row: { ...row, distribution: { service: "EIN Presswire", cost: 99, currency: "USD" } } }]);
  assert.equal(rawOk.status, 200, "distribution is not part of the locked copy");
  log("  ok: tool refuses; a raw patch is 409 placement-rule; cost and distribution stay editable");

  // 4. The August wave.
  log("\n4. The August wave");
  const wave = await call("add_syndication_urls", {
    project: P.id,
    text: `https://a-news.test/pr, https://b-daily.test/pr
           https://c-times.test/pr
           https://soft.test/pr
           https://soft.test/ghost
           https://gone.test/pr
           not a url
           https://www.a-news.test/pr/`,
    publishedAt: "2026-08-04",
  });
  assert.equal(wave.checked, true);
  assert.equal(wave.release.id, v1);
  assert.equal(wave.newPlacements, 6);
  assert.ok(!wave.warnings.some((w) => /No distribution partner/.test(w)), "the release has a distribution service");
  assert.ok(wave.warnings.some((w) => /not counted as live/.test(w)));
  assert.ok(wave.placements.every((p) => p.indexed === "unknown"), "indexed is unknown until a check says otherwise");
  assert.equal(wave.duplicatesInInput, 1, "www and a trailing slash are the same page");
  assert.deepEqual(wave.rejected.map((r) => r.text), ["not", "a", "url"]);
  const st = Object.fromEntries(wave.placements.map((p) => [p.url.replace("https://", ""), p]));
  assert.equal(st["a-news.test/pr"].statusCode, 200);
  assert.equal(st["a-news.test/pr"].state, "live");
  assert.equal(st["a-news.test/pr"].control, "honest-404");
  assert.equal(st["soft.test/pr"].state, "live-unverified", "a link on a host that 200s everything is not live");
  assert.equal(st["soft.test/pr"].control, "soft-200");
  assert.equal(st["soft.test/ghost"].state, "suspect-soft-404", "a 200 with no link on a host that 200s everything is not live");
  assert.equal(st["gone.test/pr"].state, "gone");
  const organic = await call("add_syndication_urls", { project: P.id, urls: ["https://indie.test/review", "https://blog-x.test/post", "https://blog-y.test/post", "https://nofollow.test/pr"], organic: true, publishedAt: "2026-08-20" });
  assert.equal(organic.newPlacements, 4);
  assert.ok(st["a-news.test/pr"].target?.includes("sfsc-test.invalid"), "the target is reported");
  assert.ok(st["a-news.test/pr"].firstSeenAt && st["a-news.test/pr"].lastCheckedAt);
  log(`  ok: ${wave.summary}`);

  // 5. The report: total beside independent.
  log("\n5. The report");
  const rep = await call("pr_syndication_report", { project: P.id });
  assert.equal(rep.month, "2026-08");
  assert.equal(rep.totals.totalPlacements, 10);
  assert.equal(rep.totals.live, 7);
  assert.equal(rep.totals.liveUnverified, 1, "soft.test/pr: a link on a host that 200s everything");
  assert.equal(rep.totals.liveDofollow, 6, "the nofollow page is live but not counted as dofollow");
  assert.equal(rep.totals.gone, 1);
  assert.equal(rep.totals.unverified, 1);
  assert.equal(rep.totals.independentSources, 4, "the EIN wave, the two blogs on one template, the indie page, the nofollow page");
  assert.equal(rep.totals.independentLive, 4);
  assert.match(rep.headline, /10 placements, 7 live, from 4 independent sources\. \(1 more can't be verified\.\)/);
  assert.ok(rep.placements.every((p) => p.indexed === "unknown" && "statusCode" in p && "firstSeenAt" in p && "lastCheckedAt" in p && "target" in p), "indexed, status code, target, first seen and last checked are all in the report");
  assert.ok(rep.placements.every((p) => p.control), "every placement has a control-test result");
  assert.deepEqual(rep.unreliableHosts, ["soft.test"]);
  const blog = rep.networks.find((n) => n.domains.includes("blog-x.test"));
  assert.deepEqual(blog.why, ["template+week"]);
  const wireNet = rep.networks.find((n) => n.domains.includes("a-news.test"));
  assert.equal(wireNet.placements, 6);
  assert.deepEqual(wireNet.why.includes("same-partner"), true);
  assert.equal(wireNet.distributionPartner, "EIN Presswire", "the release's service is the partner");
  assert.equal(rep.placements.find((p) => p.url.includes("indie.test")).network !== wireNet.id, true);
  log(`  ok: ${rep.headline}`);

  // 6. A link taken out: re-adding re-checks and dates the loss.
  log("\n6. A lost link");
  SITES["b-daily.test"].pages["/pr"].html = tpl("wire", "<p>The article, with the link removed.</p>");
  const again = await call("add_syndication_urls", { project: P.id, urls: ["https://b-daily.test/pr"] });
  assert.equal(again.alreadyRecorded, 1);
  assert.equal(again.placements[0].state, "link-missing");
  assert.ok(again.placements[0].lostAt, "the date it was lost is recorded");
  const syn = (await vaultTable("syndication")).find((s) => s.url === "https://b-daily.test/pr");
  assert.ok(syn.lostAt && syn.firstSeenAt && syn.lostAt >= syn.firstSeenAt);
  assert.equal(syn.createdBy, "claude");
  assert.ok(syn.networkGroup && syn.templateFingerprint && syn.controlTest?.answersEverything === false);
  const rep2 = await call("pr_syndication_report", { project: P.id });
  assert.equal(rep2.totals.live, 6);
  assert.equal(rep2.totals.linkMissing, 1);
  log("  ok: link-missing with a lostAt; report moves to 6 live");

  // 7. A new version, and supersession.
  log("\n7. Version 2");
  const v2 = await call("create_pr_release", { project: P.id, month: "2026-08", headline: "SFSC Test adds ceramic coating and PPF", boilerplate: "About SFSC Test." });
  assert.equal(v2.release.version, 2);
  assert.equal(v2.release.previousId, v1);
  assert.equal(v2.release.factCheck, null, "a new version starts without a fact check");
  assert.match(v2.summary, /headline/);
  // an empty string clears an optional field
  const cleared = await call("update_pr_release", { releaseId: v2.release.id, boilerplate: "" });
  assert.equal((await vaultTable("prRelease")).find((r) => r.id === v2.release.id).boilerplate, undefined, "boilerplate can be cleared");
  assert.ok(cleared.release);
  const a2 = await call("approve_pr_release", { releaseId: v2.release.id, approvedBy: "Kalraj", confirm: true, evidence: '"go ahead with v2"' });
  assert.match(a2.summary, /Superseded: version 1/);
  assert.ok(a2.release.findings.some((f) => f.check === "fact-statement"), "approved without a fact check is recorded");
  const list = await call("list_pr_releases", { project: P.id });
  assert.deepEqual(list.releases.map((r) => [r.version, r.status]), [[2, "approved"], [1, "superseded"]]);
  assert.equal(list.releases.find((r) => r.version === 1).placements, 10, "the placements stay with the version they were published under");
  const rep3 = await call("pr_syndication_report", { project: P.id });
  assert.equal(rep3.totals.totalPlacements, 10, "the month's report still counts them");
  await call("update_pr_release", { releaseId: v1, status: "sent", confirm: true, evidence: '"sent"' }, { expectError: true }); // superseded
  // Claude does not mark a release sent on its own
  const noConfirm = await call("update_pr_release", { releaseId: a2.release.id, status: "sent" }, { expectError: true });
  assert.match(noConfirm.error, /user's decision/);
  await call("update_pr_release", { releaseId: a2.release.id, status: "sent", confirm: true }, { expectError: true });
  const sent = await call("update_pr_release", { releaseId: a2.release.id, status: "sent", confirm: true, evidence: 'Kalraj: "it went out this morning"', distribution: { sentAt: "2026-08-03" } });
  assert.equal(sent.release.status, "sent");
  const sentRow = (await vaultTable("prRelease")).find((r) => r.id === a2.release.id);
  assert.equal(sentRow.sentVia, "mcp");
  assert.match(sentRow.sentEvidence, /went out this morning/);
  await call("update_pr_release", { releaseId: a2.release.id, status: "sent", confirm: true, evidence: "again" }, { expectError: true });
  log("  ok: v2 is a new draft, approval supersedes v1, status only moves forward, sent needs the user's yes");

  // 8. Placements of the later version join the month's networks; stored groups agree with the report.
  log("\n8. The month, across versions");
  const more = await call("add_syndication_urls", { project: P.id, releaseId: a2.release.id, urls: ["https://bulk0.test/pr"] });
  assert.equal(more.release.id, a2.release.id);
  const repM = await call("pr_syndication_report", { project: P.id });
  assert.equal(repM.totals.totalPlacements, 11);
  const netById = Object.fromEntries(repM.placements.map((p) => [p.url, p.network]));
  const stored = await vaultTable("syndication");
  for (const row of stored) assert.equal(row.networkGroup, netById[row.url], `the stored group of ${row.url} is the report's`);
  assert.equal(netById["https://bulk0.test/pr"], netById["https://a-news.test/pr"], "v2 carries the same distributor: the same network as v1's wave");
  log("  ok: stored networkGroup == the report's network for every placement, across versions");

  // 9. A long batch: saved in chunks, control tests per folder, the client's links followed once.
  log("\n9. A long batch");
  counters.client = 0;
  counters.controls = 0;
  const bulk = Array.from({ length: 60 }, (_, i) => `https://bulk${i}.test/pr`).filter((u) => u !== "https://bulk0.test/pr");
  const big = await call("add_syndication_urls", { project: P.id, releaseId: a2.release.id, urls: bulk, organic: true, publishedAt: "2026-08-25" });
  assert.equal(big.newPlacements, 59);
  assert.equal(big.remainingUrls, undefined, "everything was checked inside the deadline");
  assert.ok(counters.client <= 2, `the client's link was followed ${counters.client} times for 59 pages (once per distinct request, not per page)`);
  assert.equal(counters.controls, 59, "one control test per host folder");
  assert.ok((await vaultTable("syndication")).length >= 70, "every chunk was saved");
  assert.ok(big.warnings.every((w) => !/No distribution partner/.test(w)));
  // each bulk host has its own template: they are organic, independent sources
  const repB = await call("pr_syndication_report", { project: P.id });
  assert.equal(repB.totals.totalPlacements, 70);
  assert.ok(repB.totals.independentSources >= 60, "59 organic pickups on 59 sites are independent sources");
  log(`  ok: 59 URLs in ${Math.ceil(59 / 25)} chunks; ${counters.controls} control tests, ${counters.client} client fetches`);

  // 10. A release with no distribution service: placements not marked organic count as one source, with a warning.
  log("\n10. Origin unknown");
  const sep = await call("create_pr_release", { project: P.id, month: "2026-09", headline: "SFSC Test in September", body: BODY, links: [{ url: CLIENT, anchor: "ceramic coating" }] });
  await call("update_pr_release", { releaseId: sep.release.id, facts: [{ fact: "Owner is Jess Carter", pass: true, evidenceUrl: "https://sfsc-test.invalid/about" }] });
  await call("approve_pr_release", { releaseId: sep.release.id, approvedBy: "Kalraj", confirm: true, evidence: '"yes"' });
  const unk = await call("add_syndication_urls", { project: P.id, releaseId: sep.release.id, urls: ["https://indie.test/review", "https://blog-x.test/post", "https://nofollow.test/pr"] });
  assert.ok(unk.warnings.some((w) => /No distribution partner/.test(w)), "the tool warns");
  const repU = await call("pr_syndication_report", { project: P.id, month: "2026-09" });
  assert.equal(repU.totals.totalPlacements, 3);
  assert.equal(repU.totals.independentSources, 1, "three placements of unknown origin are ONE source, not three");
  assert.equal(repU.totals.unassignedPlacements, 3);
  assert.ok(repU.warnings.some((w) => /no distribution partner/.test(w) && /organic: true/.test(w)));
  const fixed = await call("add_syndication_urls", { project: P.id, releaseId: sep.release.id, urls: ["https://indie.test/review", "https://nofollow.test/pr"], organic: true });
  assert.equal(fixed.newPlacements, 0);
  const repF = await call("pr_syndication_report", { project: P.id, month: "2026-09" });
  assert.equal(repF.totals.independentSources, 3, "marking two of them organic splits them out: each organic pickup, and the one of unknown origin");
  assert.equal(repF.totals.unassignedPlacements, 1);
  log("  ok: unknown origin is one source with a warning; saying organic splits it out");

  // 11. Re-adding with organic clears the old partner, and a partner clears organic.
  log("\n11. Organic and partner on a re-add");
  const rowOf = async () => (await vaultTable("syndication")).find((r) => r.prReleaseId === a2.release.id && r.url === "https://a-news.test/pr");
  await call("add_syndication_urls", { project: P.id, releaseId: a2.release.id, urls: ["https://a-news.test/pr"] });
  assert.equal((await rowOf()).distributionPartner, "EIN Presswire", "the release's service by default");
  await call("add_syndication_urls", { project: P.id, releaseId: a2.release.id, urls: ["https://a-news.test/pr"], organic: true });
  assert.equal((await rowOf()).distributionPartner, undefined, "organic: the old partner is cleared");
  assert.equal((await rowOf()).organic, true);
  await call("add_syndication_urls", { project: P.id, releaseId: a2.release.id, urls: ["https://a-news.test/pr"], distributionPartner: "OpenPR" });
  assert.equal((await rowOf()).distributionPartner, "OpenPR");
  assert.equal((await rowOf()).organic, undefined, "a partner means it was distributed");
  log("  ok");

  log("\nPR checks passed");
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
