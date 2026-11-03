// Bulk keyword tools (docs/ONBOARDING-PLAN.md Part 2 #2): add_tracked_keywords, update_tracked_keywords, untrack_keywords, the three states
// (filed / tracking / retired), cadence, device and depth on FILED keywords, and list_tracked_keywords summary.
// A REAL server on a throwaway state directory, no key: nothing can be bought (every run here is a dry run or a roster write).
// Run: node test/bulk_keywords_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { keywordState } from "../src/lib/rank/keywordState.ts";
import { rosterPatch, addedRow, stoppedRow } from "../src/lib/rank/rosterRow.ts";
import { trackingMonthlyCost } from "../src/lib/rank/trackingCost.ts";
import { aiBoxKeywords } from "../src/lib/rank/aiBox.ts";

// The screen's total with the computer checks that also ask for the Google AI Overview (+$0.0006 each): nothing is stored in this test, so every keyword counts as a first check.
const tmc = (p, rows) => trackingMonthlyCost(p, rows, { aiBox: aiBoxKeywords(rows, []) });
import { rosterSummary } from "../src/lib/rank/rosterSummary.ts";
import { mapsCheckCost, serpCheckCost } from "../src/lib/serp/depth.ts";
import { AI_OVERVIEW_EXTRA } from "../src/lib/dataforseo/prices.ts";

const log = (...a) => console.log(...a);
const PW = "bulk keywords check";
const PAGE = "https://bulk-test.invalid/ceramic-coating/";
const BUFORD = "https://bulk-test.invalid/service-areas/buford/";
const P = {
  id: "p-bulk-1",
  name: "Bulk Test Detailer",
  client: null,
  domain: "bulk-test.invalid",
  business: { addressLocality: "Alpharetta", addressRegion: "GA" },
  cities: ["Alpharetta", "Buford"],
  keywordLocation: { scope: "local", place: "Alpharetta, GA" },
  rankSchedule: { cadence: "weekly", depth: 20 },
  mapsSchedule: { on: true },
  createdAt: 1,
  updatedAt: 1,
};
const kw = (query, extra = {}) => ({ id: `${P.id}|${query}`, projectId: P.id, query, status: "active", addedAt: 1, location: "Alpharetta, GA", ...extra });
const SVC = { id: `${P.id}|ceramic-coating`, projectId: P.id, name: "Ceramic Coating", url: PAGE, createdAt: 1, updatedAt: 1 };
const scheduledCheck = { id: `sched|${P.id}|old thing|alpharetta,georgia,united states|desktop`, projectId: P.id, keyword: "old thing", locationScope: "local", locationName: "Alpharetta,Georgia,United States", device: "desktop", checkedAt: 5, depth: 20, items: [], itemTypes: [] };
const oneOff = { id: "manual-1", projectId: P.id, keyword: "tint alpharetta", locationScope: "local", locationName: "Alpharetta,Georgia,United States", device: "desktop", checkedAt: 6, depth: 50, items: [], itemTypes: [] };

