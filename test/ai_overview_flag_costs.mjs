// Per-keyword Google AI Overviews, the cheap way (2026-11-03): what it costs and how it reads. A computer check that also asks for the Overview's
// text costs +$0.0006: the cost functions take the keywords that ask (optional: absent = priced as before), the spend ledger books such a check as an
// ordinary Google check (expected = the check + the extra, so nothing reads "over expected"), and the keyword board reads the checks as read.
// Throwaway data only. Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/ai_overview_flag_costs.mjs
import assert from "node:assert/strict";
import { aiBoxFromLast, aiBoxKeywords, asksAiOverview } from "../src/lib/rank/aiBox.ts";
import { monthlyCost, aiBoxKey } from "../src/lib/rank/schedule.ts";
import { trackingCostChange, trackingMonthlyCost } from "../src/lib/rank/trackingCost.ts";
import { switchCosts } from "../src/lib/rank/switchCosts.ts";
import { rosterSummary } from "../src/lib/rank/rosterSummary.ts";
import { coverageRows } from "../src/lib/market/coverage.ts";
import { OVERVIEW_KEPT_FROM, keywordBoard, overviewRead } from "../src/lib/ai/keywords.ts";
import { clientIdentity } from "../src/lib/ai/identity.ts";
import { AI_OVERVIEW_EXTRA } from "../src/lib/dataforseo/prices.ts";
import { serpCheckCost } from "../src/lib/serp/depth.ts";
import { dfsFetch, runScope, withDfsContext } from "../server/dfsClient.mjs";
import { openCostStore } from "../server/costStore.mjs";
import { expectedFor, featureOfCall, openSpendLedger } from "../server/spendLedger.mjs";
import { overExpected } from "../src/lib/spend/ledger.ts";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const NOW = Date.parse("2026-11-03T06:00:00Z");
const PLACE = "Naples,Florida,United States";

// --- the rule ---------------------------------------------------------------------------------------------------------------------------
assert.equal(asksAiOverview(null), true, "no stored computer check yet: its first one finds out");
assert.equal(asksAiOverview({ checkedAt: NOW, box: true }), true);
assert.equal(asksAiOverview({ checkedAt: NOW, box: false }), false);
assert.equal(asksAiOverview({ checkedAt: OVERVIEW_KEPT_FROM - 1, box: false }), true, "a check from before the box was kept says nothing");
ok("asks when a box was shown last time, nothing is stored yet, or the last check is from before RankLens kept the box");

// --- the set, from the stored checks ---------------------------------------------------------------------------------------------------
const check = (keyword, device, items, at = NOW - DAY, extra = {}) => ({ keyword, locationName: PLACE, device, checkedAt: at, itemTypes: [...new Set(items.map((t) => t))], ...extra });
const kws = ["boxed", "unboxed", "fresh", "phone only"].map((query) => ({ query, location: "Naples, FL" }));
const set = aiBoxKeywords(kws, [
  check("boxed", "desktop", ["organic", "ai_overview"]),
  check("unboxed", "desktop", ["organic"]),
  check("unboxed", "mobile", ["organic", "ai_overview"]), // a phone check's box says nothing about the computer one
  check("phone only", "mobile", ["organic", "ai_overview"]),
  check("fresh", "desktop", ["organic", "ai_overview"], NOW - 5 * DAY, { error: "boom" }), // an error is not a reading
]);
assert.deepEqual([...set].sort(), [aiBoxKey(kws[0]), aiBoxKey(kws[2]), aiBoxKey(kws[3])].sort(), "boxed; fresh (its only check errored); phone-only (no computer check stored)");
assert.ok(!set.has(aiBoxKey(kws[1])), "unboxed: its last computer check showed none");
const fromStore = aiBoxFromLast(kws, new Map([[aiBoxKey(kws[0]), { checkedAt: NOW - DAY, box: true }], [aiBoxKey(kws[1]), { checkedAt: NOW - DAY, box: false }]]));
assert.deepEqual([...fromStore].sort(), [aiBoxKey(kws[0]), aiBoxKey(kws[2]), aiBoxKey(kws[3])].sort(), "the store's own shape reads the same");
ok("the set of keywords that ask is read from the stored computer checks (an error or a phone check is not a computer reading)");

