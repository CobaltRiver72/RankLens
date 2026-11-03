// Bug hunt, search volume (2026-11-02): #8 a county / state fall-back that did not happen (the spend ceiling, a failed post, the switch turned off) must
// not store "no data" over last month's real number, and must not make a read-once keyword count as read for good. Fake DataForSEO provider and spend
// guard; nothing real is reached.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_vol_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { createVolumeTracker } from "../server/volumes.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const HOUR = 3_600_000;
const DAY = 86_400_000;
const LOC = [
  { location_code: 2840, location_name: "United States", location_code_parent: null, location_type: "Country" },
  { location_code: 21142, location_name: "Florida,United States", location_code_parent: 2840, location_type: "State" },
  { location_code: 1015104, location_name: "Lee County,Florida,United States", location_code_parent: 21142, location_type: "County" },
  { location_code: 1015103, location_name: "Estero,Florida,United States", location_code_parent: 1015104, location_type: "City" },
];
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-bhvol-"));
const kw = (query, location = "Estero, FL") => ({ id: `p|${query}`, projectId: "p", query, status: "active", location });

/** A tracker over a fresh store, with a fake provider whose answers and refusals the test controls. */
async function make(name, project) {
  const store = (await openMarketStore(path.join(dir, `${name}.sqlite`))).store;
  const st = { clock: Date.parse("2026-10-07T12:00:00Z"), ceiling: false, postFails: false, posts: [], answers: new Map(), reserved: [] };
  const spend = { reserve: async ({ dataforseoUsd }) => (st.ceiling ? { ok: false, reason: "daily DataForSEO ceiling reached" } : (st.reserved.push(dataforseoUsd), { ok: true })) };
  let n = 0;
  const provider = {
    available: () => true,
    locations: async () => LOC,
    post: async (o) => {
      if (st.postFails) throw new Error("503 Service Unavailable");
      const id = `T${++n}`;
      st.posts.push({ id, ...o });
      return id;
    },
    get: async (id) => st.answers.get(id) ?? { status: "pending" },
  };
  const tracker = createVolumeTracker({ store, spend, provider, now: () => st.clock });
  const tables = (p = project, tracked = [kw("tint estero")]) => ({ project: [p], trackedKeyword: tracked });
  return { store, st, tracker, tables };
}

// --- the store never forgets a number because a later read found none ---------------------------------------------------------------
{
  const x = await make("store", { id: "p", name: "SFSC", keywordVolumes: { on: true } });
  const at = x.st.clock;
  x.store.putVolumes("p", [{ keyword: "tint estero", volume: 500, cpc: 4 }], { locationName: "Estero,Florida,United States", level: "city", at, place: "Estero,Florida,United States" });
  x.store.putVolumes("p", [{ keyword: "tint estero", volume: null, cpc: null }], { locationName: "Estero,Florida,United States", level: "city", at: at + DAY, place: "Estero,Florida,United States" });
  const v = x.store.volumesOf("p").find((r) => r.keyword === "tint estero");
  assert.equal(v.volume, 500, "a 'no data' row does not replace a real number");
  assert.equal(v.fetchedAt, Math.floor(at));
  // a newer real number does replace it, and 'no data' still updates a 'no data' row (the level it was last asked)
  x.store.putVolumes("p", [{ keyword: "tint estero", volume: 520, cpc: 4 }], { locationName: "Florida,United States", level: "state", at: at + 2 * DAY, place: "Estero,Florida,United States" });
  assert.equal(x.store.volumesOf("p").find((r) => r.keyword === "tint estero").volume, 520);
  x.store.putVolumes("p", [{ keyword: "nothing here", volume: null }], { locationName: "Estero,Florida,United States", level: "city", at, place: "Estero,Florida,United States" });
  x.store.putVolumes("p", [{ keyword: "nothing here", volume: null }], { locationName: "Florida,United States", level: "state", at: at + DAY, place: "Estero,Florida,United States" });
  assert.equal(x.store.volumesOf("p").find((r) => r.keyword === "nothing here").level, "state", "no data at the state replaces no data at the city (the tooltip then says 'even for the state')");
  ok("#8: putVolumes never replaces a stored number with 'no data'; a real number still replaces, and no-data still refines no-data");
}

