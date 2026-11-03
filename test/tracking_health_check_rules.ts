// Tracking health: the pure rules (src/lib/health/trackingHealth.ts). What quietly stopped measuring, from plain facts.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/tracking_health_check_rules.ts
import assert from "node:assert/strict";
import { healthKey, healthHeadline, levelOf, staleAfterMs, trackingHealth, type ClientFacts, type HealthKeyword } from "../src/lib/health/trackingHealth.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const HOUR = 3_600_000;
const NOW = Date.parse("2026-11-03T12:00:00Z");
const PLACE = "Naples,Florida,United States";

const kw = (query: string, extra: Partial<HealthKeyword> = {}): HealthKeyword => ({ query, location: "Naples, FL", status: "active", addedAt: NOW - 60 * DAY, updatedAt: NOW - 60 * DAY, ...extra });
const key = (q: string, device = "desktop") => healthKey(q, PLACE, device);
const good = (...rows: [string, number][]) => new Map(rows.map(([q, ago]) => [key(q), { at: NOW - ago }]));

/** A healthy client's facts: Google daily, nothing else on, both schedulers finished a run a few minutes ago. */
function facts(over: Partial<ClientFacts> = {}): ClientFacts {
  return {
    client: "c1",
    name: "Client One",
    now: NOW,
    project: { rankSchedule: { cadence: "daily", depth: 20 } },
    keywords: [kw("ppf naples")],
    lastChecked: { organic: good(["ppf naples", 3 * HOUR]) },
    failed: {},
    gridGaveUp: [],
    gbpRuns: [],
    volumes: { failStreak: 0 },
    aiFailing: [],
    fleet: { rank: { on: true, lastAt: NOW - 10 * 60_000, startedAt: NOW - 30 * DAY }, ai: { on: true, lastAt: NOW - 2 * 60_000, startedAt: NOW - 30 * DAY } },
    ...over,
  };
}
const rules = (h: ReturnType<typeof trackingHealth>) => h.items.map((i) => `${i.rule}:${i.kind ?? ""}`);

// --- an ok client -----------------------------------------------------------------------------
{
  const h = trackingHealth(facts());
  assert.equal(h.ok, true);
  assert.equal(h.level, "ok");
  assert.deepEqual(h.items, [], "nothing to say");
  assert.equal(h.client, "c1");
  assert.equal(h.name, "Client One");
  assert.equal(h.checkedAt, NOW);
  assert.match(healthHeadline(h), /^No problems/);
  assert.equal(levelOf([]), "ok");
  ok("an ok client has level ok and no items");
}

// --- stale: cadence plus slack ----------------------------------------------------------------
{
  // daily: a day of slack, so 2 days. Not before, flagged after.
  assert.equal(staleAfterMs(1), 2 * DAY);
  assert.equal(staleAfterMs(7), 21 * DAY, "weekly: twice the cadence as slack");
  assert.equal(staleAfterMs(30), 90 * DAY);
  assert.equal(staleAfterMs(3), 4 * DAY, "under a week: a day of slack");
  const at = (ago: number) => facts({ lastChecked: { organic: good(["ppf naples", ago]) } });
  assert.equal(trackingHealth(at(2 * DAY - HOUR)).ok, true, "47 hours: still inside cadence plus slack");
  const late = trackingHealth(at(2 * DAY + HOUR));
  assert.equal(late.ok, false);
  assert.deepEqual(rules(late), ["stale:organic"]);
  assert.equal(late.level, "warn", "one keyword is amber, not red");
  assert.deepEqual(late.items[0].keywords, ["ppf naples"]);
  assert.match(late.items[0].summary, /^1 keyword has no Google result in 2 days: ppf naples\.$/);
  assert.equal(late.items[0].since, NOW - (2 * DAY + HOUR));
  // weekly keyword on a daily client: 21 days
  const weekly = (ago: number) => facts({ keywords: [kw("ppf naples", { schedule: { cadence: "weekly" } })], lastChecked: { organic: good(["ppf naples", ago]) } });
  assert.equal(trackingHealth(weekly(20 * DAY)).ok, true);
  assert.equal(trackingHealth(weekly(22 * DAY)).ok, false);
  ok("a keyword is stale after its cadence plus slack, and not before");
}