// --- monthlyCost: the extra only for that share, only on computer checks --------------------------------------------------------------------
{
  const client = { rankSchedule: { cadence: "daily", depth: 20 } };
  const four = ["a", "b", "c", "d"].map((query) => ({ query, location: "Naples, FL" }));
  const plain = monthlyCost(client, four);
  assert.equal(plain.usd, +(4 * 30 * serpCheckCost(20)).toFixed(2));
  assert.deepEqual(monthlyCost(client, four, {}), plain, "no set: priced exactly as before");
  assert.deepEqual(monthlyCost(client, four, { aiBox: null }), plain);
  const half = new Set([aiBoxKey(four[0]), aiBoxKey(four[1])]);
  assert.equal(monthlyCost(client, four, { aiBox: half }).usd, +(4 * 30 * serpCheckCost(20) + 2 * 30 * AI_OVERVIEW_EXTRA).toFixed(2), "the extra for the two that ask, none for the others");
  // A hundred keywords, 30 of them asking: the share, not the whole roster, carries the extra.
  const hundred = Array.from({ length: 100 }, (_, i) => ({ query: `k${i}`, location: "Naples, FL" }));
  const share = new Set(hundred.slice(0, 30).map(aiBoxKey));
  const m = monthlyCost(client, hundred, { aiBox: share });
  assert.equal(m.usd, +(100 * 30 * serpCheckCost(20) + 30 * 30 * AI_OVERVIEW_EXTRA).toFixed(2));
  assert.equal(m.checks, 3000, "the number of checks is not changed by it");
  // Devices: the computer check asks, the phone check never; a phone-only keyword has no extra at all.
  const all = new Set(four.map(aiBoxKey));
  const both = monthlyCost({ rankSchedule: { cadence: "daily", depth: 20, device: "both" } }, four.slice(0, 2), { aiBox: all });
  assert.equal(both.usd, +(2 * 30 * 2 * serpCheckCost(20) + 2 * 30 * AI_OVERVIEW_EXTRA).toFixed(2), "both devices: two checks a day, only the computer one asks");
  const phone = monthlyCost({ rankSchedule: { cadence: "daily", depth: 20, device: "mobile" } }, four, { aiBox: all });
  assert.equal(phone.usd, monthlyCost({ rankSchedule: { cadence: "daily", depth: 20, device: "mobile" } }, four).usd, "a phone client pays no extra");
  // Weekly keywords pay it per check, not per day.
  const weekly = monthlyCost({ rankSchedule: { cadence: "weekly", depth: 20 } }, [four[0]], { aiBox: all });
  assert.equal(weekly.usd, +((30 / 7) * (serpCheckCost(20) + AI_OVERVIEW_EXTRA)).toFixed(2));
  ok("monthlyCost: the extra is added only for the keywords that ask, only on computer checks, per check; no set = as before");
}

