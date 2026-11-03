// Bug hunt 2026-11-02, Market's "What is measured" (src/lib/market/coverage.ts, overview.ts, views/market/Coverage.tsx). Pure rules, throwaway inputs.
//   a. a keyword whose newest check is older than twice its cadence (and a day) is read but not current: the card says "partly measured"
//   c. Demand with the switch on: partial when some keywords were never asked; measured when the rest are only "no data at Google", said in the note
//   (b. the page's sentence "Every place is being read." no longer shows while a card is "Partly measured": read from the file below)
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/bughunt_sched_coverage.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import { coverageRows } from "../src/lib/market/coverage";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const NOW = Date.parse("2026-11-02T12:00:00Z");
const DAY = 86_400_000;
const KEYWORDS = ["ppf naples", "ceramic coating naples", "window tint naples", "tint estero"].map((query) => ({ query, tier: "money" as const, location: "Naples, Florida" }));
const PROJECT = { name: "P Co", rankSchedule: { cadence: "daily" as const, depth: 20 }, mapsSchedule: { on: true }, mapGrid: null, aiTracking: { on: false }, keywordVolumes: { on: true } };
const base = (over: Record<string, unknown> = {}) => ({
  project: PROJECT,
  keywords: KEYWORDS,
  aiPrompts: [],
  organic: { read: 4, lastAt: NOW },
  maps: { read: 4, lastAt: NOW },
  grid: { read: 0, lastAt: null },
  ai: { answers: 0, cycles: 0, lastAt: null, aoAnswers: 0, aoLastAt: null },
  volumes: { read: 4, lastAt: NOW },
  ...over,
});
const by = (rows: ReturnType<typeof coverageRows>) => Object.fromEntries(rows.map((r) => [r.place, r]));

// a. freshness
{
  const fresh = KEYWORDS.map((k) => ({ keyword: k.query, at: NOW - 3_600_000 }));
  const rows = by(coverageRows(base({ now: NOW, organic: { read: 4, lastAt: NOW - 3_600_000, checks: fresh }, maps: { read: 4, lastAt: NOW - 3_600_000, checks: fresh } }) as never));
  assert.equal(rows.organic.state, "measured");
  assert.equal(rows.organic.note, "4 of 4 keywords read, top 20", "all current: the wording is unchanged");
  // Two keywords stopped being read 9 days ago while the others still run: "last read" is today, but the client is not measured.
  const stale = [{ keyword: "ppf naples", at: NOW - 3_600_000 }, { keyword: "ceramic coating naples", at: NOW - 3_600_000 }, { keyword: "window tint naples", at: NOW - 9 * DAY }, { keyword: "tint estero", at: NOW - 6 * DAY }];
  const r2 = by(coverageRows(base({ now: NOW, organic: { read: 4, lastAt: NOW - 3_600_000, checks: stale }, maps: { read: 4, lastAt: NOW - 3_600_000, checks: stale } }) as never));
  assert.equal(r2.organic.state, "partial", "it used to read 'Measured, last read today'");
  assert.equal(r2.organic.note, "2 of 4 current, oldest read 9 days ago");
  assert.equal(r2.mapPack.state, "partial");
  // A weekly keyword read 10 days ago is current (within 2 x 7 + 1); read 16 days ago it is not.
  const weekly = coverageRows(base({ now: NOW, project: { ...PROJECT, rankSchedule: { cadence: "weekly", depth: 20 } }, organic: { read: 4, lastAt: NOW - 10 * DAY, checks: KEYWORDS.map((k) => ({ keyword: k.query, at: NOW - 10 * DAY })) } }) as never);
  assert.equal(by(weekly).organic.state, "measured");
  const weeklyOld = coverageRows(base({ now: NOW, project: { ...PROJECT, rankSchedule: { cadence: "weekly", depth: 20 } }, organic: { read: 4, lastAt: NOW - 16 * DAY, checks: KEYWORDS.map((k) => ({ keyword: k.query, at: NOW - 16 * DAY })) } }) as never);
  assert.equal(by(weeklyOld).organic.state, "partial");
  // A keyword's own cadence counts over the client's: a monthly keyword read 20 days ago is current on a daily client.
  const own = coverageRows(base({ now: NOW, keywords: KEYWORDS.map((k) => ({ ...k, schedule: { cadence: "monthly" as const } })), organic: { read: 4, lastAt: NOW - 20 * DAY, checks: KEYWORDS.map((k) => ({ keyword: k.query, at: NOW - 20 * DAY })) } }) as never);
  assert.equal(by(own).organic.state, "measured");
  // No `checks` given (an older caller): judged as before.
  assert.equal(by(coverageRows(base() as never)).organic.state, "measured");
  ok("a: a keyword not read for more than twice its cadence is not current; the card says how many and how long ago; same wording when all are current");
}

// c. demand
{
  const sw = (volumes: { read: number; lastAt: number; asked?: number }) => by(coverageRows(base({ volumes }) as never)).demand;
  const all = sw({ read: 4, asked: 4, lastAt: NOW });
  assert.equal(all.state, "measured");
  assert.equal(all.note, "4 of 4 keywords have a number");
  const some = sw({ read: 2, asked: 2, lastAt: NOW });
  assert.equal(some.state, "partial", "two keywords never asked: not 'Measured'");
  assert.match(some.note, /2 of 4 keywords have a number, 2 not asked yet/);
  const noData = sw({ read: 2, asked: 4, lastAt: NOW });
  assert.equal(noData.state, "measured", "all asked; the rest are 'no data' at Google, a final answer");
  assert.equal(noData.note, "2 of 4 keywords have a number, 2 have no number at Google");
  assert.equal(by(coverageRows(base({ volumes: { read: 0, asked: 4, lastAt: NOW } }) as never)).demand.note, "4 asked, none has a number at Google");
  assert.equal(sw({ read: 2, lastAt: NOW }).state, "measured", "asked not told (an older caller): judged as before");
  ok("c: demand is partial while some keywords were never asked; 'no data at Google' keeps it measured and is said in the note");
}

// b. the page sentence
{
  const src = fs.readFileSync(new URL("../src/views/market/Coverage.tsx", import.meta.url), "utf8");
  assert.match(src, /state === "partial"/, "the page counts the partly measured cards");
  assert.match(src, /only partly measured/, "and says so instead of 'Every place is being read.'");
  ok("b: 'Every place is being read.' is only shown when no card is partly measured");
}
// 14. SERP Explorer's month card says what it counts (the SERP checks KEPT in the view), not "this month" as if it were the whole spend
{
  const src = fs.readFileSync(new URL("../src/views/SerpTracker.tsx", import.meta.url), "utf8");
  assert.ok(!src.includes('label="SERP checks this month · this client"'), "the old label said the month's checks");
  assert.match(src, /kept here this month/);
  assert.match(src, /kept in this view/);
  ok("14: the SERP Explorer card is labelled as the checks kept in this view, not the month's whole spend");
}
console.log("bughunt_sched_coverage checks passed");
