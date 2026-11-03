// Bug hunt 2026-11-02, "tracking ready" read too kindly (src/lib/onboarding/readiness.ts, server/onboardingStatus.mjs). Throwaway data: fakes of the stores.
//   a. Map grid: done only when EVERY scheduled keyword has a scan
//   b. Business Profile: the client's OWN profile has to be read, not any profile
//   c. Google rankings: "checks on" is the scheduler's rule (the client's schedule on), not a keyword's own cadence alone
//   d. a keyword counts as checked only at its CURRENT place and on EVERY device it is scheduled on
//   e. Demand: "no data at Google" is a final answer; done when every keyword is ASKED, with the split in words
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_sched_readiness.mjs
import assert from "node:assert/strict";
import { createOnboardingStatus } from "../server/onboardingStatus.mjs";
import { computeReadiness } from "../src/lib/onboarding/readiness.ts";

const NOW = Date.parse("2026-11-02T12:00:00Z");
const clone = (x) => structuredClone(x);
const ok = (m) => console.log(`  ✓ ${m}`);
const PLACE = "naples,florida,united states";
const trk = (q, extra = {}) => ({ id: `p|${q}`, projectId: "p", query: q, status: "active", addedAt: 1, location: "Naples, FL", ...extra });

function world(over = {}) {
  return {
    project: { id: "p", name: "P Co", gscProperty: "sc-domain:p.invalid", startedOn: "2026-06-29", homePoint: { lat: 1, lng: 2, confirmedAt: 1 }, rankSchedule: { cadence: "weekly", depth: 20 }, mapsSchedule: { on: true }, mapGrid: { scheduled: [{ keyword: "ppf naples", cadence: "weekly" }, { keyword: "tint naples", cadence: "weekly" }] }, gbpTracking: { on: true }, keywordVolumes: { on: true }, ...(over.project ?? {}) },
    keywords: over.keywords ?? [trk("ppf naples"), trk("tint naples")],
    organic: over.organic ?? new Map([`ppf naples|${PLACE}|desktop`, `tint naples|${PLACE}|desktop`].map((k) => [k, { at: 1, depth: 20 }])),
    maps: over.maps ?? new Map([`ppf naples|${PLACE}|desktop`, `tint naples|${PLACE}|desktop`].map((k) => [k, { at: 1, depth: 100 }])),
    scans: over.scans ?? [{ keyword: "ppf naples", scans: 1, lastImportedAt: null }, { keyword: "tint naples", scans: 1, lastImportedAt: null }],
    volumes: over.volumes ?? [{ keyword: "ppf naples", volume: 90 }, { keyword: "tint naples", volume: 40 }],
    profiles: over.profiles ?? { all: 1, own: 1 },
  };
}
async function itemsOf(w) {
  const market = {
    lastChecked: (_p, kind) => (kind === "maps" ? w.maps : w.organic),
    volumesOf: () => w.volumes,
    scanKeywords: () => w.scans,
    // The two profile queries: every profile read, and the client's own.
    db: { prepare: (sql) => ({ get: () => ({ n: /AND cid = \?/.test(sql) ? w.profiles.own : w.profiles.all }) }) },
    latestProfiles: () => ({}),
  };
  const ob = createOnboardingStatus({
    vault: { read: async () => ({ tables: { project: [w.project], servicePage: [], trackedKeyword: w.keywords, sitePage: [] } }) },
    market: () => market,
    ai: () => ({ status: () => ({ counts: { done: 0 } }), keywordStatus: () => ({ counts: { done: 0 } }) }),
    gsc: () => ({ isTracked: () => true, coverage: () => ({ firstDay: "2026-01-01" }), info: () => ({}) }),
    reports: () => ({ baselineDates: () => ({ p: "2026-06-29" }) }),
    now: () => NOW,
  });
  const s = await ob.status("p", { fresh: true });
  return Object.fromEntries(s.items.map((i) => [i.key, i]));
}