// --- many stale keywords: the sentence and the level --------------------------------------------
{
  const names = Array.from({ length: 9 }, (_, i) => `ppf spot ${i + 1}`);
  const h = trackingHealth(
    facts({
      project: { rankSchedule: { cadence: "daily", depth: 20 }, mapsSchedule: { on: true, depth: 20 } },
      keywords: names.map((n) => kw(n)),
      lastChecked: { organic: new Map(names.map((n) => [key(n), { at: NOW - 3 * HOUR }])), maps: new Map(names.map((n) => [key(n), { at: NOW - 3 * DAY - HOUR }])) },
    }),
  );
  assert.deepEqual(rules(h), ["stale:maps"]);
  assert.equal(h.level, "bad", "nine of nine is red");
  assert.match(h.items[0].summary, /^9 keywords have no Google Maps result in 3 days: ppf spot 1, ppf spot 2, ppf spot 3, ppf spot 4, ppf spot 5 and 4 more\.$/);
  assert.equal(h.items[0].keywords?.length, 9);
  assert.match(healthHeadline(h), /^1 problem: 9 keywords/);
  ok("nine keywords with no Maps result in 3 days read in plain words and are red");
}

// --- new keyword is not stale -----------------------------------------------------------------
{
  const f = (ago: number) => facts({ keywords: [kw("brand new", { addedAt: NOW - ago, updatedAt: NOW - ago })], lastChecked: {} });
  assert.equal(trackingHealth(f(3 * HOUR)).ok, true, "tracked 3 hours, no check yet: new");
  assert.equal(trackingHealth(f(23 * HOUR)).ok, true);
  const old = trackingHealth(f(26 * HOUR));
  assert.deepEqual(rules(old), ["stale:organic"], "a day with no first check is a problem");
  assert.match(old.items[0].detail ?? "", /never had a result/);
  // filed long ago, switched on today: the switch (updatedAt) is when tracking began
  const switched = facts({ keywords: [kw("filed then tracked", { addedAt: NOW - 40 * DAY, updatedAt: NOW - HOUR })], lastChecked: {} });
  assert.equal(trackingHealth(switched).ok, true);
  ok("a keyword never checked and tracked less than a day is new, not stale");
}

// --- the switches -----------------------------------------------------------------------------
{
  const base = { keywords: [kw("ppf naples")], lastChecked: { organic: good(["ppf naples", HOUR]), maps: new Map(), finder: new Map() } };
  // Maps never checked, but the client's maps switch is off: not measured on purpose.
  assert.equal(trackingHealth(facts(base)).ok, true, "maps off: no maps flag");
  const mapsOn = trackingHealth(facts({ ...base, project: { rankSchedule: { cadence: "daily" }, mapsSchedule: { on: true, depth: 20 } } }));
  assert.deepEqual(rules(mapsOn), ["stale:maps"], "maps switched on and never checked");
  const finderOn = trackingHealth(facts({ ...base, project: { rankSchedule: { cadence: "daily" }, finderSchedule: { on: true, depth: 20 } } }));
  assert.deepEqual(rules(finderOn), ["stale:finder"]);
  assert.match(finderOn.items[0].summary, /Local Finder result/);
  // Google off for the client: nothing flagged for Google even with no checks.
  const off = trackingHealth(facts({ project: { rankSchedule: { cadence: "off" } }, lastChecked: {} }));
  assert.equal(off.ok, true, "Google off");
  // A keyword's own schedule 'off'.
  const kwOff = trackingHealth(facts({ keywords: [kw("ppf naples", { schedule: { cadence: "off" } })], lastChecked: {} }));
  assert.equal(kwOff.ok, true, "a keyword paused on its own");
  // A client with no schedule at all.
  assert.equal(trackingHealth(facts({ project: {}, lastChecked: {} })).ok, true);
  ok("maps and Local Finder are flagged only when their switch is on; Google off and keyword off are left alone");
}

