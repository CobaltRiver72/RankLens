// FIX 21, the data half: a stored Google check set aside, the broken-check rule, goto-wrapped results, a stored grid scan re-scored for the right "you", the AI rounds and
// the report_layout summary. In-memory stores and pure functions: no server, no network, no spend. Run: node test/fix21_data_check.mjs (through tsx).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { findBrokenChecks, rereadGoto, setBrokenAside } from "../server/serpAside.mjs";
import { openPlaceLookup } from "../server/outOfArea.mjs";
import { rescoreScans } from "../server/gridRescore.mjs";
import { zeroResultsVerdict } from "../src/lib/serp/suspect.ts";
import { unwrapGoto, wrappedDomain } from "../src/lib/serp/goto.ts";
import { domainOf, positionOf } from "../src/lib/rank/competitors.ts";
import { dropSetAside, isSetAside, isUnusable } from "../src/lib/serp/aside.ts";
import { eligibleCheck } from "../src/lib/rank/checkEligibility.ts";
import { ownKeysOf, rescorePoints } from "../src/lib/grid/rescore.ts";
import { bestAvailableCycles, newestFullCycles, summarizeCycles } from "../src/lib/ai/cycles.ts";
import { recoverLostChecks } from "../server/recoverChecks.mjs";
import { layoutSummary } from "../mcp/tools/reportLayoutSummary.mjs";
import { gridPoints } from "../src/lib/grid/geometry.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const T0 = Date.parse("2026-10-29T14:00:00Z");
const NAPLES = "Naples,Florida,United States";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fix21-"));
const store = (await openMarketStore(path.join(dir, "market.sqlite"))).store;

const org = (rows) => rows.map(([rank, domain, title, url]) => ({ type: "organic", rankGroup: rank, domain, title: title ?? domain, url: url ?? `https://${domain}/` }));
let n = 0;
/** One stored Google check. `resultsCount` is what Google reported. */
function check(o) {
  const id = o.id ?? `c${++n}`;
  assert.ok(store.addCheck({ id, projectId: o.project ?? "p1", keyword: o.keyword ?? "ppf near me", locationName: o.location ?? NAPLES, device: o.device ?? "mobile", depth: 20, checkedAt: o.at ?? T0, items: o.items, itemTypes: ["organic"], resultsCount: o.resultsCount, kind: o.kind }, "schedule"));
  return id;
}
const GOOD = org([[1, "rival.example", "Rival PPF Naples, FL"], [2, "client.example", "Client Auto"], [3, "other.example", "Other Shop Naples"]]);
const OUT_OF_STATE = org([[1, "a.example", "Elite Wraps Dallas, TX"], [2, "b.example", "Max Tint Phoenix, AZ"], [3, "c.example", "Pro PPF Atlanta, GA"], [4, "e.example", "Boston Wraps, Boston, MA"], [5, "f.example", "Seattle PPF, Seattle, WA"], [6, "g.example", "Denver Tint Denver, CO"], [7, "d.example", "Local Shop Naples, FL"]]);
// FIX 23: the broken-check rule reads distance from the shop pin; these clients sit in Naples FL and their website is client.example.
const places = await openPlaceLookup();
const NAPLES_PIN = { lat: 26.1420, lng: -81.7948, source: "gbp", confirmedAt: 1 };
const projects = { p2: { domain: "client.example", homePoint: NAPLES_PIN }, p3: { domain: "client.example", homePoint: NAPLES_PIN } };
const THREE_OUT = org([[1, "a.example", "Elite Wraps Dallas, TX"], [2, "b.example", "Max Tint Phoenix, AZ"], [3, "c.example", "Pro PPF Atlanta, GA"], [4, "d.example", "Local Shop Naples, FL"]]);