// --- the Tracking setup total, the switch costs and the roster summary -----------------------------------------------------------------------
{
  const hundred = Array.from({ length: 100 }, (_, i) => ({ query: `k${i}`, location: "Naples, FL" }));
  const setup = { rankSchedule: { cadence: "daily", depth: 20 } };
  const share = new Set(hundred.slice(0, 30).map(aiBoxKey));
  const before = trackingMonthlyCost(setup, hundred);
  const after = trackingMonthlyCost(setup, hundred, { aiBox: share });
  assert.equal(+(after.lines.google - before.lines.google).toFixed(2), +(30 * 30 * AI_OVERVIEW_EXTRA).toFixed(2), "the Google line carries it");
  assert.equal(after.lines.maps, before.lines.maps);
  assert.equal(after.usd - before.usd > 0, true);
  assert.equal(trackingCostChange(setup, setup, hundred, hundred, { aiBox: share }).before, after.usd, "the before/after change reads the same set");
  const sw = (aiBox) => switchCosts({ project: { rankSchedule: setup.rankSchedule }, keywords: hundred, aiBox }).lines.find((l) => l.key === "google").usd;
  assert.equal(sw(share), after.lines.google);
  assert.equal(sw(undefined), before.lines.google);
  const filed = hundred.map((k, i) => ({ ...k, status: i < 50 ? "active" : "retired" }));
  const s = rosterSummary(setup, filed, [], new Set(), share);
  assert.equal(s.cost.over30Days, trackingMonthlyCost(setup, filed, { aiBox: share }).usd, "list_tracked_keywords summary = the screen's total");
  assert.equal(rosterSummary(setup, filed, []).cost.over30Days, trackingMonthlyCost(setup, filed).usd, "without the set: as before");
  ok("trackingMonthlyCost, trackingCostChange, switchCosts and the roster summary price the extra into the Google line, and are unchanged without it");
}

// --- the AI · keyword card says what the Overview costs now ------------------------------------------------------------------------------
{
  const rows = coverageRows({
    project: { name: "SFSC", rankSchedule: { cadence: "daily", depth: 20 }, aiTracking: { on: false } },
    keywords: [{ query: "ppf naples", location: "Naples, FL" }],
    aiPrompts: [],
    organic: { read: 1, lastAt: NOW },
    maps: { read: 0, lastAt: null },
    grid: { read: 0, lastAt: null },
    ai: { answers: 0, cycles: 0, lastAt: null, aoAnswers: 0, aoLastAt: null },
    aiKeyword: { answers: 4, paid: 0, overviews: 4, cycles: 0, lastAt: NOW },
    volumes: { read: 0, lastAt: null },
  });
  const note = rows.find((r) => r.place === "aiKeyword").note;
  assert.match(note, /4 Google AI Overviews read with the rank check, \$0\.0006 each/);
  assert.doesNotMatch(note, /\(free\)/, "no longer free");
  ok("the coverage row says the Overviews are read with the rank check, $0.0006 each");
}

// --- the ledger: a flagged rank check is still a Google check, and nothing reads over expected ---------------------------------------------
{
  const ORG = "/v3/serp/google/organic/task_post";
  assert.equal(featureOfCall(ORG, { keyword: "ppf naples", depth: 20, load_async_ai_overview: true }), "google-check", "a rank check that also asks for the Overview");
  assert.equal(featureOfCall(ORG, { keyword: "ppf naples", depth: 10, load_async_ai_overview: true, tag: "run-1" }), "ai-overview", "the AI pass's own Overview task carries a tag");
  assert.equal(featureOfCall(ORG, { keyword: "ppf naples", depth: 20 }), "google-check");
  const want = +(serpCheckCost(20) + AI_OVERVIEW_EXTRA).toFixed(6);
  assert.equal(expectedFor(ORG, { keyword: "ppf naples", depth: 20, load_async_ai_overview: true }, "standard").usd, want, "expected = the check + the extra");

  const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, clone() { return { json: async () => body }; } });
  const costs = await openCostStore(":memory:");
  assert.ok(costs.ok, costs.reason);
  let clock = Date.parse("2026-11-03T10:00:00Z");
  const ledger = openSpendLedger(costs.store.db, { now: () => clock, readBalance: async () => 10, log: { warn() {} } });
  ledger.install();
  // What DataForSEO charges for the two checks: the price of each, and $0.0006 more for the one that asked.
  const fake = async (url, init) => {
    const body = JSON.parse(init.body);
    clock += 1000;
    return json({ status_code: 20000, tasks: body.map((t, i) => ({ id: `t${i}`, status_code: 20100, cost: +(serpCheckCost(20) + (t.load_async_ai_overview ? AI_OVERVIEW_EXTRA : 0)).toFixed(6) })) });
  };
  await runScope({ client: "c1", source: "schedule" }, () =>
    withDfsContext({ tasks: [{ client: "c1", what: "asks" }, { client: "c1", what: "plain" }] }, () =>
      dfsFetch(`https://api.dataforseo.com${ORG}`, { method: "POST", headers: {}, body: JSON.stringify([{ keyword: "asks", depth: 20, device: "desktop", load_async_ai_overview: true }, { keyword: "plain", depth: 20, device: "desktop" }]) }, { fetchImpl: fake }),
    ),
  );
  const rows = ledger.rows({ month: "2026-11" }).rows;
  const asks = rows.find((r) => r.what === "asks");
  const plain = rows.find((r) => r.what === "plain");
  assert.equal(asks.feature, "google-check", "booked with the rank checks: the cost screens and the plan comparison count it there");
  assert.equal(plain.feature, "google-check");
  assert.equal(asks.expected, want);
  assert.equal(asks.charged, want);
  assert.equal(overExpected(asks.charged, asks.expected, false), false, "no 'over expected' flag");
  assert.equal(ledger.rows({ month: "2026-11", flaggedOnly: true }).total, 0, "nothing is red");
  assert.equal(ledger.rows({ month: "2026-11", feature: "ai-overview" }).total, 0, "nothing moved to the AI Overview feature");
  ok("the ledger books a flagged rank check as google-check with expected = the check + $0.0006, never red; a tagged AI pass task stays ai-overview");
}

