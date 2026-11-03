// Competitors per keyword and the rank schedule, end to end (docs/COMPETITOR-PLAN.md, Phase 1): a REAL server on a
// throwaway state directory (no DataForSEO key: nothing can spend), hand-made SERP checks in the vault copied into
// the market store, and a real MCP client choosing competitors and setting a schedule. Nothing real is read.
// Run: node test/competitors_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { hashPassword } from "../server/auth.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const PASSWORD = "competitor check";
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-competitors-"));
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
  client = new Client({ name: "competitor-check", version: "1" });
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

const P = { id: "p-comp", name: "Competitor Test Detailer", client: "https://client.invalid/", createdAt: 1, updatedAt: 1 };
const kw = (query, extra = {}) => ({ id: `${P.id}|${query}`, projectId: P.id, query, status: "active", addedAt: 1, location: "Naples, FL", tier: "money", ...extra });
const organic = (domains) => domains.map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/ceramic/`, title: `Title ${d}` }));
const check = (id, keyword, at, domains) => ({ id, projectId: P.id, keyword, locationScope: "local", locationName: "Naples,Florida,United States", device: "desktop", checkedAt: at, depth: 20, items: organic(domains), itemTypes: ["organic"] });

async function main() {
  await startServer();
  await browserLogin();
  const now = Date.now();
  const seeded = await browserPut({
    project: [P],
    trackedKeyword: [kw("ceramic coating naples"), kw("ppf naples"), kw("no location", { location: undefined })],
    serpCheck: [
      check("m1", "ceramic coating naples", now - 3 * DAY, ["www.yelp.com", "rival.invalid", "client.invalid", "other.invalid"]),
      check("m2", "ceramic coating naples", now - 2 * DAY, ["rival.invalid", "www.yelp.com", "other.invalid", "client.invalid"]),
      check("m3", "ppf naples", now - 2 * DAY, ["client.invalid", "ppfshop.invalid"]),
      // The map pack's businesses for one keyword (the market store keeps them as kind "maps"): the rival is #1, we are #2 (no website: found by name).
      { id: "mm1", projectId: P.id, keyword: "ceramic coating naples", kind: "maps", locationScope: "local", locationName: "Naples,Florida,United States", device: "desktop", checkedAt: now - 2 * DAY + 1000, depth: 20, itemTypes: ["maps"], items: [{ type: "maps", rankGroup: 1, title: "Rival Detailing", domain: "rival.invalid", cid: "1" }, { type: "maps", rankGroup: 2, title: "Competitor Test Detailer", cid: "2" }, { type: "maps", rankGroup: 3, title: "Other Co", domain: "other.invalid", cid: "3" }] },
    ],
    workItem: [], annotation: [], issue: [], "~tombstones": [],
  });
  assert.equal(seeded.status, 200, JSON.stringify(seeded.body));

  // A run copies the hand-made checks into the store; with no DataForSEO key it spends nothing and says so.
  const run = await market("POST", `run?client=${P.id}&wait=1`); // wait=1: the run answered in full (the app starts it in the background)
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.equal(run.body.run.mirrored, 4, "the three Google checks and the map pack check");
  assert.equal(run.body.run.due, 0, "the schedule is off: nothing is due");
  const latest = await market("GET", `latest?client=${P.id}`);
  assert.equal(latest.body.checks.length, 2);
  assert.equal(latest.body.checks.find((c) => c.keyword === "ceramic coating naples").previous.id, "m1");
  assert.equal((await realFetch(`${base}/api/market/latest?client=${P.id}`)).status, 401, "signed out: nothing");
  log("  ok: hand-made checks copied into the market store; latest + previous per keyword; signed-in only");

  await connectMcp();
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ["suggest_competitors", "set_keyword_competitors", "competitor_positions", "rank_schedule", "set_rank_schedule"]) assert.ok(tools.includes(t), t);

  const sug = await call("suggest_competitors", { project: P.id });
  const ceramic = sug.keywords.find((k) => k.keyword === "ceramic coating naples");
  assert.equal(ceramic.clientPosition, 4);
  assert.deepEqual(ceramic.suggestions.map((s) => s.domain), ["rival.invalid", "other.invalid", "yelp.com"], "own site out, directories last");
  assert.equal(ceramic.suggestions[2].directory, true);
  assert.equal(sug.keywords.find((k) => k.keyword === "no location").checked, false);

  const dry = await call("set_keyword_competitors", { project: P.id, keyword: "Ceramic Coating Naples", domains: ["rival.invalid", "https://other.invalid/x"], dryRun: true });
  assert.equal(dry.wrote, false);
  assert.ok(!(await vaultTable("trackedKeyword")).some((k) => k.competitors), "a dry run writes nothing");
  const set = await call("set_keyword_competitors", { project: P.id, keyword: "Ceramic Coating Naples", domains: ["rival.invalid", "https://other.invalid/x"], evidence: "top 4 in the latest check, agreed with the user" });
  assert.deepEqual(set.competitors.map((c) => c.domain), ["rival.invalid", "other.invalid"]);
  const row = (await vaultTable("trackedKeyword")).find((k) => k.query === "ceramic coating naples");
  assert.ok(row.competitors.every((c) => c.chosenBy === "claude" && c.since));
  assert.deepEqual((await vaultTable("project"))[0].competitorDomains, ["rival.invalid", "other.invalid"], "added to the client's list");
  await call("set_keyword_competitors", { project: P.id, keyword: "ppf naples", domains: ["client.invalid"] }, { expectError: true });
  assert.equal((await call("suggest_competitors", { project: P.id, keyword: "ppf naples" })).keywords[0].suggestions[0].knownForClient, false);
  log("  ok: suggest_competitors and set_keyword_competitors (dry run first; the client's own site refused; the client's list grows)");

  // unchoose_competitor: off the client's list AND every keyword's, in one write (set_keyword_competitors alone left it on the client's
  // list, so the Competitors screens kept showing a competitor Claude said it had removed: 2026-10-29).
  await call("set_keyword_competitors", { project: P.id, keyword: "ppf naples", domains: ["other.invalid"] });
  await call("unchoose_competitor", { project: P.id, domain: "other.invalid" }, { expectError: true }); // a reason is required
  const unDry = await call("unchoose_competitor", { project: P.id, domain: "https://www.other.invalid/", reason: "test: out of area", dryRun: true });
  assert.equal(unDry.wrote, false);
  assert.deepEqual(unDry.offKeywords.sort(), ["ceramic coating naples", "ppf naples"]);
  assert.ok((await vaultTable("project"))[0].competitorDomains.includes("other.invalid"), "a dry run writes nothing");
  const un = await call("unchoose_competitor", { project: P.id, domain: "other.invalid", reason: "San Jose shop, not in the client's area" });
  assert.equal(un.offClientList, true);
  assert.deepEqual((await vaultTable("project"))[0].competitorDomains, ["rival.invalid"], "off the client's list");
  assert.ok((await vaultTable("trackedKeyword")).every((k) => !(k.competitors ?? []).some((c) => c.domain === "other.invalid")), "off every keyword");
  assert.deepEqual((await vaultTable("trackedKeyword")).find((k) => k.query === "ceramic coating naples").competitors.map((c) => c.domain), ["rival.invalid"], "the others stay");
  const noteNow = (await vaultTable("project"))[0].competitorNotes?.["other.invalid"];
  assert.equal(noteNow?.status, "stopped");
  assert.equal(noteNow?.note, "San Jose shop, not in the client's area");
  assert.equal(noteNow?.by, "claude", "the reason is kept with who gave it");
  assert.equal((await call("unchoose_competitor", { project: P.id, domain: "never.invalid", reason: "not ours" })).offClientList, false, "a domain not chosen: nothing to change");
  const kept = await call("note_competitor", { project: P.id, domain: "rival.invalid", note: "#1 on the map for every keyword" });
  assert.equal(kept.status, "watching");
  assert.equal((await vaultTable("project"))[0].competitorNotes["rival.invalid"].note, "#1 on the map for every keyword");
  await call("note_competitor", { project: P.id, domain: "never.invalid", note: "x y z" }, { expectError: true });
  const gp = await call("get_project", { project: P.id });
  assert.ok(gp.competitorNotes.some((n) => n.domain === "other.invalid" && n.status === "stopped"), "get_project carries the notes");
  await call("set_keyword_competitors", { project: P.id, keyword: "Ceramic Coating Naples", domains: ["rival.invalid", "other.invalid"] });
  log("  ok: unchoose_competitor takes a competitor off the client's list and every keyword with its reason; note_competitor says why one is kept");

  const pos = await call("competitor_positions", { project: P.id, keyword: "ceramic coating naples" });
  assert.deepEqual(pos.checks.map((c) => c.positions), [
    { "client.invalid": 3, "rival.invalid": 2, "other.invalid": 4 },
    { "client.invalid": 4, "rival.invalid": 1, "other.invalid": 3 },
  ]);
  assert.deepEqual(pos.topNow.top.map((t) => t.domain), ["rival.invalid", "yelp.com", "other.invalid", "client.invalid"]);
  assert.deepEqual(pos.mapPack.checks.map((c) => c.positions), [{ "client.invalid": 2, "rival.invalid": 1, "other.invalid": 3 }], "the map pack positions beside the organic ones");
  assert.equal(pos.mapPack.topNow.top[0].name, "Rival Detailing");
  log("  ok: competitor_positions — ours and each competitor's, check by check, and the top 4 now");

  // The change log and the Competitors view: read from the stored checks, with the user's review kept beside the changes.
  for (const t of ["market_competitors", "serp_changes", "competitor_timeline", "review_serp_change"]) assert.ok(tools.includes(t), t);
  const chLog = await call("serp_changes", { project: P.id });
  const all = chLog.days.flatMap((d) => d.changes);
  assert.ok(all.some((c) => c.kind === "baseline" && c.keyword === "ppf naples"), "the first check is the baseline");
  const mine = all.find((c) => c.kind === "own-move" && c.keyword === "ceramic coating naples");
  assert.match(mine.summary, /You fell from #3 to #4/);
  const dryRev = await call("review_serp_change", { project: P.id, id: mine.id, note: "looked at it", dryRun: true });
  assert.equal(dryRev.wrote, false);
  assert.ok(!(await call("serp_changes", { project: P.id })).days.flatMap((d) => d.changes).find((c) => c.id === mine.id).review, "a dry run writes nothing");
  const rev = await call("review_serp_change", { project: P.id, id: mine.id, note: "rival moved up", reviewed: true, action: "none needed" });
  assert.equal(rev.review.reviewed, true);
  const after = await call("serp_changes", { project: P.id, unreviewed: true });
  assert.ok(!after.days.flatMap((d) => d.changes).some((c) => c.id === mine.id), "reviewed changes drop out of 'unreviewed'");
  assert.equal((await call("serp_changes", { project: P.id })).days.flatMap((d) => d.changes).find((c) => c.id === mine.id).review.action, "none needed");
  await call("review_serp_change", { project: P.id, id: "nonsense-id", note: "x" }, { expectError: true });
  const tl = await call("competitor_timeline", { project: P.id, keyword: "ceramic coating naples" });
  assert.equal(tl.rows[0].name, "You");
  assert.deepEqual(tl.rows[0].positions, [3, 4], "our position by date");
  const mc = await call("market_competitors", { project: P.id });
  assert.equal(mc.mapPackTracked, true, "a map check is stored");
  assert.deepEqual(mc.mainCompetitors.map((r) => r.domain).sort(), ["other.invalid", "rival.invalid"], "in the organic top 10 AND the map pack: the main competitors");
  assert.deepEqual(mc.you.find((k) => k.keyword === "ceramic coating naples"), { keyword: "ceramic coating naples", organic: 4, maps: 2 }, "our own listing, found by name, in both lists");
  assert.ok(mc.organicOnly.some((r) => r.domain === "yelp.com"), "organic only: the directory");
  log("  ok: serp_changes (baseline, our move), review_serp_change (dry run, review kept, unknown id refused), competitor_timeline, market_competitors");

  const off = await call("rank_schedule", { project: P.id });
  assert.equal(off.schedule.cadence, "off");
  assert.equal(off.costOver30Days.usd, 0);
  const ask = await call("set_rank_schedule", { project: P.id, cadence: "daily" });
  assert.equal(ask.wrote, false, "switching on spends: not without confirm");
  assert.match(ask.summary, /pass confirm: true/);
  assert.equal(ask.plan.after.keywords, 2);
  assert.equal(ask.plan.after.skipped, 1, "the keyword with no location is counted apart");
  assert.ok(!(await vaultTable("project"))[0].rankSchedule);
  const on = await call("set_rank_schedule", { project: P.id, cadence: "daily", confirm: true });
  assert.match(on.summary, /Schedule is on/);
  assert.deepEqual((await vaultTable("project"))[0].rankSchedule, { cadence: "daily", depth: 20 });
  assert.deepEqual((await vaultTable("project"))[0].competitorDomains, ["rival.invalid", "other.invalid"], "the schedule write kept the competitors");
  const less = await call("set_rank_schedule", { project: P.id, keyword: "ppf naples", cadence: "weekly" });
  assert.notEqual(less.wrote, false, "checking less often needs no confirm");
  assert.deepEqual((await vaultTable("trackedKeyword")).find((k) => k.query === "ppf naples").schedule, { cadence: "weekly" });
  const now2 = await call("rank_schedule", { project: P.id });
  assert.equal(now2.schedule.cadence, "daily");
  assert.equal(now2.keywords.find((k) => k.keyword === "ppf naples").everyDays, 7);
  assert.ok(now2.keywords.find((k) => k.keyword === "no location").cannotCheck);
  assert.equal(now2.dueNow.keywords, 1, "the daily one is due (checked 2 days ago); the weekly one is not yet");
  const stillNoKey = await market("POST", `run?client=${P.id}&wait=1`);
  assert.equal(stillNoKey.body.run.stopped, "no DataForSEO key on this server", "nothing spends without a key");
  // The map pack's top 10: its own switch, off until turned on, the cost first, confirm to spend.
  assert.ok(tools.includes("set_maps_schedule"));
  assert.equal(now2.mapsSchedule.on, false, "off by default");
  const mapsAsk = await call("set_maps_schedule", { project: P.id, on: true });
  assert.equal(mapsAsk.wrote, false, "switching on spends: not without confirm");
  assert.match(mapsAsk.summary, /\$0\.0006 a check, about \$0\.02 over 30 days/);
  assert.ok(!(await vaultTable("project"))[0].mapsSchedule);
  await call("set_maps_schedule", { project: P.id, on: true, confirm: true });
  assert.deepEqual((await vaultTable("project"))[0].mapsSchedule, { on: true, depth: 100 });
  assert.equal((await call("rank_schedule", { project: P.id })).mapsSchedule.on, true);
  const mapsOnNoKey = await market("POST", `run?client=${P.id}&force=1&wait=1`);
  assert.equal(mapsOnNoKey.body.run.stopped, "no DataForSEO key on this server", "map checks never spend without a key either");
  const offDry = await call("set_maps_schedule", { project: P.id, on: false, dryRun: true });
  assert.equal(offDry.wrote, false);
  assert.equal((await vaultTable("project"))[0].mapsSchedule.on, true, "a dry run of OFF changes nothing (round 8)");
  await call("set_maps_schedule", { project: P.id, on: false });
  assert.equal((await vaultTable("project"))[0].mapsSchedule.on, false, "off needs no confirm");
  await call("set_rank_schedule", { project: P.id, cadence: "off" });
  assert.equal((await vaultTable("project"))[0].rankSchedule.cadence, "off", "switching off needs no confirm");
  const askPulls = await call("set_competitor_pulls", { project: P.id, cadence: "monthly" });
  assert.equal(askPulls.wrote, false, "monthly pulls spend: not without confirm");
  assert.deepEqual(askPulls.competitors, ["other.invalid", "rival.invalid"], "the competitors chosen on the client's keywords");
  await call("set_competitor_pulls", { project: P.id, cadence: "monthly", source: "dataforseo", limit: 1000, confirm: true });
  assert.deepEqual((await vaultTable("project"))[0].competitorPulls, { cadence: "monthly", source: "dataforseo", limit: 1000, perDomain: false });
  assert.match((await call("rank_schedule", { project: P.id })).competitorPulls.mostPerMonth, /\$0\.12 a month/);
  const pullsOffDry = await call("set_competitor_pulls", { project: P.id, cadence: "off", dryRun: true });
  assert.equal(pullsOffDry.wrote, false);
  assert.equal((await vaultTable("project"))[0].competitorPulls.cadence, "monthly", "a dry run of OFF changes nothing (round 8)");
  await call("set_competitor_pulls", { project: P.id, cadence: "off" });
  assert.equal((await vaultTable("project"))[0].competitorPulls.cadence, "off");
  log("  ok: rank_schedule and set_rank_schedule — off by default, cost shown, confirm to spend, a keyword's own cadence, off without confirm");

  // --- Phase 2: competitors' backlinks, uploaded the way the app's import dialog does ----------------------
  const post = async (q, body) => {
    const r = await realFetch(`${base}/api/market/backlinks/${q}`, { method: "POST", headers: { cookie, "sec-fetch-site": "same-origin", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  const link = (src, anchor, nofollow = false, dr = 30) => ({ sourceUrl: `https://${src}/post`, sourceDomain: src, targetUrl: "https://rival.invalid/ceramic/", anchor, nofollow, domainRating: dr, firstSeen: "2026-05-01" });
  const upload = async (competitor, report, rows, tool = "ahrefs") => {
    const begin = await post(`import?client=${P.id}&competitor=${encodeURIComponent(competitor)}&tool=${tool}&report=${report}&fileName=${competitor}.csv&asOf=2026-10-01`);
    assert.equal(begin.status, 200, JSON.stringify(begin.body));
    const id = begin.body.importId;
    assert.equal((await post(`rows?import=${id}`, { rows })).body.stored, rows.length);
    // Not counted until committed.
    return { id, commit: () => post(`commit?import=${id}`) };
  };
  const a = await upload("https://www.Rival.invalid/", "backlinks", [link("news.invalid", "Rival Detailing", false, 70), link("news.invalid", "ceramic coating naples", false, 70), link("blog.invalid", "click here", true, 20), link("dir.invalid", "https://rival.invalid", false, 10)]);
  assert.equal((await market("GET", `backlinks/summary?client=${P.id}`)).body.competitors.length, 0, "an uncommitted import doesn't count");
  await a.commit();
  await (await upload("other.invalid", "refdomains", [{ sourceDomain: "news.invalid", linkCount: 3, domainRating: 70 }, { sourceDomain: "forum.invalid", linkCount: 1, domainRating: 15 }], "semrush")).commit();
  // Another site's file under this competitor: the commit refuses it (detaillounge.com's links saved as roughrate.com's, 2026-10-29).
  const wrong = await upload("rival.invalid", "backlinks", Array.from({ length: 12 }, (_, i) => ({ ...link(`w${i}.invalid`, "x"), targetUrl: `https://elsewhere.invalid/p${i}` })));
  const refused = await wrong.commit();
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, "wrong-site");
  assert.equal(refused.body.found, "elsewhere.invalid");
  assert.equal((await market("GET", `backlinks/imports?client=${P.id}&competitor=rival.invalid`)).body.imports.length, 1, "the refused import never counts");
  log("  ok: a file of another site is refused at commit");
  assert.equal((await post(`import?client=${P.id}&competitor=x.invalid&tool=ahrefs&report=nonsense`)).status, 400);
  assert.equal((await post(`rows?import=nope`, { rows: [] })).status, 400);

  const cb = await call("competitor_backlinks", { project: P.id, competitor: "rival.invalid" });
  const rival = cb.competitors.find((c) => c.competitor === "rival.invalid");
  assert.equal(rival.referringDomains, 3);
  assert.equal(rival.links, 4);
  assert.equal(rival.dofollowShare, 0.75);
  assert.equal(cb.competitors.find((c) => c.competitor === "other.invalid").links, 4, "a referring-domains export reports its link counts (3 + 1)");
  assert.equal(cb.competitors.find((c) => c.competitor === "other.invalid").dofollowShare, null, "but not whether they are dofollow");
  assert.equal(cb.referringDomains[0].domain, "news.invalid", "most-linked / strongest first");
  assert.equal(cb.client.referringDomains, 0, "the client's own backlinks are untouched");
  const gap = await call("link_gap", { project: P.id });
  assert.deepEqual(gap.gap.map((g) => g.domain), ["news.invalid"], "links to both competitors, not to the client");
  assert.deepEqual(gap.gap[0].linksTo.map((c) => c.domain).sort(), ["other.invalid", "rival.invalid"]);
  assert.equal((await call("link_gap", { project: P.id, min: 1 })).total, 4);
  // Where on each competitor's site the gap site links, and the client's page that matches (additive fields, 2026-10-21).
  const g0 = gap.gap[0];
  assert.deepEqual(g0.competitorPages.map((x) => [x.competitor, x.url, x.path, x.links]), [["rival.invalid", "https://rival.invalid/ceramic/", "/ceramic/", 2]]);
  assert.deepEqual(g0.competitorPages[0].anchors.sort(), ["Rival Detailing", "ceramic coating naples"]);
  assert.equal(g0.competitorPages[0].clientMatch.home, true, "this client has no page for it: the home page, marked");
  assert.deepEqual(g0.competitorPagesUnknown.map((u) => u.competitor), ["other.invalid"], "a referring-domains report has no target page: said, never guessed");
  assert.match(g0.competitorPagesUnknown[0].why, /referring-domains report/);
  assert.equal(g0.clientMatch.home, true);
  assert.ok(g0.linksTo.every((c) => !("pages" in c)), "linksTo keeps its shape: the pages are in competitorPages");
  const ac = await call("anchor_compare", { project: P.id });
  const mix = ac.competitors.find((c) => c.competitor === "rival.invalid").mixPct;
  assert.equal(mix.branded, 25, "their own name is branded for them");
  assert.equal(mix.generic, 25);
  assert.equal(mix.naked, 25);
  assert.equal(mix.exact + mix.partial + mix.other, 25, "the keyword anchor is classified with the client's keywords");
  assert.match(ac.competitors.find((c) => c.competitor === "other.invalid").note, /no anchors/);
  // A newer import of the same competitor + tool + report replaces the older one as current.
  await (await upload("rival.invalid", "backlinks", [link("only.invalid", "rival")])).commit();
  assert.equal((await call("competitor_backlinks", { project: P.id })).competitors.find((c) => c.competitor === "rival.invalid").referringDomains, 1);
  // Spam: a template network linking to both competitors is hidden from the gap unless asked for.
  const tpl = (site) => `Before finding SEOExpress.org, running ${site} felt like shooting arrows in the dark without guidance`;
  const spamRows = (site) => ["net-a.store", "net-b.shop", "net-c.site"].map((src) => ({ sourceUrl: `https://${src}/p`, sourceDomain: src, targetUrl: `https://${site}/`, anchor: tpl(site), nofollow: true }));
  await (await upload("rival.invalid", "backlinks", [...[link("news.invalid", "Rival Detailing", false, 70), link("news.invalid", "ceramic coating naples", false, 70), link("blog.invalid", "click here", true, 20), link("dir.invalid", "https://rival.invalid", false, 10)], ...spamRows("rival.invalid")])).commit();
  await (await upload("other.invalid", "backlinks", [{ sourceUrl: "https://news.invalid/o", sourceDomain: "news.invalid", targetUrl: "https://other.invalid/", anchor: "Other Co", nofollow: false }, ...spamRows("other.invalid")])).commit();
  const clean = await call("link_gap", { project: P.id });
  assert.deepEqual(clean.gap.map((g) => g.domain), ["news.invalid"], "the network is hidden");
  assert.equal(clean.spam.hidden, 3);
  assert.equal(clean.spam.byReason["same template anchor on many sites"], 3);
  const withSpam = await call("link_gap", { project: P.id, includeSpam: true });
  assert.equal(withSpam.gap.length, 4);
  assert.ok(withSpam.gap.filter((g) => g.spam).length === 3, "shown with the reason when asked");
  const cbs = await call("competitor_backlinks", { project: P.id });
  assert.equal(cbs.competitors.find((c) => c.competitor === "rival.invalid").referringDomains, 3, "rival's numbers without its 3 spam domains");
  assert.equal(cbs.competitors.find((c) => c.competitor === "rival.invalid").spamDomainsHidden, 3);
  log("  ok: competitor spam — a template network is hidden from link_gap and the competitors' numbers, shown with its reason on request");

  // Phase 3: the pull tool estimates without spending; this server has no API keys, so a real pull is refused.
  const est = await call("pull_competitor_backlinks", { project: P.id, competitor: "rival.invalid", source: "dataforseo", limit: 1000 });
  assert.equal(est.dryRun, true);
  assert.equal(est.estimate.dataforseoUsd, 0.06);
  assert.deepEqual(est.keysOnServer, { dataforseo: false, ahrefs: false, semrush: false, mangools: false });
  assert.ok(est.confirmToken, "the estimate carries the server's signed quote");
  assert.equal((await call("pull_competitor_backlinks", { project: P.id, competitor: "rival.invalid", source: "dataforseo", confirm: true })).dryRun, true, "confirm: true without the token only answers with the quote");
  await call("pull_competitor_backlinks", { project: P.id, competitor: "rival.invalid", source: "dataforseo", confirm: true, confirmToken: est.confirmToken }, { expectError: true });
  // Mangools: rows from the plan's monthly Backlink rows, never dollars; no key here, so a real pull is refused (and no job starts).
  const mg = await call("pull_competitor_backlinks", { project: P.id, competitor: "rival.invalid", source: "mangools", limit: 1000 });
  assert.equal(mg.dryRun, true);
  assert.equal(mg.estimate.mangoolsRows, 1000);
  assert.equal(mg.estimate.requests, 2);
  assert.ok(!("dataforseoUsd" in mg.estimate) && !mg.estimate.label.includes("$"), "no dollars");
  await call("pull_competitor_backlinks", { project: P.id, competitor: "rival.invalid", source: "mangools", confirm: true, confirmToken: mg.confirmToken }, { expectError: true });
  await call("pull_competitor_backlinks", { project: P.id, competitor: "rival.invalid", source: "mangools", jobId: "pj_unknown" }, { expectError: true });
  log("  ok: pull_competitor_backlinks — estimate first, refused without a key on the server");
  log("  ok: competitor backlinks — chunked upload, commit, competitor_backlinks, link_gap, anchor_compare, newest import current, the client's own links untouched");

  // What it takes: the client's page against the chosen competitors above it, from the same data.
  const wit = await call("what_it_takes", { project: P.id, keyword: "ceramic coating naples" });
  assert.deepEqual(wit.basis, ["rival.invalid", "other.invalid"], "the chosen competitors ranking above the client (#1 and #3; the client is #4)");
  assert.equal(wit.competitors.find((c) => c.domain === "rival.invalid").page, "https://rival.invalid/ceramic/", "their ranking page from the check");
  const rv = wit.competitors.find((c) => c.domain === "rival.invalid");
  assert.ok(rv.pageDomains >= 1 && rv.pageDomains <= rv.siteDomains, "links to the ranking page, never more than to the site");
  assert.ok(!JSON.stringify(wit.sitesFirst).includes(".store") && !JSON.stringify(wit.sitesFirst).includes("net-"), "spam never in sites first");
  assert.ok(wit.need && typeof wit.need.pageDomains === "number");
  assert.equal(wit.client.mapsPosition, 2, "our map pack position, found by our business name");
  assert.deepEqual(wit.mapPack.above.map((c) => [c.domain, c.position]), [["rival.invalid", 1]], "the competitor above us in the map pack");
  assert.equal(wit.competitors.find((c) => c.domain === "rival.invalid").mapsPosition, 1);
  assert.ok(wit.notes.some((n) => /Google Maps: you are #2; above you: rival\.invalid \(#1\)/.test(n)));
  assert.ok(wit.mapCheck?.checkedAt);
  await call("what_it_takes", { project: P.id, keyword: "no location" }, { expectError: true });
  log("  ok: what_it_takes — the basis, ranking pages and counts from the latest check and the competitors' real links");
  const post2 = async (q, body) => {
    const r = await realFetch(`${base}/api/market/backlinks/${q}`, { method: "POST", headers: { cookie, "sec-fetch-site": "same-origin", ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  // One paid pull per competitor and API a day: an API import of today locks the next pull (estimate says so; confirm is refused).
  const apiBegin = await post2(`import?client=${P.id}&competitor=daily.invalid&tool=dataforseo&report=backlinks&source=api&asOf=2026-10-29`);
  await post2(`rows?import=${apiBegin.body.importId}`, { rows: [{ ...link("api.invalid", "a"), targetUrl: "https://daily.invalid/" }] });
  await post2(`commit?import=${apiBegin.body.importId}`);
  const dayEst = await post2(`pull?client=${P.id}&competitor=daily.invalid&source=dataforseo`);
  assert.ok(dayEst.body.pulledToday?.nextPullAt, "the estimate says it was pulled today");
  const again = await post2(`pull?client=${P.id}&competitor=daily.invalid&source=dataforseo&confirm=1`);
  assert.equal(again.status, 429);
  assert.equal(again.body.code, "pulled-today");
  assert.match(again.body.message, /Once a day/);
  log("  ok: a competitor is pulled from one API at most once a day (the estimate says when the next pull opens)");
}

main()
  .then(() => {
    log("\ncompetitors MCP check: passed");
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