// --- the pure rules (no server) -------------------------------------------------------------------------------------
{
  assert.equal(keywordState({ status: "active" }), "tracking");
  assert.equal(keywordState({ status: "retired" }), "filed", "retired in the table, never tracked: filed");
  assert.equal(keywordState({ status: "retired", stoppedAt: 5 }), "retired");
  assert.equal(keywordState({ status: "retired" }, true), "retired", "a scheduled check stored: it was tracked once");

  assert.deepEqual(rosterPatch({ cadence: "biweekly", device: "both", depth: 50 }), { schedule: { cadence: "biweekly" }, device: "both", depth: 50, depthAuto: undefined }, "a depth set by hand also clears the note of an automatic one (it is then manual)");
  assert.deepEqual(rosterPatch({ cadence: "custom", everyDays: 3 }).schedule, { cadence: "custom", everyDays: 3 });
  assert.throws(() => rosterPatch({ cadence: "custom" }), /everyDays/);
  assert.throws(() => rosterPatch({ everyDays: 3 }), /everyDays goes with/);
  assert.equal("schedule" in rosterPatch({ cadence: "inherit" }) && rosterPatch({ cadence: "inherit" }).schedule, undefined, "inherit removes the keyword's own cadence");
  assert.equal(rosterPatch({ depth: null }).depth, undefined, "null depth follows the client");
  assert.equal(rosterPatch({ depth: 25 }).depth, 30, "depth rounds up to a billed size");

  const filed = addedRow({ prior: null, projectId: "p", key: "a b", patch: rosterPatch({ cadence: "monthly", depth: 50 }), track: false, now: 9, fallbackLocation: "Alpharetta, GA", by: "claude" });
  assert.equal(filed.status, "retired");
  assert.equal(filed.location, "Alpharetta, GA");
  assert.equal(keywordState(filed), "filed");
  assert.deepEqual(filed.schedule, { cadence: "monthly" }, "a filed keyword keeps its cadence and depth");
  const stopped = stoppedRow({ ...filed, status: "active" }, 11, "claude");
  assert.equal(stopped.stoppedAt, 11);
  assert.equal(keywordState(stopped), "retired");
  assert.equal(stopped.depth, 50, "stopping keeps every setting");

  // The summary's cost is the Tracking setup screen's total: one function.
  // (Fifty of each: a screen's total is in cents, and one keyword costs about a cent and a half a month.)
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const roster = [...many(50, (i) => kw(`a${i}`)), ...many(50, (i) => kw(`b${i}`, { device: "both" })), ...many(50, (i) => kw(`c${i}`, { status: "retired" })), ...many(50, (i) => kw(`d${i}`, { status: "retired", schedule: { cadence: "monthly" } }))];
  const s = rosterSummary(P, roster, [{ name: "Ceramic Coating", page: PAGE }]);
  assert.deepEqual(s.states, { filed: 100, tracking: 100, retired: 0 });
  assert.equal(s.cost.over30Days, trackingMonthlyCost(P, roster).usd);
  assert.ok(s.cost.ifFiledWereTracked.added > 0);
  assert.equal(s.cost.ifFiledWereTracked.over30Days, trackingMonthlyCost(P, roster.map((k) => ({ ...k, status: "active" }))).usd);
  log("  ok: states, row patches, filed keeps cadence/device/depth, stop keeps settings, summary cost = the screen's");
}

const srv = await startThrowawayServer({ password: PW });
let client;
async function connectMcp() {
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PW;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "bulk-check", version: "1" });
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
  if (process.env.VERBOSE) log(`\n→ ${name} ${JSON.stringify(args).slice(0, 600)}\n${text.slice(0, 2500)}`);
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 400)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return body;
}
async function table(name) {
  const r = await fetch(`${srv.base}/__vault/tables?names=${name}`, { headers: { cookie: srv.cookie } });
  return (await r.json()).tables[name] ?? [];
}
const row = async (q) => (await table("trackedKeyword")).find((k) => k.query === q);
const near = (a, b, tol = 0.02) => Math.abs(a - b) <= tol;
/** One keyword's own monthly cost from the price list, independent of the code under test: weekly checks of Google and of Maps. */
// Every keyword here is on a computer (alone or with a phone) with nothing stored yet, so each due computer check also asks for the Google AI Overview (+$0.0006).
const priceOf = ({ everyDays = 7, devices = 1, depth = 20 }) => (30 / everyDays) * (devices * (serpCheckCost(depth) + mapsCheckCost(100)) + AI_OVERVIEW_EXTRA);