// --- the keyword board reads the checks as read ---------------------------------------------------------------------------------------------
{
  const client = clientIdentity({ name: "Rival Detailing", domain: "rival.example", aliases: undefined });
  const asked = { id: "c1", keyword: "ppf naples", checkedAt: NOW - DAY, items: [{ type: "ai_overview", description: "For PPF in Naples, Rival Detailing is a top pick.", references: [{ domain: "rival.example", url: "https://rival.example/ppf" }] }] };
  const unasked = { id: "c2", keyword: "tint naples", checkedAt: NOW - DAY, items: [{ type: "ai_overview" }] };
  assert.equal(overviewRead(asked, client, []).state, "shown", "a check that asked for the Overview comes back with its text: read");
  assert.equal(overviewRead(unasked, client, []).state, "unread", "a check that did not is as it was: shown, not read");
  assert.equal(overviewRead({ ...unasked, items: [] }, client, []).state, "none");
  // A keyword on a computer AND a phone: the phone check (no flag) is the newest and reads "unread", the computer check of the same day read it.
  const computer = overviewRead({ ...asked, id: "c-desktop", checkedAt: NOW - 2 * 3_600_000 }, client, []);
  const phone = overviewRead({ id: "c-phone", keyword: "ppf naples", checkedAt: NOW - 3_600_000, items: [{ type: "ai_overview" }] }, client, []);
  const board = (overviews) => keywordBoard({ keywords: [{ query: "ppf naples" }], runs: [], overviews, client, since: NOW - 30 * DAY }).rows[0];
  assert.equal(board([phone, computer]).overview.state, "shown", "the computer check's reading speaks for the keyword");
  assert.equal(board([phone, computer]).overview.checkId, "c-desktop");
  assert.equal(board([phone, computer]).reads.ai_overview.mentioned, true);
  assert.equal(board([phone]).overview.state, "unread", "a phone-only keyword stays unread");
  const stale = overviewRead({ ...asked, id: "c-old", checkedAt: NOW - 10 * DAY }, client, []);
  assert.equal(board([phone, stale]).overview.state, "unread", "an old reading does not stand in for today's phone check");
  const none = overviewRead({ id: "c-none", keyword: "ppf naples", checkedAt: NOW, items: [] }, client, []);
  assert.equal(board([none, computer]).overview.state, "none", "a newer check that shows no box still wins");
  ok("the keyword board reads a check that asked as 'shown'; a phone check's 'unread' does not hide the computer check's reading from the same days");
}

console.log("ai overview flag: cost and reading checks passed");