// --- last month's number survives a fall-back that did not happen -----------------------------------------------------------------------------
for (const [label, stop] of [
  ["the spend ceiling", (x) => (x.st.ceiling = true)],
  ["a post that fails", (x) => (x.st.postFails = true)],
]) {
  const x = await make(`keep-${label.replace(/\W/g, "")}`, { id: "p", name: "SFSC", keywordVolumes: { on: true } });
  const on = { id: "p", name: "SFSC", keywordVolumes: { on: true } };
  // last month's real number, stored by an earlier pull
  x.store.putVolumes("p", [{ keyword: "tint estero", volume: 500, cpc: 4 }], { locationName: "Estero,Florida,United States", level: "city", at: x.st.clock - 30 * DAY, place: "Estero, FL" });
  await x.tracker.run(x.tables(on), {}, {});
  assert.equal(x.st.posts.length, 1, "this month's city task was posted");
  x.st.clock += 2 * HOUR;
  x.st.answers.set("T1", { status: "ready", items: [{ keyword: "tint estero", volume: null, cpc: null }] });
  stop(x);
  const run = {};
  await x.tracker.run(x.tables(on), run, {});
  const rows = x.store.volumesOf("p").filter((r) => r.keyword === "tint estero");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].volume, 500, `${label}: last month's number is still there`);
  ok(`#8: when the county / state ask is stopped by ${label}, the stored number is kept (it used to be replaced by 'no data' at the city)`);
}

// --- a keyword whose wider ask did not happen is not 'no data', and a read-once keyword is asked again later ------------------------------
{
  const once = { id: "p", name: "SFSC", keywordVolumes: { on: true, once: true } };
  const x = await make("once-ceiling", once);
  await x.tracker.run(x.tables(once), {}, {});
  assert.equal(x.st.posts.length, 1);
  x.st.clock += 2 * HOUR;
  x.st.answers.set("T1", { status: "ready", items: [{ keyword: "tint estero", volume: null, cpc: null }] });
  x.st.ceiling = true;
  await x.tracker.run(x.tables(once), {}, {});
  assert.equal(x.store.volumesOf("p").length, 0, "nothing is stored for a keyword whose county ask never happened: it is not 'no data'");
  const plan = await x.tracker.plan(once, x.tables(once).trackedKeyword);
  assert.equal(plan.due, true, "a read-once client still has the keyword to read (it is not counted as read)");
  // the ceiling lifts: a later pass asks again
  x.st.ceiling = false;
  x.st.clock += 3 * HOUR;
  await x.tracker.run(x.tables(once), {}, {});
  assert.ok(x.st.posts.length >= 2, "a later pass asks again");
  ok("#8: a read-once keyword whose fall-back was stopped by the ceiling is left unasked (not stored as 'no data') and is asked again by a later pass");
}

// --- the switch turned off before the fall-back: nothing stored; at the state, 'no data' is still what Google said ----------------------------
{
  const on = { id: "p", name: "SFSC", keywordVolumes: { on: true } };
  const x = await make("switch-off", on);
  await x.tracker.run(x.tables(on), {}, {});
  x.st.clock += 2 * HOUR;
  x.st.answers.set("T1", { status: "ready", items: [{ keyword: "tint estero", volume: null }] });
  await x.tracker.run(x.tables({ ...on, keywordVolumes: { on: false } }), {}, {});
  assert.equal(x.store.volumesOf("p").length, 0, "the switch went off before the county ask: nothing is stored");
  // a keyword asked at the state with no number: that is real 'no data'
  const y = await make("state-nodata", on);
  await y.tracker.run(y.tables(on), {}, {});
  y.st.clock += 2 * HOUR;
  y.st.answers.set("T1", { status: "ready", items: [{ keyword: "tint estero", volume: null }] });
  await y.tracker.run(y.tables(on), {}, {}); // posts the county ask
  y.st.clock += 2 * HOUR;
  y.st.answers.set("T2", { status: "ready", items: [{ keyword: "tint estero", volume: null }] });
  await y.tracker.run(y.tables(on), {}, {}); // posts the state ask
  y.st.clock += 2 * HOUR;
  y.st.answers.set("T3", { status: "ready", items: [{ keyword: "tint estero", volume: null }] });
  await y.tracker.run(y.tables(on), {}, {});
  const v = y.store.volumesOf("p").find((r) => r.keyword === "tint estero");
  assert.deepEqual([v?.volume, v?.level], [null, "state"], "no number even for the state: stored as 'no data' at the state");
  ok("#8: switch off before the wider ask stores nothing; no number at the state is stored as 'no data' at the state");
}

console.log("bughunt_vol_check: all passed");