// --- retired and filed keywords are ignored ----------------------------------------------------
{
  const h = trackingHealth(
    facts({
      keywords: [kw("retired one", { status: "retired", stoppedAt: NOW - 20 * DAY }), kw("filed one", { status: "retired" })],
      lastChecked: {},
      failed: { organic: new Map([[key("retired one"), { at: NOW - HOUR, n: 5, keyword: "retired one", error: "x" }]]) },
    }),
  );
  assert.equal(h.ok, true);
  ok("retired and filed keywords are ignored, stale or failing");
}

// --- no readable location -----------------------------------------------------------------------
{
  const h = trackingHealth(facts({ keywords: [kw("no place", { location: undefined }), kw("odd place", { location: "the moon" })], lastChecked: {} }));
  assert.deepEqual(rules(h), ["stale:location"]);
  assert.match(h.items[0].summary, /^2 keywords have no readable location, so nothing can check them: no place, odd place\.$/);
  ok("keywords without a readable location are reported as such");
}

// --- failing, with stoppedAt ---------------------------------------------------------------------
{
  const fail = (q: string, at: number, n = 1, error = "task timed out") => [key(q), { at, n, keyword: q, location: PLACE.toLowerCase(), device: "desktop", error }] as const;
  const h = trackingHealth(
    facts({
      project: { rankSchedule: { cadence: "daily" }, mapsSchedule: { on: true, depth: 20 } },
      keywords: [kw("ppf naples"), kw("tint naples"), kw("stopped then started", { stoppedAt: NOW - 2 * DAY }), kw("stopped long ago", { stoppedAt: NOW - 2 * DAY })],
      lastChecked: { organic: good(["ppf naples", HOUR], ["tint naples", HOUR], ["stopped then started", HOUR], ["stopped long ago", HOUR]), maps: good(["ppf naples", HOUR], ["tint naples", HOUR], ["stopped then started", HOUR], ["stopped long ago", HOUR]) },
      failed: {
        maps: new Map([fail("ppf naples", NOW - 5 * HOUR), fail("tint naples", NOW - HOUR, 3, "no results"), fail("stopped then started", NOW - 3 * DAY), fail("stopped long ago", NOW - 6 * HOUR)]),
        organic: new Map([fail("ghost keyword", NOW - HOUR)]),
      },
    }),
  );
  const failing = h.items.filter((i) => i.rule === "failing");
  assert.equal(failing.length, 1, "only the maps list; the ghost (not tracked now) is not listed");
  assert.equal(failing[0].kind, "maps");
  // The failure before the keyword's stoppedAt does not count; the one after it does.
  assert.deepEqual([...(failing[0].keywords ?? [])].sort(), ["ppf naples", "stopped long ago", "tint naples"]);
  assert.equal(failing[0].severity, "bad", "one of them failed 3 times in a row: held a week");
  assert.match(failing[0].summary, /^3 keywords keep failing their Google Maps check: /);
  assert.match(failing[0].detail ?? "", /Last error \(2026-11-03\): no results/);
  assert.equal(failing[0].since, NOW - 6 * HOUR);
  ok("failing lists active keywords only and ignores failures at or before the keyword's stoppedAt");

  // A failing check is said once, under failing, not again as stale.
  const both = trackingHealth(
    facts({
      project: { rankSchedule: { cadence: "daily" }, mapsSchedule: { on: true, depth: 20 } },
      lastChecked: { organic: good(["ppf naples", HOUR]), maps: good(["ppf naples", 4 * DAY]) },
      failed: { maps: new Map([fail("ppf naples", NOW - 2 * HOUR)]) },
    }),
  );
  assert.deepEqual(rules(both), ["failing:maps"], "failing explains it; stale would only repeat it");
  // A failure on a check that is switched off is not a quiet failure.
  const off = trackingHealth(facts({ failed: { maps: new Map([fail("ppf naples", NOW - HOUR)]) } }));
  assert.equal(off.ok, true);
  ok("a failing check is not repeated as stale; a failure on a switched-off check is ignored");
}