// --- 1. set aside ---------------------------------------------------------------------------------------------------------------------------------------------------
{
  const a = check({ id: "good-1", at: T0 - 2 * DAY, items: GOOD, resultsCount: 90000 });
  const b = check({ id: "good-2", at: T0, items: GOOD, resultsCount: 91000 });
  const before = store.latest("p1");
  assert.equal(before.length, 1);
  assert.equal(before[0].id, b, "the newest check is the latest");
  const lc = JSON.stringify([...store.lastChecked("p1")]);
  const fc = JSON.stringify([...store.failedChecks("p1")]);

  const r = store.setCheckAside(b, true, { reason: "test: wrong place", by: "claude", at: T0 + 1000 });
  assert.equal(r.changed, true);
  assert.equal(r.check.asideAt, T0 + 1000);
  assert.equal(r.check.asideReason, "test: wrong place");
  assert.equal(r.check.asideBy, "claude");
  assert.equal(store.latest("p1")[0].id, a, "the latest is now the check before: set aside is left out");
  assert.equal(store.latest("p1", { includeSetAside: true })[0].id, b, "includeSetAside brings it back into the read");
  assert.equal(store.latest("p1", { includeSetAside: true })[0].asideBy, "claude");
  assert.deepEqual(store.history("p1", "ppf near me", { from: 0, to: T0 + DAY }).map((c) => c.id), [a]);
  assert.deepEqual(store.history("p1", "ppf near me", { from: 0, to: T0 + DAY, includeSetAside: true }).map((c) => c.id), [a, b]);
  assert.deepEqual(store.checksBetween("p1", { from: 0, to: T0 + DAY }).map((c) => c.id), [a]);
  assert.deepEqual(store.checksBetween("p1", { from: 0, to: T0 + DAY, includeSetAside: true }).map((c) => c.id), [a, b]);
  assert.equal(store.positions("p1", "ppf near me", ["client.example"], { from: 0, to: T0 + DAY }).length, 1);
  assert.equal(store.positions("p1", "ppf near me", ["client.example"], { from: 0, to: T0 + DAY, includeSetAside: true }).length, 2);
  assert.equal(store.newestCheck("p1", "ppf near me").id, a);
  assert.equal(store.checkAsideCount("p1"), 1);
  assert.equal(store.lastGood("p1", "ppf near me", NAPLES, "mobile", T0 + DAY).id, a, "a set-aside check is never the check before the next one");
  ok("set aside: kept with who and why, left out of latest, history, checks, positions and newestCheck; includeSetAside reads it");

  // No spend: what the scheduler sees as checked, failed or retryable does not move.
  assert.equal(JSON.stringify([...store.lastChecked("p1")]), lc, "lastChecked is unchanged: no extra check becomes due");
  assert.equal(JSON.stringify([...store.failedChecks("p1")]), fc);
  ok("setting the newest check aside changes nothing the scheduler reads as due, failed or retryable (no spend)");

  const again = store.setCheckAside(b, true, { by: "claude" });
  assert.equal(again.changed, false, "twice is a no-op");
  const log = store.checkAsideLog("p1");
  assert.equal(log.length, 1);
  assert.deepEqual([log[0].checkId, log[0].aside, log[0].by], [b, true, "claude"]);
  const back = store.setCheckAside(b, false, { by: "you", at: T0 + 2000 });
  assert.equal(back.changed, true);
  assert.equal(back.check.asideAt, undefined);
  assert.equal(store.latest("p1")[0].id, b, "brought back: counts again");
  assert.equal(store.checkAsideLog("p1").length, 2);
  assert.equal(store.checkAsideCount("p1"), 0);
  assert.equal(store.setCheckAside("nope", true).error, "notfound");
  ok("bring back clears the flag, twice changes nothing, every change is one log row");

  // The shared predicate.
  const rows = [{ id: 1 }, { id: 2, asideAt: 5 }];
  assert.deepEqual(dropSetAside(rows).map((x) => x.id), [1]);
  assert.deepEqual(dropSetAside(rows, true).map((x) => x.id), [1, 2]);
  assert.equal(isSetAside(rows[1]), true);
  assert.equal(isUnusable({ suspect: "x" }), true);
  assert.equal(eligibleCheck({ keyword: "k", asideAt: 5 }, {}, [{ query: "k", status: "active" }]), false, "a set-aside check is not eligible for the app's tiles");
  ok("the shared predicate (dropSetAside / isSetAside / isUnusable) and the app's eligibility agree");

  // An errored check has nothing to count.
  store.addCheck({ id: "err-1", projectId: "p1", keyword: "ppf near me", locationName: NAPLES, device: "mobile", depth: 20, checkedAt: T0 + 5, error: "boom" }, "schedule");
  assert.equal(store.setCheckAside("err-1", true).error, "errored");
  ok("a failed check cannot be set aside");
}

