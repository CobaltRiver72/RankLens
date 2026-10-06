// A bad scheduled check never replaces a good one (handoff item A).
// Throwaway data only: a fake vault, a fake DataForSEO, a fake spend ceiling.
// Run: node test/serp_suspect_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assessRun, droppedOut, locationState, ownReason, statesNamed } from "../src/lib/serp/suspect.ts";
import { openMarketStore } from "../server/marketStore.mjs";
import { createRankScheduler, scheduledRowId, KNOWN_SUSPECT_RUNS } from "../server/rankScheduler.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NAPLES = "Naples,Florida,United States";

const org = (domains, titleOf = (d) => `${d} Naples, FL`) => domains.map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/`, title: titleOf(d) }));
const pad = (lead, n = 20) => [...lead, ...Array.from({ length: n - lead.length }, (_, i) => `filler${i}.example`)];
const GOOD = pad(["rival1.example", "client.example", "rival2.example", "rival3.example"]);

// --- the rules ----------------------------------------------------------------------------
{
  assert.equal(locationState(NAPLES), "Florida");
  assert.equal(locationState("Florida,United States"), "Florida");
  assert.equal(locationState("United States"), null);
  assert.deepEqual([...statesNamed({ title: "Boat Detailing Maine", url: "https://x.example/" })], ["Maine"]);
  assert.deepEqual([...statesNamed({ title: "Auto Spa, NY", url: "https://x.example/" })], ["New York"]);
  assert.deepEqual([...statesNamed({ title: "Detail", url: "https://x.example/new-hampshire/boats" })], ["New Hampshire"]);
  assert.equal(statesNamed({ title: "Mainesville Detailing", url: "https://x.example/" }).size, 0, "a state name inside a longer word is not the state");

  assert.equal(ownReason({ locationName: NAPLES, depth: 20, items: org(GOOD) }), null, "a normal check");
  assert.match(ownReason({ locationName: NAPLES, depth: 20, items: org(GOOD.slice(0, 8)) }), /only 8 organic results came back, 20 were asked for/);
  assert.equal(ownReason({ locationName: NAPLES, depth: 20, items: org(GOOD.slice(0, 8)), previous: org(GOOD.slice(0, 8)) }), null, "a keyword that is always short is not broken by being short again");
  const foreign = org(pad(["a.example", "b.example", "c.example", "d.example", "e.example"]), (d) => (["a.example", "b.example", "c.example"].includes(d) ? `Boat Detailing ${{ "a.example": "Maine", "b.example": "Kansas", "c.example": "Ohio" }[d]}` : `${d}`));
  assert.match(ownReason({ locationName: NAPLES, depth: 20, items: foreign }), /3 of the top 10 name another state \(Maine, Kansas, Ohio\), not Florida/);
  const mixed = org(pad(["a.example", "b.example", "c.example", "d.example"]), (d) => (d === "a.example" ? "Detailing Maine" : d === "b.example" ? "Detailing Ohio" : d === "c.example" ? "Detailing Kansas" : "Detailing Florida"));
  assert.equal(ownReason({ locationName: NAPLES, depth: 20, items: mixed.map((x, i) => ({ ...x, title: i < 3 ? x.title : `Detailing ${"Florida"}` })) }), null, "three foreign names are fine when Florida is named as often or more");

  const keep = [{ domain: "client.example" }];
  void keep;
  const gone = org(pad(["x1.example", "x2.example", "x3.example"]));
  assert.equal(droppedOut({ items: gone, clientDomain: "client.example", competitors: ["rival1.example", "rival2.example"], previous: org(GOOD) }), true);
  assert.equal(droppedOut({ items: org(GOOD), clientDomain: "client.example", competitors: ["rival1.example"], previous: org(GOOD) }), false);
  assert.equal(droppedOut({ items: gone, clientDomain: "client.example", competitors: [], previous: org(pad(["z.example"])) }), null, "the client wasn't there to drop out");
  // Four keywords, three dropped out at once → the three are suspect; one keyword alone dropping is just a move.
  const mk = (id, items) => ({ id, locationName: NAPLES, depth: 20, items, clientDomain: "client.example", competitors: ["rival1.example", "rival2.example"], previous: org(GOOD) });
  const run = assessRun([mk("k1", gone), mk("k2", gone), mk("k3", gone), mk("k4", org(GOOD))]);
  assert.deepEqual([...run.suspect.keys()].sort(), ["k1", "k2", "k3"]);
  assert.match(run.suspect.get("k1"), /dropped out of the organic results at once, on 3 of 4 keywords/);
  const lone = assessRun([mk("k1", gone), mk("k2", org(GOOD)), mk("k3", org(GOOD)), mk("k4", org(GOOD))]);
  assert.equal(lone.suspect.size, 0, "one keyword losing the site is a real move, not a bad run");
  const few = assessRun([mk("k1", gone), mk("k2", gone)]);
  assert.equal(few.suspect.size, 0, "two keywords are too few to call a run bad (this also lets a re-check of a couple stand)");
  assert.equal(assessRun([{ ...mk("n1", gone), previous: null }, { ...mk("n2", gone), previous: null }, { ...mk("n3", gone), previous: null }]).suspect.size, 0, "no good check before it: nothing to keep, never suspect");
  const third = assessRun([{ ...mk("t1", org(GOOD.slice(0, 5))), earlierSuspects: 2 }]);
  assert.equal(third.suspect.size, 0);
  assert.match(third.accepted.get("t1"), /held after 2 checks/);
  ok("the rules: short results, other states, the site and its competitors dropping out together; never without a good check before; a lasting change is accepted");
}

// --- the store and the scheduler -------------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-suspect-"));
const opened = await openMarketStore(path.join(dir, "market.sqlite"));
assert.ok(opened.ok, opened.reason);
const store = opened.store;

function fakeVault(tables) {
  let mtimeMs = 1;
  return {
    tables,
    async read(names) {
      return { mtimeMs, tables: Object.fromEntries(names.map((n) => [n, JSON.parse(JSON.stringify(tables[n] || []))])) };
    },
    async patch(ops, base) {
      if (base !== mtimeMs) return { ok: false, status: 412, body: {} };
      for (const o of ops) {
        const rows = (tables[o.table] ||= []);
        const at = rows.findIndex((r) => r.id === o.row.id);
        if (at >= 0) rows[at] = o.row;
        else rows.push(o.row);
      }
      mtimeMs++;
      return { ok: true, status: 200, body: { ok: true, mtimeMs } };
    },
  };
}

{
  let clock = Date.parse("2026-10-04T06:00:00Z");
  const comp = (d) => ({ domain: d, chosenBy: "user", since: 1 });
  const KEYWORDS = ["k one", "k two", "k three", "k four"];
  const vault = fakeVault({
    project: [{ id: "p", name: "P Co", client: "https://client.example/", rankSchedule: { cadence: "daily", depth: 20 } }],
    trackedKeyword: KEYWORDS.map((q) => ({ id: `p|${q}`, projectId: "p", query: q, status: "active", location: "Naples, FL", competitors: [comp("rival1.example"), comp("rival2.example")] })),
    serpCheck: [],
  });
  let mode = "good";
  const asked = [];
  const serp = async (items) => {
    asked.push(...items.map((i) => i.keyword));
    return items.map((it) => ({
      id: it.id,
      keyword: it.keyword,
      checkedAt: clock,
      items: mode === "good" ? org(GOOD) : org(pad(["forum1.example", "yelp.example", "x.example"]), (d) => `Boat Detailing Maine ${d}`),
      itemTypes: ["organic"],
    }));
  };
  let spent = 0;
  const spend = { async reserve({ dataforseoUsd }) { spent += dataforseoUsd; return { ok: true }; } };
  const sched = createRankScheduler({ vault, store, spend, serp, stateFile: path.join(dir, "schedule.json"), now: () => clock });
  const rowId = (k) => scheduledRowId("p", k, NAPLES, "desktop");
  const vaultRow = (k) => vault.tables.serpCheck.find((r) => r.id === rowId(k));

  // Day 1 and day 2: normal.
  const r1 = await sched.run();
  assert.equal(r1.checked, 4);
  assert.equal(r1.suspect, 0);
  clock += DAY;
  await sched.run();
  const goodAt = clock;
  assert.equal(vaultRow("k one").checkedAt, goodAt);

  // Day 3: a broken run. Every keyword is kept, flagged, and the latest stays the day-2 check.
  clock += DAY;
  mode = "bad";
  asked.length = 0;
  const r3 = await sched.run();
  assert.equal(r3.checked, 4);
  assert.equal(r3.suspect, 4, "all four broken");
  assert.ok(r3.suspectWhy.length > 0);
  assert.equal(vaultRow("k one").checkedAt, goodAt, "the vault row stays on the last good check");
  const latest = store.latest("p");
  assert.equal(latest.length, 4);
  assert.ok(latest.every((c) => c.checkedAt === goodAt), "Rank Tracker and What it takes read the good check");
  assert.ok(latest.every((c) => c.setAside && c.setAside.checkedAt === clock && c.setAside.suspect), "and are told a newer one was set aside");
  const hist = store.history("p", "k one", { from: 0, to: clock + 1 });
  assert.equal(hist.length, 3, "the suspect check is kept, never deleted");
  assert.equal(hist[2].suspect.length > 0, true);
  assert.equal(hist[2].rechecked, false);
  assert.deepEqual(store.positions("p", "k one", ["client.example"], { from: 0, to: clock + 1 }).length, 2, "its positions are not used");
  // Not due again for an hour.
  clock += 30 * 60_000;
  asked.length = 0;
  const wait = await sched.run();
  assert.equal(wait.due, 0, "waits an hour before a re-try");

  // An hour later: re-tried once (through the spend ceiling); this time it is normal.
  clock += 31 * 60_000;
  mode = "good";
  const before = spent;
  const retry = await sched.run();
  assert.equal(retry.due, 4, "the four are re-tried");
  assert.equal(retry.checked, 4);
  assert.equal(retry.suspect, 0);
  assert.ok(spent > before, "the re-try goes through the spend guard");
  assert.equal(vaultRow("k one").checkedAt, clock, "the re-check becomes the latest");
  assert.equal(store.history("p", "k one", { from: 0, to: clock + 1 })[2].rechecked, true, '"suspect check (re-checked)"');
  assert.equal(store.latest("p")[0].setAside, undefined);

  // Still bad on the re-try: set aside again, no third try that day, and the next normal slot is accepted.
  clock += DAY;
  mode = "bad";
  const a1 = await sched.run();
  assert.equal(a1.suspect, 4);
  clock += 61 * 60_000;
  const a2 = await sched.run();
  assert.equal(a2.suspect, 4, "the re-try is set aside too");
  clock += 2 * HOUR;
  assert.equal((await sched.run()).due, 0, "no more tries the same day");
  clock += DAY;
  const a3 = await sched.run();
  assert.equal(a3.suspect, 0, "after two in a row, a lasting change is taken as real");
  assert.equal(vaultRow("k one").checkedAt, clock);
  assert.match(store.history("p", "k one", { from: clock - 1, to: clock + 1 })[0].note, /taken as real/);
  ok("a bad run is kept and flagged, the latest stays the last good check (store and vault), re-tried once an hour later through the spend guard, accepted when it lasts");
}

// --- the one-time re-read of history, and the run the user named ------------------------------
{
  const PID = KNOWN_SUSPECT_RUNS[0].project;
  const day = (d, hh, mm = 2) => Date.parse(`2026-10-0${d}T0${hh}:0${mm}:00Z`.replace(/0(\d\d):/, "$1:"));
  const store2 = (await openMarketStore(path.join(dir, "market2.sqlite"))).store;
  const K = ["boat detailing near me", "ceramic coating naples fl"];
  const vault = fakeVault({
    project: [{ id: PID, name: "SFSC", client: "https://sofreshsocleandetailers.com/", rankSchedule: { cadence: "daily", depth: 20 } }],
    trackedKeyword: K.map((q) => ({ id: `${PID}|${q}`, projectId: PID, query: q, status: "active", location: "Naples, FL", competitors: [] })),
    serpCheck: [],
  });
  const t05 = Date.parse("2026-10-05T06:02:00Z");
  const t06 = Date.parse("2026-10-06T06:02:00Z");
  const t06re = Date.parse("2026-10-06T06:20:00Z");
  const sfscGood = pad(["sofreshsocleandetailers.com", "rival1.example", "rival2.example"]);
  for (const q of K) {
    store2.addCheck({ id: `${PID}|${q}|5`, projectId: PID, keyword: q, locationName: NAPLES, device: "desktop", depth: 20, checkedAt: t05, items: org(sfscGood) }, "schedule");
    // The 06:02 run: bad, but it looks plausible to the rules alone (long enough, no state names) — the user named it.
    store2.addCheck({ id: `${PID}|${q}|6`, projectId: PID, keyword: q, locationName: NAPLES, device: "desktop", depth: 20, checkedAt: t06, items: org(pad(["forum.example", "other.example"])) }, "schedule");
    store2.addCheck({ id: `${PID}|${q}|6re`, projectId: PID, keyword: q, locationName: NAPLES, device: "desktop", depth: 20, checkedAt: t06re, items: org(sfscGood) }, "manual");
    // The vault holds the 06:02 run as the latest, as it did live.
    vault.tables.serpCheck.push({ id: scheduledRowId(PID, q, NAPLES, "desktop"), projectId: PID, keyword: q, locationName: NAPLES, device: "desktop", depth: 20, checkedAt: t06, items: org(pad(["forum.example"])), itemTypes: ["organic"], createdBy: "rank-schedule" });
  }
  void day;
  const sched = createRankScheduler({ vault, store: store2, spend: { reserve: async () => ({ ok: true }) }, serp: null, stateFile: path.join(dir, "schedule2.json"), now: () => t06re + 5 * 60_000 });
  await sched.run();
  const st = (await sched.status()).suspectBackfill;
  assert.equal(st.known, 2, "the named run: both keywords");
  const h = store2.history(PID, K[0], { from: 0, to: t06re + DAY });
  assert.equal(h.find((c) => c.id.endsWith("|6")).suspect.startsWith("marked by hand"), true);
  assert.equal(h.find((c) => c.id.endsWith("|5")).suspect, undefined);
  assert.equal(h.find((c) => c.id.endsWith("|6re")).suspect, undefined, "the manual re-check is untouched");
  assert.equal(store2.latest(PID)[0].checkedAt, t06re);
  const row = vault.tables.serpCheck.find((r) => r.id === scheduledRowId(PID, K[0], NAPLES, "desktop"));
  assert.equal(row.checkedAt, t06re, "the vault row is back on the last good check: the manual re-check made minutes later");
  assert.ok(row.items.some((i) => i.domain === "sofreshsocleandetailers.com"));
  // Once: a second run does not read history again.
  const stAt = st.at;
  await sched.run();
  assert.equal((await sched.status()).suspectBackfill.at, stAt);
  ok("history is re-read once: the 06:02 run is flagged (kept), the manual re-check stays, the vault row goes back to the last good check");
}

fs.rmSync(dir, { recursive: true, force: true });
console.log("serp_suspect_check: all passed");