// --- the schedulers ------------------------------------------------------------------------------
{
  const rank = (lastAt: number | null, extra: object = {}) => facts({ fleet: { rank: { on: true, lastAt, startedAt: NOW - 30 * DAY, ...extra }, ai: { on: true, lastAt: NOW - 60_000, startedAt: NOW - 30 * DAY } } });
  assert.equal(trackingHealth(rank(NOW - 59 * 60_000)).ok, true, "59 minutes: fine");
  assert.equal(trackingHealth(rank(NOW - 60 * 60_000)).ok, true, "exactly an hour is not over an hour");
  const quiet = trackingHealth(rank(NOW - 61 * 60_000, { running: true }));
  assert.deepEqual(rules(quiet), ["scheduler:rank"]);
  assert.equal(quiet.level, "bad");
  assert.equal(quiet.items[0].scope, "fleet", "every client shows it");
  assert.match(quiet.items[0].summary, /^The rank scheduler has not finished a run in 1 hour /);
  assert.match(quiet.items[0].detail ?? "", /A run is in progress now/);
  // The same facts for another client give the same fleet item.
  assert.deepEqual(rules(trackingHealth({ ...rank(NOW - 5 * HOUR), client: "c2", name: "Two" })), ["scheduler:rank"]);
  // A restart is not a silence: the clock starts at the server's start.
  assert.equal(trackingHealth(rank(NOW - 5 * HOUR, { startedAt: NOW - 10 * 60_000 })).ok, true);
  // The AI scheduler: ticks every 5 minutes.
  const ai = (lastAt: number | null) => facts({ fleet: { rank: { on: true, lastAt: NOW - 60_000, startedAt: NOW - 30 * DAY }, ai: { on: true, lastAt, startedAt: NOW - 30 * DAY } } });
  assert.equal(trackingHealth(ai(NOW - 59 * 60_000)).ok, true);
  assert.deepEqual(rules(trackingHealth(ai(NOW - 90 * 60_000))), ["scheduler:ai"]);
  // Stopped (on: false) is flagged; absent (null: switched off by the environment) is a choice.
  assert.deepEqual(rules(trackingHealth(facts({ fleet: { rank: { on: false, lastAt: null }, ai: null } }))), ["scheduler:rank"]);
  assert.equal(trackingHealth(facts({ fleet: { rank: null, ai: null } })).ok, true);
  ok("a scheduler silent over an hour is flagged (and not at 59 minutes); a restart or an absent scheduler is not a silence");
}

// --- grid keywords that gave up ------------------------------------------------------------------
{
  const h = trackingHealth(facts({ gridGaveUp: [{ keyword: "ppf near me", error: "no pin set", at: NOW - 2 * DAY }, { keyword: "tint near me", error: null, at: NOW - DAY }] }));
  assert.deepEqual(rules(h), ["grid-gave-up:grid"]);
  assert.match(h.items[0].summary, /^2 map grid keywords gave up after 2 failed scans in a row and are not scanned any more: ppf near me, tint near me\.$/);
  assert.match(h.items[0].detail ?? "", /Scan by hand/);
  assert.match(h.items[0].detail ?? "", /no pin set/);
  assert.equal(h.items[0].since, NOW - 2 * DAY);
  assert.equal(h.level, "warn");
  ok("grid keywords that gave up are flagged with the error and the way back");
}