// --- 2. the broken-check rule ---------------------------------------------------------------------------------------------------------------------------------------
{
  const v = zeroResultsVerdict({ resultsCount: 0, locationName: NAPLES, items: OUT_OF_STATE });
  assert.ok(v && "broken" in v, JSON.stringify(v));
  assert.match(v.broken, /0 results/);
  assert.match(v.broken, /Texas|Arizona|Georgia/);
  assert.equal(zeroResultsVerdict({ resultsCount: 90000, locationName: NAPLES, items: OUT_OF_STATE }), null, "Google gave a normal answer: not judged");
  assert.equal(zeroResultsVerdict({ locationName: NAPLES, items: OUT_OF_STATE }), null, "no count stored: not judged");
  const held = zeroResultsVerdict({ resultsCount: 0, locationName: NAPLES, items: GOOD });
  assert.ok(held && "heldBack" in held);
  ok("zeroResultsVerdict: 0 results + out-of-state is broken; 0 results alone is held back; a normal count is never judged");

  // Four days of broken mobile checks for two clients, plus normal ones that must not be touched.
  for (let d = 0; d < 4; d++) {
    check({ id: `b-p2-${d}`, project: "p2", keyword: "window tint near me", at: Date.parse("2026-10-28T15:00:00Z") + d * DAY, items: OUT_OF_STATE, resultsCount: 0 });
    check({ id: `ok-p2-${d}`, project: "p2", keyword: "window tint naples", device: "desktop", at: Date.parse("2026-10-28T15:00:00Z") + d * DAY, items: GOOD, resultsCount: 50000 });
  }
  check({ id: "b-p3", project: "p3", keyword: "ppf near me", at: Date.parse("2026-10-30T15:00:00Z"), items: OUT_OF_STATE, resultsCount: 0 });
  check({ id: "held-p3", project: "p3", keyword: "ceramic near me", at: Date.parse("2026-10-30T16:00:00Z"), items: THREE_OUT, resultsCount: 0 });
  const from = Date.parse("2026-10-28T00:00:00Z");
  const to = Date.parse("2026-10-31T23:59:59Z");
  const dry = findBrokenChecks(store, { places, projects, from, to });
  assert.equal(dry.found.length, 5, "all four days of the streak (the third and fourth are not 'accepted') plus the other client's");
  assert.deepEqual(dry.byClient, { p2: 4, p3: 1 });
  assert.deepEqual(dry.heldBack.filter((x) => x.client !== "p1").map((x) => x.checkId), ["held-p3"], "3 of 10 out of area: held for a person (p1 has no pin in this test: its checks are held too)");
  const row = dry.found.find((x) => x.checkId === "b-p3");
  assert.deepEqual([row.client, row.keyword, row.device, row.day], ["p3", "ppf near me", "mobile", "2026-10-30"]);
  assert.match(row.why, /more than 60 miles/);
  assert.equal(store.checkAsideCount(), 0, "a dry run (find) writes nothing");
  assert.equal(findBrokenChecks(store, { places, projects, project: "p2", from, to }).found.length, 4, "one client");
  ok("findBrokenChecks lists every broken check with client, keyword, device, day and why; held-back apart; the dry run writes nothing");

  // A ZIP check: its location name carries no state; the client's other checks say Florida.
  check({ id: "zip-p2", project: "p2", keyword: "tint 34102", location: "34102,United States", at: Date.parse("2026-10-30T12:00:00Z"), items: OUT_OF_STATE, resultsCount: 0 });
  const withZip = findBrokenChecks(store, { places, projects, project: "p2", from, to });
  assert.ok(withZip.found.some((x) => x.checkId === "zip-p2"), "a check whose location is a ZIP is measured from the shop pin, not from a state name");
  assert.match(withZip.found.find((x) => x.checkId === "zip-p2").pin, /shop pin/);
  store.db.prepare("DELETE FROM serp_item WHERE check_id = 'zip-p2'").run();
  store.db.prepare("DELETE FROM serp_check WHERE id = 'zip-p2'").run();
  const only = setBrokenAside(store, dry.found, { by: "auto", at: T0, ids: ["b-p2-0", "b-p3"] });
  assert.equal(only.setAside, 2);
  assert.equal(store.checkById("b-p3").asideBy, "auto");
  assert.match(store.checkById("b-p3").asideReason, /more than 60 miles/);
  const all = setBrokenAside(store, dry.found, { by: "auto", at: T0 + 1 });
  assert.equal(all.setAside, 3);
  assert.equal(all.alreadyAside, 2, "running it twice sets nothing twice");
  assert.equal(findBrokenChecks(store, { places, projects, from, to }).found.length, 0, "a second run finds nothing new");
  assert.equal(store.latest("p2").length, 1, "p2's broken mobile checks are all out; only its good desktop keyword is left");
  assert.equal(store.latest("p2")[0].keyword, "window tint naples");
  // A late check stored for the same days (recover_lost_checks) is found by a later run.
  check({ id: "b-p2-late", project: "p2", keyword: "wrap near me", at: Date.parse("2026-10-29T20:00:00Z"), items: OUT_OF_STATE, resultsCount: 0 });
  assert.deepEqual(findBrokenChecks(store, { places, projects, from, to }).found.map((x) => x.checkId), ["b-p2-late"]);
  ok("confirm sets exactly the chosen ids aside (auto), is idempotent, and a later run picks up checks stored afterwards");
}