// a. the grid
{
  const base = await itemsOf(world());
  assert.equal(base.grid.status, "done", "both scheduled keywords scanned: done");
  const it = await itemsOf(world({ scans: [{ keyword: "ppf naples", scans: 2, lastImportedAt: null }] }));
  assert.equal(it.grid.status, "waiting_first_data", "one scan anywhere used to read as done");
  assert.match(it.grid.detail, /1 of 2 scheduled keywords have a scan; tint naples still waiting/);
  // an imported scan (BrightLocal) counts as a scan of that keyword
  assert.equal((await itemsOf(world({ scans: [{ keyword: "ppf naples", scans: 0, lastImportedAt: 5 }, { keyword: "tint naples", scans: 1, lastImportedAt: null }] }))).grid.status, "done");
  // older facts without the list: as before
  const r = computeReadiness({ gsc: { property: true, tracked: true, firstDay: "x" }, start: { day: "d", baseline: true }, pin: { confirmed: true, suggested: true }, services: [], keywords: [], rank: { on: true }, maps: { on: true, results: 1 }, cities: { locationPages: 0, filed: 0, tracked: 0, trackedChecked: 0, qualified: 0 }, competitorDomains: 0, grid: { scheduled: 3, scans: 1 }, gbp: { on: true, reads: 1 }, ai: { prompts: 0, on: false, answers: 0 }, aiKeywords: { on: false, answers: 0 }, volumes: { on: false }, ga4: false });
  assert.equal(r.items.find((i) => i.key === "grid").status, "done", "facts made before this change behave as before");
  assert.equal(r.items.find((i) => i.key === "gbp").status, "done");
  ok("a: the map grid is done only when every scheduled keyword has a scan");
}

// b. the Business Profile
{
  const withCid = { homePoint: { lat: 1, lng: 2, confirmedAt: 1, cid: "123456789" } };
  assert.equal((await itemsOf(world({ project: withCid, profiles: { all: 3, own: 1 } }))).gbp.status, "done");
  const comp = await itemsOf(world({ project: withCid, profiles: { all: 3, own: 0 } }));
  assert.equal(comp.gbp.status, "waiting_first_data", "only competitors' profiles read: not the client's before");
  assert.match(comp.gbp.detail, /not the client's own yet/);
  assert.equal((await itemsOf(world({ profiles: { all: 3, own: 0 } }))).gbp.status, "done", "the client's listing id unknown: unknown, as before");
  ok("b: the client's own profile has to be read (when its listing id is known)");
}

// c. rankOn
{
  const w = world({ project: { rankSchedule: { cadence: "off" } }, keywords: [trk("ppf naples", { schedule: { cadence: "daily" } }), trk("tint naples")] });
  const it = await itemsOf(w);
  assert.equal(it.rankings.status, "missing", "the client's schedule is off: the scheduler checks nothing, whatever a keyword's own cadence says");
  assert.match(it.rankings.detail, /schedule is off/);
  assert.equal((await itemsOf(world())).rankings.status, "done");
  ok("c: 'checks on' is the scheduler's rule: the client's schedule on");
}

// d. location and device
{
  const both = await itemsOf(world({ keywords: [trk("ppf naples", { device: "both" }), trk("tint naples")] }));
  assert.equal(both.rankings.status, "waiting_first_data", "set to both devices with only the computer check stored");
  assert.match(both.rankings.detail, /ppf naples/);
  assert.equal(both.maps.status, "waiting_first_data", "and the same for the map pack");
  const full = world({ keywords: [trk("ppf naples", { device: "both" }), trk("tint naples")] });
  full.organic.set(`ppf naples|${PLACE}|mobile`, { at: 1, depth: 20 });
  full.maps.set(`ppf naples|${PLACE}|mobile`, { at: 1, depth: 100 });
  const done = await itemsOf(full);
  assert.equal(done.rankings.status, "done");
  assert.equal(done.maps.status, "done");
  const moved = await itemsOf(world({ keywords: [trk("ppf naples", { location: "Estero, FL" }), trk("tint naples")] }));
  assert.equal(moved.rankings.status, "waiting_first_data", "moved to another city: the check at the old place does not count");
  assert.equal(moved.maps.status, "waiting_first_data");
  const unreadable = await itemsOf(world({ keywords: [trk("ppf naples", { location: "somewhere odd 12" }), trk("tint naples")] }));
  assert.equal(unreadable.rankings.status, "done", "a place that cannot be read: by keyword alone, as before");
  ok("d: a keyword is checked only at its current place and on every device it is scheduled on");
}

// e. demand
{
  const noData = await itemsOf(world({ volumes: [{ keyword: "ppf naples", volume: 90 }, { keyword: "tint naples", volume: null }] }));
  assert.equal(noData.demand.status, "done", "'no data at Google' is a final answer: both are asked");
  assert.match(noData.demand.detail, /2 tracked keywords asked: 1 with a number, 1 no data at Google/);
  const partial = await itemsOf(world({ volumes: [{ keyword: "ppf naples", volume: null }] }));
  assert.equal(partial.demand.status, "waiting_first_data");
  assert.match(partial.demand.detail, /1 of 2 tracked keywords asked \(0 with a number, 1 no data at Google\); tint naples still to ask/);
  assert.equal((await itemsOf(world())).demand.detail, "Volumes stored for all 2 tracked keywords.");
  ok("e: Demand is done when every keyword is asked; the split into numbers and 'no data' is in words");
}

console.log("bughunt_sched_readiness checks passed");