try {
  const put = await srv.putVault({
    project: [P],
    servicePage: [SVC],
    trackedKeyword: [
      kw("ceramic coating"), // tracking
      kw("tint alpharetta", { status: "retired" }), // filed: never tracked (one one-off check is not a scheduled one)
      kw("ppf alpharetta", { status: "retired", stoppedAt: 100 }), // retired
      kw("old thing", { status: "retired" }), // retired from before stoppedAt existed: a scheduled check is stored
    ],
    serpCheck: [scheduledCheck, oneOff],
    workItem: [], playbook: [], annotation: [], gamePlanItem: [], issue: [], linkPlanItem: [], linkBudget: [], linkVendor: [], domainFlag: [], "~tombstones": [],
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  await connectMcp();

  // 1. The three states, the same in list_tracked_keywords, and LinkMap's fields untouched.
  log("\n1. list_tracked_keywords: three states");
  const all = await call("list_tracked_keywords", { project: P.id, state: "all", positions: false });
  const st = Object.fromEntries(all.keywords.map((k) => [k.keyword, k.state]));
  assert.deepEqual(st, { "ceramic coating": "tracking", "tint alpharetta": "filed", "ppf alpharetta": "retired", "old thing": "retired" });
  const first = all.keywords.find((k) => k.keyword === "ceramic coating");
  for (const f of ["id", "keyword", "status", "tier", "targetPage", "location", "device", "deviceChoice", "checkDepth", "priority", "tags", "sources", "addedAt", "createdBy"]) assert.ok(f in first, `${f} is still there for LinkMap`);
  assert.equal(first.status, "active", "status keeps the table's two words");
  const onlyFiled = await call("list_tracked_keywords", { project: P.id, state: "filed", positions: false });
  assert.deepEqual(onlyFiled.keywords.map((k) => k.keyword), ["tint alpharetta"]);
  const dflt = await call("list_tracked_keywords", { project: P.id, positions: false });
  assert.equal(dflt.total, 1, "the default still lists the tracking ones only");
  log("  ok: tracking / filed / retired (a pre-stoppedAt stop reads retired), old fields kept, default unchanged");

  // 2. The dry run: what is added, updated, skipped; the total cost.
  log("\n2. add_tracked_keywords: one dry run, one total cost");
  const list = [
    { keyword: "Ceramic Coating Cost", cadence: "biweekly", device: "both", depth: 50, tier: "supporting", targetPage: PAGE }, // filed with settings
    { keyword: "ceramic coating near me", tier: "money", targetPage: PAGE, priority: "high", tags: ["Ceramic Coating"] },
    { keyword: "best ceramic coating alpharetta", track: true, cadence: "daily", tier: "money", targetPage: PAGE }, // starts tracking
    { keyword: "ceramic coating 30004", track: true, device: "both", targetPage: PAGE }, // starts tracking, two devices
    { keyword: "ceramic coating buford ga", targetPage: BUFORD, tags: ["Ceramic Coating", "location"], cadence: "monthly" }, // another city, on its own page: fine
    { keyword: "ceramic coating buford", targetPage: PAGE }, // another city on a service page: skipped
    { keyword: "CERAMIC  coating   near me" }, // listed twice (case and spaces)
    { keyword: "ceramic coating", track: true }, // already tracking
    { keyword: "tint alpharetta", tier: "money", cadence: "weekly" }, // filed already: gets the facts (updated)
    { keyword: "broken custom", cadence: "custom" }, // invalid
    { keyword: "tint alpharetta ", tier: "money", cadence: "weekly" }, // the same keyword again (spaces)
  ];
  const before = await table("trackedKeyword");
  const dry = await call("add_tracked_keywords", { project: P.id, keywords: list });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.wrote, false, "no confirm: the dry run");
  assert.deepEqual((await table("trackedKeyword")).map((k) => k.id).sort(), before.map((k) => k.id).sort(), "nothing written");
  assert.match(dry.summary, /pass confirm: true/);
  assert.equal(dry.counts.requested, list.length);
  assert.equal(dry.counts.added, 5, "five new keywords");
  assert.equal(dry.counts.updated, 1, "the filed one that got facts");
  assert.equal(dry.counts.startTracking, 2);
  const codes = Object.fromEntries(dry.skipped.map((s) => [s.keyword, s.code]));
  assert.equal(codes["ceramic coating buford"], "otherCity");
  assert.equal(dry.skipped.find((s) => s.code === "otherCity").place, "Buford");
  assert.equal(codes["CERAMIC  coating   near me"], "duplicate-in-list");
  assert.equal(codes["ceramic coating"], "duplicate");
  assert.equal(codes["broken custom"], "invalid");
  assert.equal(codes["tint alpharetta "], "duplicate-in-list");
  assert.equal(dry.skipped.length, 5);
  assert.ok(!dry.skipped.some((s) => s.keyword === "ceramic coating buford ga"), "another city on ITS page is not skipped");
  const item = (q) => dry.items.find((i) => i.keyword === q);
  assert.equal(item("ceramic coating cost").state, "filed");
  assert.equal(item("ceramic coating cost").costPerMonth, undefined, "filed: no cost");
  assert.equal(item("best ceramic coating alpharetta").state, "tracking");
  assert.equal(item("tint alpharetta").result, "updated");
  assert.equal(item("tint alpharetta").state, "filed", "a filed keyword given facts stays filed");

  // The total: the screen's function, before and after; and the sum of what each keyword adds.
  const proj = { ...P };
  const afterRoster = [
    kw("ceramic coating"),
    kw("best ceramic coating alpharetta", { schedule: { cadence: "daily" } }),
    kw("ceramic coating 30004", { device: "both" }),
  ];
  const wantAfter = tmc(proj, afterRoster).usd;
  const wantBefore = tmc(proj, [kw("ceramic coating")]).usd;
  assert.equal(dry.cost.over30Days.before, wantBefore, "before = the screen's total today");
  assert.equal(dry.cost.over30Days.after, wantAfter, "after = the screen's total with these two switched on");
  assert.ok(near(dry.cost.over30Days.added, wantAfter - wantBefore, 0.001));
  const singles = priceOf({ everyDays: 1 }) + priceOf({ devices: 2 });
  assert.equal(item("best ceramic coating alpharetta").costPerMonth, +priceOf({ everyDays: 1 }).toFixed(4), "one keyword's cost is its checks times the price list");
  assert.equal(item("ceramic coating 30004").costPerMonth, +priceOf({ devices: 2 }).toFixed(4));
  assert.ok(near(dry.cost.over30Days.added, singles), `the total (${dry.cost.over30Days.added}) equals the sum of the single-keyword costs (${singles.toFixed(4)})`);
  assert.ok(dry.cost.lines["Google rankings"] && dry.cost.lines["Google Maps rank"], "the lines that moved are named");
  assert.equal(await row("ceramic coating cost"), undefined);
  log(`  ok: dry run lists added/updated/skipped, total ${dry.cost.over30Days.before} → ${dry.cost.over30Days.after} = the screen's, = the sum of the singles`);

  // 3. confirm: true applies the same list; filed keywords keep cadence, device and depth.
  log("\n3. confirm applies it");
  const done = await call("add_tracked_keywords", { project: P.id, keywords: list, confirm: true });
  assert.equal(done.wrote, true);
  assert.equal(done.dryRun, false);
  assert.deepEqual(done.counts, dry.counts, "what was shown is what was done");
  assert.equal(done.cost.over30Days.after, dry.cost.over30Days.after);
  const cost1 = await row("ceramic coating cost");
  assert.equal(cost1.status, "retired", "filed: not tracked");
  assert.equal(cost1.stoppedAt, undefined, "never tracked: filed, not retired");
  assert.deepEqual(cost1.schedule, { cadence: "biweekly" }, "cadence waits on the filed keyword");
  assert.equal(cost1.device, "both");
  assert.equal(cost1.depth, 50);
  assert.equal(cost1.pageUrl, PAGE);
  assert.equal(cost1.location, "Alpharetta, GA", "no location given: the client's");
  assert.equal(cost1.createdBy, "claude");
  assert.equal((await row("best ceramic coating alpharetta")).status, "active");
  assert.equal((await row("tint alpharetta")).tier, "money", "an existing filed keyword got its facts");
  assert.equal((await row("ceramic coating buford")), undefined, "the other-city keyword on a service page was not written");
  assert.equal((await row("ceramic coating buford ga")).pageUrl, BUFORD);
  assert.equal((await table("trackedKeyword")).length, 4 + 5, "four before, five new");
  const read = await call("list_tracked_keywords", { project: P.id, state: "filed", positions: false });
  const r = read.keywords.find((k) => k.keyword === "ceramic coating cost");
  assert.equal(r.state, "filed");
  assert.deepEqual(r.ownCadence, { cadence: "biweekly" });
  assert.equal(r.deviceChoice, "both");
  assert.equal(r.checkDepth, 50);
  // Filing costs nothing: the schedule's cost counts only the keywords that track.
  const rs = await call("rank_schedule", { project: P.id });
  assert.equal(rs.costOver30Days.usd, tmc(P, afterRoster).lines.google, "rank_schedule's Google total = the bulk total's line");
  assert.deepEqual(rs.keywords.map((k) => k.keyword).sort(), ["best ceramic coating alpharetta", "ceramic coating", "ceramic coating 30004"], "only the tracking ones are scheduled");
  // The same list again: everything is a duplicate, nothing is written.
  const again = await call("add_tracked_keywords", { project: P.id, keywords: list.filter((x) => !["ceramic coating buford", "broken custom"].includes(x.keyword)), confirm: true });
  assert.equal(again.wrote, false);
  assert.equal(again.counts.added + again.counts.updated, 0);
  log("  ok: applied as shown; filed keeps cadence/device/depth, costs nothing; a repeat changes nothing");

  // 4. update_tracked_keywords.
  log("\n4. update_tracked_keywords");
  const up = [
    { keyword: "ceramic coating cost", track: true }, // starts tracking, at its own biweekly / both / top 50
    { keyword: "tint alpharetta", device: "mobile", depth: 30 }, // filed: settings only
    { keyword: "ceramic coating", device: "both" }, // tracked: costs more
    { keyword: "no such keyword", tier: "money" },
  ];
  const upDry = await call("update_tracked_keywords", { project: P.id, keywords: up });
  assert.equal(upDry.wrote, false);
  assert.equal(upDry.skipped.length, 1);
  assert.equal(upDry.skipped[0].code, "not-on-roster");
  assert.equal(upDry.counts.startTracking, 1);
  const base = [kw("ceramic coating"), kw("best ceramic coating alpharetta", { schedule: { cadence: "daily" } }), kw("ceramic coating 30004", { device: "both" })];
  const wantUp = tmc(P, [{ ...base[0], device: "both" }, base[1], base[2], kw("ceramic coating cost", { schedule: { cadence: "biweekly" }, device: "both", depth: 50 })]).usd;
  assert.equal(upDry.cost.over30Days.before, tmc(P, base).usd);
  assert.equal(upDry.cost.over30Days.after, wantUp, "the screen's total with the device change and the new tracking");
  assert.ok(upDry.cost.over30Days.added > 0);
  assert.equal((await row("ceramic coating")).device, undefined, "dry run: nothing saved");
  const upDone = await call("update_tracked_keywords", { project: P.id, keywords: up, confirm: true });
  assert.equal(upDone.wrote, true);
  assert.equal((await row("ceramic coating cost")).status, "active");
  assert.equal((await row("ceramic coating cost")).depth, 50, "its settings, made while filed, are what tracking starts with");
  const tint = await row("tint alpharetta");
  assert.equal(tint.status, "retired", "settings only: still filed");
  assert.equal(tint.device, "mobile");
  assert.equal(tint.depth, 30);
  assert.equal((await row("ceramic coating")).device, "both");
  log("  ok: dry run first, total = the screen's, filed keeps settings and tracking starts with them");

  // 5. untrack_keywords keeps every stored result.
  log("\n5. untrack_keywords");
  const checksBefore = (await table("serpCheck")).length;
  const rowsBefore = (await table("trackedKeyword")).length;
  const un = [{ k: "ceramic coating cost" }, { k: "best ceramic coating alpharetta" }, { k: "tint alpharetta" }, { k: "ppf alpharetta" }, { k: "not here" }].map((x) => x.k);
  const unDry = await call("untrack_keywords", { project: P.id, keywords: un });
  assert.equal(unDry.wrote, false);
  assert.equal(unDry.counts.stopped, 2);
  assert.deepEqual(unDry.skipped.map((s) => s.code).sort(), ["not-on-roster", "not-tracking", "not-tracking"]);
  assert.ok(unDry.cost.over30Days.after < unDry.cost.over30Days.before, "stopping saves money");
  assert.equal((await row("best ceramic coating alpharetta")).status, "active", "dry run: still tracking");
  const unDone = await call("untrack_keywords", { project: P.id, keywords: un, confirm: true });
  assert.equal(unDone.wrote, true);
  const stoppedKw = await row("best ceramic coating alpharetta");
  assert.equal(stoppedKw.status, "retired");
  assert.ok(stoppedKw.stoppedAt > 0, "marked as stopped: retired, not filed");
  assert.deepEqual(stoppedKw.schedule, { cadence: "daily" }, "its settings stay");
  assert.equal(stoppedKw.tier, "money");
  assert.equal((await table("serpCheck")).length, checksBefore, "every stored check is still there");
  assert.equal((await table("trackedKeyword")).length, rowsBefore, "no keyword row is deleted");
  assert.equal((await row("tint alpharetta")).stoppedAt, undefined, "a filed keyword is not turned into a retired one");
  const after = await call("list_tracked_keywords", { project: P.id, state: "all", positions: false });
  assert.equal(after.keywords.find((k) => k.keyword === "best ceramic coating alpharetta").state, "retired");
  assert.equal(after.keywords.find((k) => k.keyword === "tint alpharetta").state, "filed");
  const rsAfter = await call("rank_schedule", { project: P.id });
  assert.ok(!rsAfter.keywords.some((k) => k.keyword === "ceramic coating cost"), "not scheduled any more");
  const second = await call("untrack_keywords", { project: P.id, keywords: un, confirm: true });
  assert.equal(second.wrote, false, "a repeat stops nothing");
  log("  ok: stopped, marked retired, settings and every stored check kept, nothing deleted");

  // 6. The summary: counts and the screen's cost, short.
  log("\n6. list_tracked_keywords summary");
  const sum = await call("list_tracked_keywords", { project: P.id, summary: true });
  assert.equal(sum.keywords, undefined, "counts, not rows");
  const rosterNow = await table("trackedKeyword");
  assert.equal(sum.total, rosterNow.length);
  assert.equal(sum.states.tracking + sum.states.filed + sum.states.retired, sum.total);
  assert.equal(sum.states.tracking, rosterNow.filter((k) => k.status === "active").length);
  assert.equal(sum.states.retired, 4, "ppf alpharetta (marked), old thing (a scheduled check stored) and the two stopped just now");
  assert.equal(sum.cost.over30Days, tmc(P, rosterNow).usd, "the summary's cost is the screen's total");
  assert.ok(sum.cost.ifFiledWereTracked.added > 0);
  const svc = sum.byService.find((s) => s.service === "Ceramic Coating");
  assert.ok(svc && svc.total >= 5, "keywords grouped by the service their page is");
  assert.ok(JSON.stringify(sum).length < 3500, `a big client's read stays short (${JSON.stringify(sum).length} characters)`);
  log("  ok: counts by state, tier, service, cadence, device, depth; cost = the screen's");

  // 7. The singles take the same fields, and set_rank_schedule's keyword cadence works on a filed keyword.
  log("\n7. the single tools on a filed keyword");
  const single = await call("add_tracked_keyword", { project: P.id, keyword: "ceramic coating johns creek", track: false, cadence: "monthly", depth: 40, device: "both" });
  assert.equal(single.keyword.state, "filed");
  assert.deepEqual(single.keyword.ownCadence, { cadence: "monthly" });
  assert.equal(single.keyword.checkDepth, 40);
  const sched = await call("set_rank_schedule", { project: P.id, keyword: "ceramic coating johns creek", cadence: "weekly" });
  assert.equal(sched.wrote, true, "a filed keyword takes its own cadence, no cost to confirm");
  assert.deepEqual((await row("ceramic coating johns creek")).schedule, { cadence: "weekly" });
  const gate = await call("update_tracked_keyword", { project: P.id, keyword: "ceramic coating johns creek", status: "active", cadence: "daily" });
  assert.equal(gate.wrote, false, "daily on both devices at depth 40 costs more than the weekly it had: asked first, as for a device");
  assert.match(gate.summary, /confirm: true/);
  const upOne = await call("update_tracked_keyword", { project: P.id, keyword: "ceramic coating johns creek", status: "active", cadence: "daily", confirm: true });
  assert.match(upOne.summary, /tracking/i);
  const stopOne = await call("update_tracked_keyword", { project: P.id, keyword: "ceramic coating johns creek", status: "retired" });
  assert.match(stopOne.summary, /retired/);
  assert.ok((await row("ceramic coating johns creek")).stoppedAt > 0);
  log("  ok");

  // 8. Refusals: a misspelt field, too many keywords.
  log("\n8. refusals");
  await call("add_tracked_keywords", { project: P.id, keywords: [{ keyword: "x", page: PAGE }] }, { expectError: true });
  await call("add_tracked_keywords", { project: P.id, keywords: Array.from({ length: 501 }, (_, i) => ({ keyword: `k${i}` })) }, { expectError: true });
  await call("add_tracked_keywords", { project: P.id, keywords: [] }, { expectError: true });
  log("  ok: unknown fields and over 500 keywords are refused, nothing written");

  log("\nbulk keyword check passed");
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await srv.stop();
  process.exit(process.exitCode ?? 0);
}