// --- passes failing -------------------------------------------------------------------------------
{
  // Business Profile: a read that failed after its last good one, fresh enough to still count.
  const gbp = trackingHealth(
    facts({
      project: { rankSchedule: { cadence: "daily" }, gbpTracking: { on: true } },
      gbpRuns: [
        { cid: "111", kind: "reviews", okAt: NOW - 3 * DAY, failAt: NOW - HOUR, failReason: "429 too many requests" },
        { cid: "111", kind: "profile", okAt: NOW - HOUR, failAt: NOW - 2 * HOUR },
        { cid: "222", kind: "posts", failAt: NOW - 30 * DAY },
      ],
    }),
  );
  assert.deepEqual(rules(gbp), ["pass-failing:gbp"]);
  assert.match(gbp.items[0].summary, /^Business Profile reads are failing for 1 business \(1 read failed since the last good one\)\.$/);
  assert.match(gbp.items[0].detail ?? "", /429 too many requests/);
  // GBP switched off for the client: not a problem.
  assert.equal(trackingHealth(facts({ gbpRuns: [{ cid: "1", kind: "reviews", failAt: NOW - HOUR }] })).ok, true);
  // Volumes: gave up after two failed passes (and only where the switch is on).
  const vol = trackingHealth(facts({ project: { rankSchedule: { cadence: "daily" }, keywordVolumes: { on: true } }, volumes: { failStreak: 2, lastAt: NOW - DAY, error: "insufficient funds" } }));
  assert.deepEqual(rules(vol), ["pass-failing:volumes"]);
  assert.match(vol.items[0].detail ?? "", /insufficient funds/);
  assert.equal(trackingHealth(facts({ project: { rankSchedule: { cadence: "daily" }, keywordVolumes: { on: true } }, volumes: { failStreak: 1 } })).ok, true, "one failed pass is retried tomorrow");
  assert.equal(trackingHealth(facts({ volumes: { failStreak: 4 } })).ok, true, "switch off");
  // AI posting.
  const ai = trackingHealth(facts({ aiFailing: [{ label: "ChatGPT", runs: 12, error: "401", since: NOW - DAY }] }));
  assert.deepEqual(rules(ai), ["pass-failing:ai"]);
  assert.match(ai.items[0].summary, /^12 AI answers could not be posted to ChatGPT and are waiting to be tried again\.$/);
  // The last scheduler run's own pass errors, for the clients that have that pass on.
  const run = { googleError: "DataForSEO 500", mapsError: "maps went wrong", finderError: "finder went wrong", gbpError: "gbp went wrong", gridError: "grid went wrong" };
  const err = trackingHealth(facts({ project: { rankSchedule: { cadence: "daily" }, mapsSchedule: { on: true, depth: 20 } }, lastChecked: { organic: good(["ppf naples", HOUR]), maps: good(["ppf naples", HOUR]) }, fleet: { rank: { on: true, lastAt: NOW - 60_000, startedAt: NOW - 30 * DAY, lastRun: run }, ai: null } }));
  assert.deepEqual(rules(err).sort(), ["pass-failing:maps", "pass-failing:organic"], "google and maps are on; finder, gbp and grid are not");
  ok("Business Profile, volume, AI and scheduler-run failures are flagged only where the pass is on");
}

// --- ordering -------------------------------------------------------------------------------------
{
  const h = trackingHealth(facts({ gridGaveUp: [{ keyword: "k" }], aiFailing: [{ label: "Gemini", runs: 1 }], fleet: { rank: { on: true, lastAt: NOW - 3 * HOUR, startedAt: NOW - 30 * DAY }, ai: null } }));
  assert.deepEqual(rules(h), ["scheduler:rank", "grid-gave-up:grid", "pass-failing:ai"], "red first, then by kind of problem");
  ok("items are ordered: the worst first");
}
console.log("tracking health rules checks passed");