// --- 3. goto-wrapped results ----------------------------------------------------------------------------------------------------------------------------------------
{
  const enc = "https://www.fricks-detailing.example/window-tinting/";
  assert.equal(unwrapGoto(`https://www.google.com/goto?url=${encodeURIComponent(enc)}&sa=U`), enc);
  assert.equal(unwrapGoto(`https://google.com/goto?url=${encodeURIComponent(enc)}`), enc);
  assert.equal(unwrapGoto(`https://www.google.com/url?q=${encodeURIComponent(enc)}`), enc);
  const b64 = Buffer.from(enc).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  assert.equal(unwrapGoto(`https://www.google.com/goto?url=${b64}`), enc, "a base64 target is read too");
  assert.equal(unwrapGoto("https://www.google.com/maps/place/x"), null);
  assert.equal(unwrapGoto("https://shop.example/goto?url=https://x.example/"), null, "only Google's own goto");
  assert.equal(unwrapGoto("https://www.google.com/goto?url=https://www.google.com/search?q=x"), null, "a wrapper around Google itself is not a shop");
  assert.equal(wrappedDomain({ domain: "google.com", url: `https://www.google.com/goto?url=${encodeURIComponent(enc)}` }), "fricks-detailing.example");
  assert.equal(domainOf({ domain: "google.com", url: `https://www.google.com/goto?url=${encodeURIComponent(enc)}` }), "fricks-detailing.example");
  assert.equal(domainOf({ domain: "rival.example", url: "https://rival.example/" }), "rival.example");
  ok("unwrapGoto reads percent-encoded and base64 targets; domainOf gives the shop's own site");

  const wrapped = (shop, path = "") => ({ type: "organic", rankGroup: 0, domain: "google.com", title: "Shop", url: `https://www.google.com/goto?url=${encodeURIComponent(`https://${shop}/${path}`)}` });
  const items = [{ ...org([[1, "rival.example"]])[0] }, { ...wrapped("fricks.example", "window-tinting-auburn-mi/"), rankGroup: 2 }, ...org([[3, "third.example"]])];
  assert.equal(positionOf(items, "fricks.example"), 2, "positionOf reads the wrapped result as the shop");
  const id = check({ id: "goto-1", project: "p4", keyword: "window tinting auburn mi", location: "Auburn,Michigan,United States", device: "desktop", at: T0, items, resultsCount: 200000 });
  const row = store.db.prepare("SELECT domain, url FROM serp_item WHERE check_id = ? AND pos = 2").get(id);
  assert.equal(row.domain, "fricks.example", "a NEW check stores the shop's own domain for a wrapped result");
  assert.match(row.url, /google\.com\/goto/, "the wrapper address is kept");
  ok("new checks are stored under the site the wrapper points to");

  // An old check, stored before the fix: the wrapped result sits under google.com.
  const old = check({ id: "goto-old", project: "p4", keyword: "paint protection film centennial", location: "Centennial,Colorado,United States", device: "desktop", at: T0 - DAY, items: org([[1, "rival.example"], [2, "x.example"]]), resultsCount: 1000 });
  store.db.prepare("INSERT INTO serp_item (check_id, type, pos, domain, url, title) VALUES (?, 'organic', 3, 'google.com', ?, 'SpeedEFX')").run(old, `https://www.google.com/goto?url=${encodeURIComponent("https://speedefx.example/ppf/")}`);
  store.db.prepare("INSERT INTO serp_item (check_id, type, pos, domain, url, title) VALUES (?, 'organic', 4, 'google.com', 'https://www.google.com/goto', 'Nothing')").run(old);
  const dry = rereadGoto(store, { project: "p4", from: 0, to: T0 + DAY, domains: { p4: "speedefx.example" }, dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.checksAffected, 1);
  assert.equal(dry.resultsToRead, 1);
  assert.equal(dry.unreadable, 1, "a wrapped address that names no site is counted, not guessed");
  assert.equal(dry.clientRankChanges, 1);
  assert.deepEqual([dry.checks[0].keyword, dry.checks[0].clientRankBefore, dry.checks[0].clientRankAfter, dry.checks[0].rankChanged], ["paint protection film centennial", null, 3, true]);
  assert.equal(store.db.prepare("SELECT domain FROM serp_item WHERE check_id = ? AND pos = 3").get(old).domain, "google.com", "the dry run writes nothing");
  const done = rereadGoto(store, { project: "p4", from: 0, to: T0 + DAY, domains: { p4: "speedefx.example" }, dryRun: false, by: "claude", at: T0 });
  assert.equal(done.resultsChanged, 1);
  assert.equal(store.db.prepare("SELECT domain FROM serp_item WHERE check_id = ? AND pos = 3").get(old).domain, "speedefx.example");
  assert.equal(store.positions("p4", "paint protection film centennial", ["speedefx.example"], { from: 0, to: T0 + DAY })[0].positions["speedefx.example"], 3, "the store's own positions read the shop at #3 now");
  assert.equal(store.db.prepare("SELECT old_domain, new_domain FROM serp_item_goto_log WHERE check_id = ?").get(old).old_domain, "google.com", "the old domain is kept in a log");
  const twice = rereadGoto(store, { project: "p4", from: 0, to: T0 + DAY, domains: { p4: "speedefx.example" }, dryRun: false });
  assert.equal(twice.resultsChanged, 0, "twice changes nothing");
  assert.equal(twice.alreadyRead, 2, "both results already under the shop's domain (the new check's and the re-read one) are counted");
  ok("the free re-read: the dry run lists the client's rank before/after and writes nothing; the apply stores the shop's domain, keeps the old, is idempotent");
}

// --- 4. re-score a stored grid scan by listing id ---------------------------------------------------------------------------------------------------------------------
{
  const HOME = { lat: 39.7392, lng: -104.9903 };
  const CFG = { size: 5, spacingMiles: 1, zoom: 12 };
  const mk = (id, keyword) => {
    store.createScan({ id, client: "deco", keyword, center: HOME, size: 5, spacing: 1, zoom: 12, device: "desktop", startedAt: T0, cost: 0.015 });
    // The shop (cid 777, website tintamerica.example) is #1 on 24 of 25 points; at one point it is not listed. The scanner (no cid known then) stored rank null at every point.
    const pts = gridPoints(HOME, CFG).map((p, i) => ({ ...p, rank: null, top: i === 24 ? ["9", "5", "8", "6", "4"] : ["777", "9", "5", "8", "6"] }));
    store.addGridPoints(id, pts, [{ key: "777", title: "DeCo Tint PPF Wrap", domain: "tintamerica.example" }, { key: "9", title: "Rival", domain: "rival.example" }, { key: "5", title: "Other", domain: "other.example" }, { key: "8", title: "Eight", domain: "eight.example" }, { key: "6", title: "Six", domain: "six.example" }, { key: "4", title: "Four", domain: "four.example" }]);
    store.finishScan(id, { status: "done", finishedAt: T0 + 60_000 });
  };
  mk("deco-1", "window tinting sheridan co");
  mk("deco-2", "ppf near me");
  const { points, businesses } = store.scanPoints("deco-1");
  assert.deepEqual(ownKeysOf(points, businesses, { domain: "decotinting.example" }), { keys: [], matchedBy: null }, "by the client's own website the shop's pin is a stranger");
  assert.deepEqual(ownKeysOf(points, businesses, { cid: "777", domain: "decotinting.example" }), { keys: ["777"], matchedBy: "cid" });
  assert.deepEqual(ownKeysOf(points, businesses, { domain: "rival.example" }).matchedBy, "domain", "the domain is the fallback");
  const r = rescorePoints(points, businesses, { cid: "777", domain: "decotinting.example" });
  assert.equal(r.before.shareTop3, 0);
  assert.equal(r.after.shareTop3, 96);
  assert.equal(r.after.foundAt, 96);
  assert.equal(r.listingWebsite, "tintamerica.example");
  assert.equal(r.changes.length, 24);
  // A sister branch on the client's own website, with its own listing id: with the client's id known it is another listing, never "you".
  const sisters = { ...businesses, "888": { title: "Client Branch Two", domain: "decotinting.example" } };
  const sisterPts = points.map((p) => ({ ...p, top: p.top.map((k) => (k === "777" ? "888" : k)) }));
  assert.deepEqual(ownKeysOf(sisterPts, sisters, { cid: "777", domain: "decotinting.example" }), { keys: [], matchedBy: null }, "the client's cid is known and not in the scan: the sister branch (another cid, same website) is not you");
  assert.deepEqual(ownKeysOf(sisterPts, sisters, { domain: "decotinting.example" }).keys, ["888"], "with no listing id known the website is all there is");
  assert.equal(rescorePoints(sisterPts, sisters, { cid: "777", domain: "decotinting.example" }).changes.length, 0, "so a correct 0% scan is not rewritten with the sister branch's ranks");
  ok("rescorePoints: matched by listing id first (not the website), 0% becomes 96%; a sister branch with another listing id is never you");

  const dry = rescoreScans(store, { client: "deco", who: { cid: "777", domain: "decotinting.example" }, dryRun: true });
  assert.equal(dry.scansRead, 2);
  assert.equal(dry.scansChanged, 2);
  assert.deepEqual([dry.scans[0].before.shareTop3, dry.scans[0].after.shareTop3, dry.scans[0].matchedBy, dry.scans[0].listingWebsite], [0, 96, "cid", "tintamerica.example"]);
  assert.equal(store.scanPoints("deco-1").points.find((p) => p.row === 0 && p.col === 0).rank, null, "the dry run changes nothing");
  const noId = rescoreScans(store, { client: "deco", who: { domain: "decotinting.example" }, dryRun: true });
  assert.equal(noId.scansChanged, 0);
  assert.equal(noId.skippedNoMatch, 2, "with no listing id and a website nothing matches: nothing is guessed");
  const real = rescoreScans(store, { client: "deco", who: { cid: "777", domain: "decotinting.example" }, scanIds: ["deco-1"], dryRun: false, by: "claude", at: T0 });
  assert.equal(real.scansChanged, 1);
  assert.equal(store.scanPoints("deco-1").points.find((p) => p.row === 0 && p.col === 0).rank, 1);
  assert.equal(store.scanPoints("deco-2").points.find((p) => p.row === 0 && p.col === 0).rank, null, "only the named scan was rewritten");
  assert.equal(rescoreScans(store, { client: "deco", who: { cid: "777" }, scanIds: ["deco-1"], dryRun: true }).scansChanged, 0, "twice changes nothing");
  assert.equal(store.rescoredScans("deco")["deco-1"].times, 1);
  const undone = store.undoRescore("deco", "deco-1", { at: T0 + 5 });
  assert.equal(undone.restored, 24);
  assert.equal(store.scanPoints("deco-1").points.find((p) => p.row === 0 && p.col === 0).rank, null, "undo puts the old ranks back");
  assert.equal(store.undoRescore("deco", "deco-1").error, "nothing-to-undo");
  ok("rescoreScans: dry run lists before/after and writes nothing; apply rewrites the named scan; undo puts the ranks back; no id means no guess");

  // An imported scan has no businesses per point: left alone.
  store.createScan({ id: "bl-1", client: "deco", keyword: "x", center: HOME, size: 5, spacing: 1, zoom: 12, device: "desktop", startedAt: T0, cost: 0, source: "brightlocal" });
  store.finishScan("bl-1", { status: "done", finishedAt: T0 });
  assert.ok(!rescoreScans(store, { client: "deco", who: { cid: "777" }, dryRun: true }).scans.some((s) => s.scanId === "bl-1"));
  ok("imported scans are not listed");
}

// --- 5. the AI rounds -----------------------------------------------------------------------------------------------------------------------------------------------
{
  const run = (platform, cycleAt, promptId, status = "done", extra = {}) => ({ platform, cycleAt, kind: "cycle", promptId, promptKind: "commercial", status, createdAt: cycleAt + 1000, doneAt: status === "done" ? cycleAt + 60_000 : null, ...extra });
  const early = Date.parse("2026-10-02T06:00:00Z");
  const late = Date.parse("2026-10-30T06:00:00Z");
  const runs = [
    // ChatGPT: an early round that only asked 3 of 6 prompts, a full one at the end of the month.
    ...["p1", "p2", "p3"].map((p) => run("chatgpt", early, p)),
    ...["p1", "p2", "p3", "p4", "p5", "p6"].map((p) => run("chatgpt", late, p)),
    // Gemini: a round of 6 with one still waiting, and an older full one.
    ...["p1", "p2", "p3", "p4", "p5", "p6"].map((p, i) => run("gemini", late, p, i === 5 ? "posted" : "done")),
    ...["p1", "p2", "p3", "p4", "p5", "p6"].map((p) => run("gemini", early, p)),
    // A keyword round (apart from the prompts).
    run("chatgpt", late, "kw:ppf", "done", { promptKind: "keyword" }),
  ];
  const cycles = summarizeCycles(runs);
  const get = (platform, at, scope = "prompts") => cycles.find((c) => c.platform === platform && c.cycleAt === at && c.scope === scope);
  assert.equal(get("chatgpt", early).full, false);
  assert.match(get("chatgpt", early).notFullBecause, /asked 3 of the 6 prompts/);
  assert.equal(get("chatgpt", late).full, true);
  assert.equal(get("chatgpt", late).promptsAnswered, 6);
  assert.equal(get("chatgpt", late).answers, 6);
  assert.equal(get("chatgpt", late).cycleDay, "2026-10-30");
  assert.equal(get("gemini", late).full, false);
  assert.match(get("gemini", late).notFullBecause, /still waiting/);
  assert.equal(get("gemini", early).full, true);
  assert.equal(get("chatgpt", late, "keywords").promptsAsked, 1, "keyword runs are their own round");
  const newest = newestFullCycles(cycles);
  assert.deepEqual(newest.filter((c) => c.scope === "prompts").map((c) => [c.platform, c.cycleDay]), [["chatgpt", "2026-10-30"], ["gemini", "2026-10-02"]], "the report's round: the newest FULL one of each tool, not the newest");
  // A tool with no full round at all: newestFull has nothing for it; bestAvailable gives the round with the most answers.
  const noFull = summarizeCycles([run("perplexity", early, "p1"), run("perplexity", early, "p2"), run("perplexity", late, "p1", "error", { doneAt: null }), run("perplexity", late, "p2", "error"), run("perplexity", late, "p3", "error")]);
  assert.equal(newestFullCycles(noFull).length, 0);
  assert.deepEqual(bestAvailableCycles(noFull).map((c) => [c.platform, c.cycleAt, c.promptsAnswered]), [["perplexity", early, 2]]);
  ok("summarizeCycles: dates, prompts, answers, full vs not (partial, waiting); newestFullCycles picks the round a report should read; bestAvailableCycles is the fallback for a tool with none");
}

// --- 6. report_layout summary ---------------------------------------------------------------------------------------------------------------------------------------
{
  const layout = {
    month: "2026-10", status: "draft", locked: false,
    sections: [{ id: "rankings", heading: "Rankings", group: "part1", position: 2, shown: true }, { id: "ai", heading: "AI", group: "part1", position: null, shown: false, hiddenBy: "preferences" }],
    selections: [{ section: "rankings", supports: ["include", "limit"], clientDefault: { limit: 5 }, draft: null, effective: { limit: 5, include: ["a"] }, available: { keywords: Array.from({ length: 200 }, (_, i) => ({ keyword: `k${i}`, days: [1, 2, 3] })) } }],
    editable: Array.from({ length: 3000 }, (_, i) => ({ id: `e${i}`, text: "x".repeat(200) })),
    preferences: { order: [], hidden: [] }, draftEdits: { hide: [] }, warnings: [],
  };
  const s = layoutSummary(layout);
  assert.equal(s.month, "2026-10");
  assert.deepEqual(s.sections.map((x) => [x.id, x.shown]), [["rankings", true], ["ai", false]]);
  assert.deepEqual(s.selections[0].effectiveKeys, ["limit", "include"]);
  assert.equal(s.selections[0].availableLists.keywords, 200);
  assert.equal(s.editableItems, 3000);
  assert.equal(s.parts[0].key, "editable", "the biggest part is named first");
  assert.ok(JSON.stringify(s).length < 5000, "the summary is small");
  assert.ok(s.totalChars > 500_000);
  ok("layoutSummary: sections, selection keys and sizes, the biggest parts first, a few KB for an 800K layout");
}

// --- 7. recover_lost_checks says WHY a task is not found, and never posts -------------------------------------------------------------------------------------------
{
  const NOW = Date.parse("2026-11-03T12:00:00Z");
  for (const [id, task] of [["rl-1", "T-a"], ["rl-2", "T-b"], ["rl-3", "T-c"]]) store.addCheck({ id, projectId: "p9", keyword: `k ${id}`, locationName: NAPLES, device: "mobile", depth: 20, checkedAt: NOW - 3 * DAY, error: "Task Not Found. (persisted past the 120s grace window)", taskId: task }, "schedule");
  const status = { "T-a": [40401, "Task Not Found."], "T-b": [40602, "Task In Queue."], "T-c": [40401, "Task Not Found."] };
  let posted = 0;
  const probed = [];
  const fake = {
    available: () => true,
    async post() { posted++; },
    async getOnce(tasks, _o, onResult) { for (const t of tasks) { const [statusCode, statusMessage] = status[t.taskId]; await onResult({ id: t.id, taskId: t.taskId, error: `${statusMessage} (${statusCode})`, statusCode, statusMessage, pending: statusCode === 40602 }); } },
    async probe(id) { probed.push(id); return { taskId: id, places: [{ label: "organic regular", code: 40401 }] }; },
  };
  const r = await recoverLostChecks({ store, serp: fake, now: () => NOW, dryRun: false });
  assert.equal(r.recovered, 0);
  assert.equal(r.stillNotFound, 3);
  assert.equal(r.stillInQueue, 1);
  assert.equal(r.byStatus["40401 Task Not Found."].n, 2, "DataForSEO's own status is kept, not 'timed out'");
  assert.equal(r.byStatus["40602 Task In Queue."].n, 1);
  assert.ok(r.byStatus["40401 Task Not Found."].sampleTaskIds.length >= 1);
  assert.ok(r.probe.length >= 1 && probed.length === r.probe.length, "when nothing is recovered it probes a few tasks (read only)");
  assert.equal(posted, 0, "nothing is ever posted");
  ok("recover_lost_checks keeps DataForSEO's own status per task (not-found vs still in the queue), probes a sample when nothing comes back, posts nothing");
}

// --- 8. the REAL provider wiring behind /api/market/recover-checks (the fake above would not have caught a method on the wrong provider) -----------------------------------
{
  const { dataforseoSerp, dataforseoMaps } = await import("../server/rankScheduler.mjs");
  const real = dataforseoSerp({});
  assert.equal(typeof real.getOnce, "function", "dataforseoSerp() carries getOnce: recover_lost_checks reads each task once with DataForSEO's own status");
  assert.equal(typeof real.probe, "function", "dataforseoSerp() carries probe");
  assert.equal(typeof real.poll, "function");
  assert.equal(typeof dataforseoMaps({}).getOnce, "undefined", "the Maps provider does not");
  // Against a fake DataForSEO on this machine (the provider accepts only a local base URL): the real getOnce keeps the status code, the real probe asks every place, nothing is posted.
  const http = await import("node:http");
  const seen = [];
  const srv = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    const ok = (tasks) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status_code: 20000, tasks }));
    if (req.url.includes("/task_get/advanced/T-gone")) return ok([{ id: "T-gone", status_code: 40401, status_message: "Task Not Found." }]);
    if (req.url.includes("/task_get/advanced/T-queued")) return ok([{ id: "T-queued", status_code: 40602, status_message: "Task In Queue." }]);
    if (req.url.includes("/task_get/advanced/T-ready")) return ok([{ id: "T-ready", status_code: 20000, status_message: "Ok.", result: [{ items: [{ type: "organic", rank_group: 1, domain: "a.example", url: "https://a.example/" }] }] }]);
    if (req.url.includes("/tasks_ready")) return ok([{ result: [] }]);
    if (req.url.includes("/appendix/user_data")) return ok([{ result: [{ login: "owner@example.test", timezone: "America/Los_Angeles" }] }]);
    return ok([{ id: "x", status_code: 40401, status_message: "Task Not Found." }]);
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  process.env.DATAFORSEO_BASE_URL = `http://127.0.0.1:${srv.address().port}`;
  const got = [];
  const keyed = dataforseoSerp({ DATAFORSEO_LOGIN: "l", DATAFORSEO_PASSWORD: "p" });
  await keyed.getOnce([{ id: "1", taskId: "T-gone", item: { id: "1", keyword: "k" } }, { id: "2", taskId: "T-queued", item: { id: "2", keyword: "k" } }, { id: "3", taskId: "T-ready", item: { id: "3", keyword: "k" } }], {}, (r) => got.push(r));
  const by = Object.fromEntries(got.map((r) => [r.taskId, r]));
  assert.equal(by["T-gone"].statusCode, 40401, "the real status code comes through, not 'timed out'");
  assert.equal(by["T-queued"].pending, true);
  assert.ok(!by["T-ready"].error && by["T-ready"].items.length === 1);
  const probe = await keyed.probe("T-gone");
  assert.ok(probe.places.length >= 5 && probe.places.every((p) => p.code === 40401), "the probe asks every endpoint");
  assert.equal(probe.keyLogin, "owner@example.test");
  assert.equal(probe.inTasksReady, false);
  // End to end through recoverLostChecks with the REAL provider object: nothing recovered, so the statuses are listed and the probe runs.
  const NOW = Date.parse("2026-11-03T12:00:00Z");
  store.addCheck({ id: "rl-e2e", projectId: "p10", keyword: "k e2e", locationName: NAPLES, device: "mobile", depth: 20, checkedAt: NOW - 3 * DAY, error: "Task Not Found. (persisted past the 120s grace window)", taskId: "T-gone" }, "schedule");
  const r = await recoverLostChecks({ store, serp: keyed, now: () => NOW, dryRun: false });
  assert.equal(r.recovered, 0);
  assert.equal(r.byStatus["40401 Task Not Found."].n, 4, "(this one and the three left by the section above) live-shaped answer: DataForSEO's own status, not 'timed out'");
  assert.ok(r.probe.length >= 1 && r.probe.length <= 3, "the probe ran");
  assert.ok(!seen.some((l) => l.startsWith("POST")), "nothing was posted: every call was a GET");
  delete process.env.DATAFORSEO_BASE_URL;
  srv.close();
  ok("the real dataforseoSerp() provider: getOnce keeps the status code, probe asks every place, recoverLostChecks lists the statuses and probes, only GETs are made");
}

store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log("fix21_data_check: ok");
