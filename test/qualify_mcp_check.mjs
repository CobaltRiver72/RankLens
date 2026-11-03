// qualify_keywords, city_keyword_candidates, positions_table, tracking_cost_summary and rank_schedule summary (docs/ONBOARDING-PLAN.md Part 2 #3-#5)
// through a real MCP client on a REAL server with a throwaway state directory and NO DataForSEO key: nothing can be bought.
// The paid job itself is tested in test/serp_jobs_check.mjs (a fake provider); here a finished job is seeded in the server's job state file.
// Run: node test/qualify_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { serpCheckCost } from "../src/lib/serp/depth.ts";
import { trackingMonthlyCost } from "../src/lib/rank/trackingCost.ts";
import { aiBoxKeywords } from "../src/lib/rank/aiBox.ts";
import { trackingCost as gbpCost, readCap, normalizeTracking as gbpTracking } from "../src/lib/gbp/tracking.ts";
import { aiCost } from "../src/lib/ai/cost.ts";
import { keywordCost, keywordPlatformsOf } from "../src/lib/ai/keywords.ts";
import { platformOf } from "../src/lib/ai/platforms.ts";
import { DEFAULT_TRACKING as AI_DEFAULT } from "../src/lib/ai/types.ts";
import { areaCostPerMonth } from "../src/lib/area/area.ts";
import { monthlyPullCost } from "../src/lib/market/pullSchedule.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const PW = "qualify check";
const DOMAIN = "qualify-test.invalid";
const P = {
  id: "p-q",
  name: "Qualify Test Tint",
  client: `https://www.${DOMAIN}/`,
  domain: DOMAIN,
  gscProperty: `sc-domain:${DOMAIN}`,
  business: { addressLocality: "Alpharetta", addressRegion: "GA", telephone: "+1 404 555 0100" },
  cities: ["Canton", "Roswell"],
  keywordLocation: { scope: "local", place: "Alpharetta, GA" },
  rankSchedule: { cadence: "weekly", depth: 20, device: "both" },
  mapsSchedule: { on: true },
  keywordVolumes: { on: true },
  gbpTracking: { on: true, reviews: true, posts: true, backfill: false, businesses: 25 },
  aiTracking: { on: true, keywords: true, cadence: "weekly" },
  aiPrompts: Array.from({ length: 16 }, (_, i) => ({ id: `pr${i}`, text: `prompt ${i}`, active: true })),
  areaShops: { on: true },
  competitorPulls: { cadence: "monthly", source: "dataforseo", limit: 1000 },
  competitorDomains: ["rival.example"],
  createdAt: 1,
  updatedAt: 1,
};
const URL = (p) => `https://www.${DOMAIN}${p}`;
const kw = (query, extra = {}) => ({ id: `${P.id}|${query}`, projectId: P.id, query, status: "retired", addedAt: 1, location: "Canton, GA", ...extra });
const SVC = [
  { id: `${P.id}|window-tinting`, projectId: P.id, name: "Window Tinting", synonyms: ["window tinting", "window tint", "tint"], url: URL("/window-tinting/"), urlKey: `${DOMAIN}/window-tinting`, createdAt: 1, updatedAt: 1 },
  { id: `${P.id}|ppf`, projectId: P.id, name: "Paint Protection Film", synonyms: ["paint protection film", "ppf"], url: URL("/paint-protection-film/"), urlKey: `${DOMAIN}/paint-protection-film`, createdAt: 1, updatedAt: 1 },
];
const page = (p, kind) => ({ id: `${P.id}|${p}`, projectId: P.id, url: URL(p), urlKey: `${DOMAIN}${p.replace(/\/$/, "")}`, kind, kindConfirmed: true });
const SITE = [page("/", "home"), page("/window-tinting/", "service"), page("/paint-protection-film/", "service"), page("/service-areas/", "locindex"), page("/service-areas/canton/", "location"), page("/service-areas/canton/window-tinting/", "location"), page("/service-areas/roswell/", "location"), page("/service-areas/roswell/window-tinting/", "location")];
const ROSTER = [
  kw("window tint canton ga"), // filed: the passes
  kw("ppf canton ga"), // filed: fails
  kw("tint canton ga"), // filed: passes only on the phone
  kw("window tinting roswell ga", { status: "active", location: "Roswell, GA" }), // tracking
  kw("window tint alpharetta ga", { status: "active", location: "Alpharetta, GA" }), // tracking
];
const QUERIES = [
  ["window tint canton ga", 79], ["ppf canton ga", 40], ["residential window tint canton ga", 30], ["tint near me", 100], ["window tinting roswell ga", 12], ["window tint roswell ga", 3],
  ["qualify test tint canton", 50], ["pizza canton ga", 90], ["window tint marietta ga", 60], ["tint canton ga", 20],
];
const PAGES = { "window tint canton ga": "/service-areas/canton/", "ppf canton ga": "/service-areas/canton/", "tint canton ga": "/service-areas/canton/window-tinting/", "window tinting roswell ga": "/service-areas/roswell/window-tinting/" };
const now = Date.now();
const today = Math.floor(now / 86_400_000);
const to = today - 5;
const from = to - 40;
const iso = (d) => new Date(d * 86_400_000).toISOString().slice(0, 10);
const DEPTH = 50;
const answered = (n, keyword, device, position, extra = {}) => ({ n, keyword, location: "Canton,Georgia,United States", scope: "local", device, status: "answered", result: { position, page: position ? URL(`/service-areas/canton/${position < 40 ? "window-tinting/" : ""}`) : null, depth: DEPTH, mapPack: "no pack", inPack: false, packShown: false }, ...extra });
const JOB = {
  id: "job_seeded",
  client: P.id,
  kind: "qualify",
  action: "Claude: qualify_keywords",
  label: "seeded",
  depth: DEPTH,
  rule: { topN: 50, devices: "either", cadence: "biweekly", mapPackPasses: false },
  who: { domain: DOMAIN, phone: null, name: null },
  source: "claude-mcp",
  startedAt: now - 60_000,
  finishedAt: now - 1000,
  status: "done",
  costUsd: 6 * serpCheckCost(DEPTH),
  checksBought: 6,
  entries: [
    answered(0, "window tint canton ga", "desktop", 31), answered(1, "window tint canton ga", "mobile", null),
    answered(2, "ppf canton ga", "desktop", null), answered(3, "ppf canton ga", "mobile", null),
    answered(4, "tint canton ga", "desktop", null), answered(5, "tint canton ga", "mobile", 44),
  ],
};
const check = (id, keyword, device, at, items) => ({ id, projectId: P.id, keyword, locationScope: "local", locationName: "Roswell,Georgia,United States", device, checkedAt: at, depth: 50, items, itemTypes: ["organic"] });

const srv = await startThrowawayServer({
  password: PW,
  beforeStart: async (stateDir) => {
    const { openGscStore } = await import("../server/gscStore.mjs");
    fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
    const o = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
    assert.ok(o.ok, o.reason);
    const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
    for (let d = from; d <= to; d++) rows.total.push({ day: d, keys: [], clicks: 1, impressions: 1, position: 1 });
    for (const [q, imp] of QUERIES) {
      rows.query.push({ day: to, keys: [q], clicks: 1, impressions: imp, position: 14 });
      rows.queryPage.push({ day: to, keys: [q, URL(PAGES[q] ?? "/service-areas/canton/")], clicks: 1, impressions: imp, position: 14 });
    }
    o.store.replaceDays(P.gscProperty, from, to, rows, () => true);
    o.store.setTracked(P.gscProperty, true);
    o.store.close();
    // the stored Google checks positions_table reads
    const { openMarketStore } = await import("../server/marketStore.mjs");
    fs.mkdirSync(path.join(stateDir, "market"), { recursive: true });
    const m = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
    assert.ok(m.ok, m.reason);
    const own = (rank) => [{ type: "organic", rankGroup: 1, domain: "yelp.com" }, { type: "organic", rankGroup: rank, domain: `www.${DOMAIN}`, url: URL("/service-areas/roswell/window-tinting/") }];
    m.store.addCheck(check("c1", "window tinting roswell ga", "desktop", now - 3600_000, [...own(12), { type: "local_pack", title: "Rival", rankGroup: 1 }, { type: "local_pack", title: "Qualify Test Tint", rankGroup: 2, domain: DOMAIN }]), "claude");
    m.store.addCheck(check("c2", "window tinting roswell ga", "mobile", now - 3600_000, [{ type: "organic", rankGroup: 1, domain: "yelp.com" }, { type: "organic", rankGroup: 9, domain: "rival.example", url: "https://rival.example/" }, { type: "local_pack", title: "Rival", rankGroup: 1 }]), "claude");
    m.store.close();
    // a finished qualify job, as the server's job engine leaves it
    fs.writeFileSync(path.join(stateDir, "market", "serp-jobs.json"), JSON.stringify({ version: 1, jobs: [JOB] }));
  },
});
let client;
try {
  const put = await srv.putVault({
    project: [P], servicePage: SVC, sitePage: SITE, trackedKeyword: ROSTER,
    serpCheck: [{ id: "fresh-1", projectId: P.id, keyword: "window tint canton ga", locationScope: "local", locationName: "Canton,Georgia,United States", locationCode: 1015254, device: "desktop", checkedAt: now - 3600_000, depth: 100, items: [{ type: "organic", rankGroup: 8, domain: `www.${DOMAIN}`, url: URL("/service-areas/canton/") }], itemTypes: ["organic"] }],
    workItem: [], playbook: [], annotation: [], gamePlanItem: [], issue: [], linkPlanItem: [], linkBudget: [], linkVendor: [], domainFlag: [], "~tombstones": [],
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const reg = [{ clientId: P.id, projectId: P.id, name: P.name, domain: DOMAIN, gscProperty: P.gscProperty, rules: { brandTerms: ["qualify test tint"], cities: P.cities } }];
  assert.equal((await srv.app("POST", "/api/companion/v1/clients/sync", { clients: reg })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PW;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "qualify-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, { expectError = false } = {}) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    if (process.env.VERBOSE) console.log(`\n→ ${name} ${JSON.stringify(args).slice(0, 400)}\n${text.slice(0, 2500)}`);
    if (expectError) {
      assert.ok(res.isError, `${name} should have failed: ${text.slice(0, 300)}`);
      return text;
    }
    assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
    return JSON.parse(text);
  };
  const table = async (name) => (await (await fetch(`${srv.base}/__vault/tables?names=${name}`, { headers: { cookie: srv.cookie } })).json()).tables[name] ?? [];
  const row = async (q) => (await table("trackedKeyword")).find((k) => k.query === q);
  const jobsFile = () => JSON.parse(fs.readFileSync(path.join(srv.stateDir, "market", "serp-jobs.json"), "utf8")).jobs;

  // 1. the price first: nothing runs, nothing is recorded
  const KEYWORDS = ["window tint canton ga", "ppf canton ga", "tint canton ga"];
  const dry = await call("qualify_keywords", { project: P.id, keywords: KEYWORDS });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.needsConfirm, true);
  assert.equal(dry.plan.depth, 50, "depth defaults to the rule's top 50");
  assert.equal(dry.plan.devices.length, 2, "both devices by default");
  assert.equal(dry.plan.reusedFromLast12Hours, 1, "the computer check of 'window tint canton ga' stored this hour (top 100) is reused, not bought again");
  assert.equal(dry.plan.checks, 5, "3 keywords × 2 devices, less the reused one");
  assert.equal(dry.plan.costPerCheckUsd, serpCheckCost(50));
  assert.equal(dry.plan.estimatedCostUsd, +(5 * serpCheckCost(50)).toFixed(4), "the price is checks × the standard queue's price");
  assert.match(dry.summary, /Nothing was run/);
  assert.equal(dry.plan.rule.text, "track a keyword if it is found in the top 50 on either device, then check it every 2 weeks");
  assert.equal(jobsFile().length, 1, "the price call recorded no job");
  const recheck = await call("qualify_keywords", { project: P.id, keywords: KEYWORDS, recheck: true });
  assert.equal(recheck.plan.checks, 6, "recheck buys the fresh one again");
  const deeper = await call("qualify_keywords", { project: P.id, keywords: KEYWORDS, depth: 100, rule: { topN: 100 } });
  assert.equal(deeper.plan.checks, 5, "100 deep: the stored top-100 check still answers");
  const shallow = await call("qualify_keywords", { project: P.id, keywords: KEYWORDS, depth: 20 }, { expectError: true });
  assert.match(shallow, /does not reach the rule's top 50/);
  const unfiled = await call("qualify_keywords", { project: P.id, keywords: ["ppf canton ga", { keyword: "brand new idea", location: "Canton, GA" }] });
  assert.deepEqual(unfiled.plan.notOnTheRoster, ["brand new idea"]);
  const noPlace = await call("qualify_keywords", { project: P.id, keywords: ["window tint canton ga"], location: "Canton, GA", devices: "mobile" });
  assert.equal(noPlace.plan.checks, 1);
  ok("the first call is the price: checks × the standard queue, the reuse of a fresh check, recheck, depth must reach the rule, nothing recorded");

  // 2. confirm with no DataForSEO key: refused before anything is sent
  // confirm: true alone is not enough: the server-signed quote from the preview has to come back with it (server/paidConfirm.mjs)
  const quoted = await call("qualify_keywords", { project: P.id, keywords: KEYWORDS });
  assert.ok(quoted.confirmToken, "the preview carries the server's quote");
  const noToken = await call("qualify_keywords", { project: P.id, keywords: KEYWORDS, confirm: true });
  assert.equal(noToken.dryRun, true, "confirm without the token is only the preview again");
  assert.equal(jobsFile().length, 1, "and no job");
  const refused = await call("qualify_keywords", { project: P.id, keywords: KEYWORDS, confirm: true, confirmToken: quoted.confirmToken }, { expectError: true });
  assert.match(refused, /no DataForSEO key/);
  assert.equal(jobsFile().length, 1, "and still no job");
  const serpQuoted = await call("run_serp_check", { project: P.id, keywords: ["ppf canton ga"], location: "Canton, GA", recheck: true });
  assert.ok(serpQuoted.confirmToken);
  const serpRefused = await call("run_serp_check", { project: P.id, keywords: ["ppf canton ga"], location: "Canton, GA", recheck: true, confirm: true, confirmToken: serpQuoted.confirmToken }, { expectError: true });
  assert.match(serpRefused, /no DataForSEO key/, "run_serp_check goes through the same guard");
  const serpDry = await call("run_serp_check", { project: P.id, keywords: ["ppf canton ga"], location: "Canton, GA", device: "both", recheck: true });
  assert.equal(serpDry.plan.checks, 2);
  ok("a confirmed run with no key is refused before it is sent; run_serp_check plans through the same planner");

  // 3. the status read: the compact table, pass and fail
  const view = await call("qualify_keywords", { project: P.id, jobId: JOB.id });
  assert.equal(view.status, "done");
  assert.deepEqual(view.table.columns, ["keyword", "device", "position", "page", "mapPack", "verdict"]);
  assert.equal(view.table.rows.length, 6);
  assert.deepEqual(view.table.rows[0], ["window tint canton ga", "computer", 31, "/service-areas/canton/window-tinting/", "no pack", "pass"]);
  assert.deepEqual(view.table.rows[3], ["ppf canton ga", "phone", "not in top 50", null, "no pack", "fail"]);
  assert.deepEqual(view.passes.sort(), ["tint canton ga", "window tint canton ga"], "found on EITHER device passes");
  assert.deepEqual(view.fails.map((f) => f.keyword), ["ppf canton ga"]);
  assert.deepEqual(view.verdicts, { pass: 2, fail: 1, notJudged: 0, keywords: 3 });
  ok("the status read: a compact table (keyword, device, position, page, map pack, verdict), the passes and the fails");

  // 4. apply: the dry run shows ONE total; confirm tracks only the passes
  const before = await row("ppf canton ga");
  const applyDry = await call("qualify_keywords", { project: P.id, jobId: JOB.id, apply: true });
  assert.equal(applyDry.dryRun, true);
  assert.equal(applyDry.counts.startTracking, 2);
  assert.ok(applyDry.cost.over30Days.added > 0, "one total monthly cost for tracking the passes");
  assert.equal((await row("window tint canton ga")).status, "retired", "the dry run wrote nothing");
  const applied = await call("qualify_keywords", { project: P.id, jobId: JOB.id, apply: true, confirm: true });
  assert.equal(applied.wrote, true);
  assert.equal((await row("window tint canton ga")).status, "active");
  assert.equal((await row("tint canton ga")).status, "active");
  assert.deepEqual((await row("window tint canton ga")).schedule, { cadence: "biweekly" }, "the rule's cadence");
  const failed = await row("ppf canton ga");
  assert.equal(failed.status, "retired", "a keyword that fails stays filed");
  assert.deepEqual(failed, before, "and is untouched");
  assert.equal(+(applied.cost.over30Days.after - applied.cost.over30Days.before).toFixed(2), applied.cost.over30Days.added);
  const again = await call("qualify_keywords", { project: P.id, jobId: JOB.id, apply: true, confirm: true });
  assert.equal(again.wrote, false, "applying twice changes nothing");
  assert.equal(jobsFile()[0].applied.length, 1, "the job notes what was applied");
  const open = await call("qualify_keywords", { project: P.id, jobId: "nope" }, { expectError: true });
  assert.match(open, /No Google check job/);
  ok("apply: one dry run with one total, confirm tracks only the passes at the rule's cadence, the fails stay filed, a second apply changes nothing");

  // 5. city_keyword_candidates
  const gsc = (await call("gsc_status", { project: P.id }));
  const firstDay = gsc.firstDay ?? iso(from);
  const cc = await call("city_keyword_candidates", { project: P.id });
  assert.equal(cc.range.start, firstDay, "all stored days by default");
  const canton = cc.cities.find((c) => c.city === "Canton");
  const roswell = cc.cities.find((c) => c.city === "Roswell");
  assert.ok(canton && roswell, `cities: ${cc.cities.map((c) => c.city)}`);
  assert.deepEqual(canton.candidates.map((c) => c.keyword), ["window tint canton ga", "ppf canton ga", "tint canton ga"], `canton: ${JSON.stringify(canton.candidates.map((c) => c.keyword))}`);
  const wt = canton.candidates[0];
  assert.equal(wt.service, "Window Tinting");
  assert.equal(wt.targetPage, URL("/service-areas/canton/window-tinting/"), "the city's own service page");
  assert.equal(wt.wrongPage, true, "Google shows the city page for it");
  assert.equal(wt.rankingPage, URL("/service-areas/canton/"));
  assert.equal(wt.onRoster.state, "tracking", "the qualify apply above made it tracking: the flag follows");
  const ppf = canton.candidates[1];
  assert.equal(ppf.targetPage, URL("/service-areas/canton/"), "no ppf page for Canton: the city page");
  assert.equal(ppf.wrongPage, false);
  assert.equal(ppf.onRoster.state, "filed");
  assert.equal(canton.candidates[2].wrongPage, false, "its own service page ranks");
  assert.deepEqual(roswell.candidates.map((c) => c.keyword), ["window tinting roswell ga"], "3 impressions is under 5; the other candidates are other cities");
  assert.equal(roswell.candidates[0].onRoster.state, "tracking");
  assert.equal(cc.rules.dropped.residentialOrCommercial, 0, "home and office queries are held, not dropped");
  assert.equal(cc.rules.offersHomeOffice, false);
  assert.deepEqual(cc.homeAndOffice.map((g) => [g.city, g.candidates.map((x) => x.keyword)]), [["Canton", ["residential window tint canton ga"]]], "this client does not list home or office work: its query comes back in its own group");
  assert.equal(cc.homeAndOffice[0].candidates[0].homeOffice, true);
  assert.match(cc.homeAndOfficeFlag, /Kalraj decides/);
  assert.equal(cc.totals.homeAndOfficeHeld, 1);
  assert.equal(cc.rules.dropped.brand, 1);
  assert.equal(cc.rules.dropped.noService, 1, "pizza has no service");
  assert.equal(cc.rules.dropped.cityHasNoPage, 1, "Marietta has no page here");
  assert.equal(cc.rules.dropped.belowMinImpressions, 1);
  assert.equal(cc.totals.candidates, 4);
  const lowBar = await call("city_keyword_candidates", { project: P.id, minImpressions: 1, city: "roswell" });
  assert.equal(lowBar.cities.length, 1);
  assert.equal(lowBar.cities[0].candidates.length, 2, "a lower bar finds the 3-impression one");
  const keepRes = await call("city_keyword_candidates", { project: P.id, excludeWords: [] });
  assert.equal(keepRes.cities.find((c) => c.city === "Canton").candidates.length, 4, "no exclude words: the residential one stays");
  assert.equal(keepRes.homeAndOffice, undefined, "excludeWords overrides the rule: no group");
  const dropRes = await call("city_keyword_candidates", { project: P.id, excludeWords: ["residential"] });
  assert.equal(dropRes.rules.dropped.residentialOrCommercial, 1, "excludeWords still drops");
  assert.equal(dropRes.homeAndOffice, undefined);
  // A client that offers home and office work keeps those queries among its candidates, flagged.
  await call("update_project", { project: P.id, industry: ["window-tint", "residential window tint"], confirm: true });
  const offers = await call("city_keyword_candidates", { project: P.id });
  assert.equal(offers.rules.offersHomeOffice, true);
  assert.equal(offers.homeAndOffice, undefined, "nothing held back");
  const offCanton = offers.cities.find((c) => c.city === "Canton").candidates;
  assert.equal(offCanton.length, 4);
  assert.equal(offCanton.find((x) => x.keyword === "residential window tint canton ga")?.homeOffice, true, "kept, and flagged");
  await call("update_project", { project: P.id, industry: [], confirm: true });
  const notOn = await call("city_keyword_candidates", { project: P.id, includeOnRoster: false });
  assert.ok(notOn.cities.every((c) => c.candidates.every((x) => !x.onRoster)));
  ok("city_keyword_candidates: per city, the service page as target, 5+ impressions, brand / other city / no service dropped and counted, home and office kept for a client that offers it and held in homeAndOffice for one that does not, on-roster and wrong-page flags");

  // 6. positions_table
  const pt = await call("positions_table", { project: P.id, keywords: ["window tinting roswell ga", "tint canton ga"] });
  assert.deepEqual(pt.columns, ["keyword", "device", "position", "page", "mapPack", "checked", "place"]);
  const r1 = pt.rows.find((r) => r[0] === "window tinting roswell ga" && r[1] === "computer");
  assert.equal(r1[2], 12);
  assert.equal(r1[3], "/service-areas/roswell/window-tinting/");
  assert.equal(r1[4], "#2", "the pack position matched by the exact business name");
  assert.equal(r1[6], "Roswell");
  const r2 = pt.rows.find((r) => r[0] === "window tinting roswell ga" && r[1] === "phone");
  assert.equal(r2[2], "not in top 50");
  assert.equal(r2[4], "not in pack", "a pack was shown and the client is not in it");
  assert.equal(pt.rows.find((r) => r[0] === "tint canton ga" && r[1] === "computer")[2], "no check", "no stored check says so");
  assert.equal(pt.counts.found, 1);
  const tracked = await call("positions_table", { project: P.id, devices: "desktop" });
  assert.equal(tracked.counts.keywords, 4, "default: every tracked keyword (two seeded + the two the apply started)");
  ok("positions_table: keyword × device from the stored checks, the pack by name, 'not in top N' vs 'no check'");

  // 7. rank_schedule summary
  const full = await call("rank_schedule", { project: P.id });
  const sum = await call("rank_schedule", { project: P.id, summary: true });
  assert.equal(full.keywords.length, 4);
  assert.equal(sum.keywords, undefined, "no per-keyword rows in summary mode");
  assert.equal(sum.keywordSummary.tracking, 4);
  assert.deepEqual(sum.keywordSummary.checkedEvery, { "every 7 days": 2, "every 14 days (its own)": 2 });
  assert.equal(sum.costOver30Days.usd, full.costOver30Days.usd, "same costs either way");
  ok("rank_schedule summary: true: counts by cadence, device and depth, the rest unchanged");

  // 8. tracking_cost_summary equals the screens' own functions, to the cent
  const rosterNow = await table("trackedKeyword");
  const mine = rosterNow.filter((k) => k.projectId === P.id);
  const active = mine.filter((k) => k.status === "active");
  const tcs = await call("tracking_cost_summary", { project: P.id });
  const line = (name) => tcs.switches.find((s) => s.switch === name)?.usd;
  const cent = (n) => +n.toFixed(2);
  // The computer checks that also ask for the Google AI Overview (+$0.0006 each) are in the Google line: read from the stored checks, as the tools do.
  const aiBox = aiBoxKeywords(mine, (await table("serpCheck")).filter((c) => c.projectId === P.id));
  const t = trackingMonthlyCost(P, active, { aiBox });
  assert.equal(line("Google rankings"), cent(t.lines.google));
  assert.equal(line("Google Maps rank"), cent(t.lines.maps));
  assert.equal(line("Keyword volumes"), cent(t.lines.volumes));
  assert.equal(line("Business Profile tracking"), cent(gbpCost(readCap(P.gbpTracking), gbpTracking(P.gbpTracking)).usd));
  const tr = { ...AI_DEFAULT, ...P.aiTracking };
  assert.equal(line("AI visibility"), cent(aiCost(tr, P.aiPrompts).monthlyUsd));
  // Claude and Perplexity are not asked until a pilot measured them (none here), so they cost nothing, as the scheduler runs it.
  const asked = { ...tr, platforms: tr.platforms.filter((id) => !platformOf(id)?.needsPilot), keywordPlatforms: keywordPlatformsOf(tr).filter((id) => !platformOf(id)?.needsPilot) };
  assert.equal(line("AI for each keyword"), cent(keywordCost(asked, active).monthlyUsd));
  assert.ok(cent(keywordCost(asked, active).monthlyUsd) < cent(keywordCost(tr, active).monthlyUsd), "the unmeasured Claude and Perplexity are left out of the keyword AI's cost");
  assert.equal(line("All shops nearby"), cent(areaCostPerMonth()));
  assert.equal(line("Competitor backlink pulls"), cent(monthlyPullCost({ cadence: "monthly", source: "dataforseo", limit: 1000, perDomain: false }, 1).dataforseoUsd));
  assert.equal(tcs.totalUsd, cent(tcs.switches.reduce((n, s) => n + s.usd, 0)), "the total is the lines as shown, added");
  assert.ok(Math.abs(tcs.totalExact - tcs.switches.reduce((n, s) => n + s.exactUsd, 0)) < 1e-9);
  assert.ok(tcs.trackedKeywords === 4);
  // ... and it is what the Tracking setup screen adds (list_tracked_keywords summary) and what onboarding_status reads
  const lt = await call("list_tracked_keywords", { project: P.id, summary: true });
  assert.equal(lt.cost.over30Days, trackingMonthlyCost(P, mine, { aiBox }).usd, "the roster summary's total is the screen's");
  const screenLines = t.lines.google + t.lines.maps + t.lines.finder + t.lines.grid + t.lines.volumes + t.lines.shots;
  const ob = await call("onboarding_status", { project: P.id });
  const cost = (k) => ob.items.find((i) => i.key === k)?.monthlyCost;
  assert.equal(cost("rankings"), +t.lines.google.toFixed(2), "onboarding_status reads the same function");
  assert.equal(cost("maps"), +(t.lines.maps + t.lines.finder).toFixed(2));
  assert.equal(cost("gbp"), line("Business Profile tracking"));
  assert.equal(cost("ai"), line("AI visibility"));
  assert.equal(cost("aiKeywords"), line("AI for each keyword"));
  assert.equal(cost("demand"), +t.lines.volumes.toFixed(2));
  assert.ok(Math.abs(lt.cost.over30Days - screenLines) < 0.0001);
  ok("tracking_cost_summary: every switch priced by the screens' own functions, the total is their sum, and it matches list_tracked_keywords' cost and onboarding_status's monthly costs to the cent");
} finally {
  await client?.close().catch(() => {});
  await srv.stop();
}
console.log("qualify mcp checks passed");
process.exit(0);
