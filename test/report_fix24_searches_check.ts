// FIX 24: report searches. RankLens tracks every keyword; a client's report SHOWS only a chosen list (10 to 50). With a list set, the rankings table, Your core services, Results by
// service and city, the wins and the Google pictures read ONLY those searches; the headline numbers keep reading all of them; without a list nothing changes.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/report_fix24_searches_check.ts
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { renderReportHtml, type ClientReport } from "../src/lib/report/monthly.ts";
import { consistencyFindings, printedLines } from "../src/lib/report/consistency.ts";
import { applySelection } from "../src/lib/report/selectionApply.ts";
import { buildRankings } from "../src/lib/report/rankings.ts";
import { displayedRankRows, winningNow } from "../src/lib/report/numericResults.ts";
import { coreRank, marketRank } from "../src/lib/report/serviceRanks.ts";
import { clampSize, listedOf, normaliseSearches, suggestReportSearches, tracksLine } from "../src/lib/report/reportSearches.ts";
import { normalisePrefs, applyPatch, editsOf, resolveCustom, prefsOf, DEFAULT_PREFS, EMPTY_EDITS } from "../src/lib/report/custom.ts";
import { plainReport, serviceReport, withList, SETUP } from "./lib/fix24Fixture.ts";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const sectionOf = (L: string[], label: RegExp) => { const i = L.findIndex((l) => /^\d+ · /.test(l) && label.test(l)); const j = L.findIndex((l, k) => k > i && /^(\d+ · |Part \d)/.test(l)); return i < 0 ? [] : L.slice(i, j < 0 ? L.length : j); };
const DEVICE_WORDS = /\b(phone|phones|mobile|computer|desktop)\b/i;
const LIST = ["ceramic coating naples", "ppf naples", "detailing search 3", "detailing search 1"];
const html = (r: ClientReport) => renderReportHtml(r);

// --- 8. no list: byte-for-byte what main printed (hashes taken from main, c636047, on these fixtures) ---
{
  const BASE = { plain: "06f369bbc2169609058e204235cef09c3ee1004a69abb5a03f52bb94295a680f", service: "d5706212cb4ea3e2bc400f5c3bfca2ec01d41efe5e3265b2df1806394dd2afd8" };
  assert.equal(sha(html(plainReport())), BASE.plain, "plain fixture: identical to main");
  assert.equal(sha(html(serviceReport())), BASE.service, "service fixture: identical to main");
  assert.equal(sha(html(withList(serviceReport(), []))), BASE.service, "an empty list is no list");
  assert.equal(listedOf(serviceReport()), null);
  ok("no list (or an empty one): the page is byte-identical to main's");
}

// --- 2-4. a list: each section reads only the listed searches; the headline keeps reading all ---
{
  const all = serviceReport(), listed = withList(serviceReport(), LIST);
  const L = printedLines(html(listed)), L0 = printedLines(html(all));
  // rankings table
  const rank = sectionOf(L, /Google results/);
  const rows = displayedRankRows(listed).map((k) => k.keyword);
  assert.deepEqual(rows, LIST, "exactly the listed rows, in the list's order");
  for (const k of LIST) assert.ok(rank.some((l) => l.startsWith(k)), `${k} is in the table`);
  assert.ok(!rank.some((l) => /^window tint naples/.test(l)) && !rank.some((l) => /^car detailing naples/.test(l)), "an unlisted search is not in the table");
  assert.ok(rank.includes("We track 20 searches for your shop. This table shows 4 of them."), "the intro states the totals: " + rank.slice(0, 5).join(" | "));
  assert.ok(!rank.some((l) => /This table lists/.test(l)), "the old tail note is not printed beside it");
  // no list: the intro is not there
  assert.ok(!sectionOf(L0, /Google results/).some((l) => /^We track/.test(l)));
  // core services and results by city: the Window Tinting row (its search is not listed, nor any other of it) is left out; the others stay
  const core = sectionOf(L, /Your services/), res = sectionOf(L, /Search results/);
  for (const part of [core, res]) {
    assert.ok(!part.includes("Window Tinting"), "a service with no listed search has no row");
    assert.ok(part.includes("Ceramic Coating") && part.includes("Paint Protection Film"));
  }
  assert.ok(sectionOf(L0, /Your services/).includes("Window Tinting"), "without a list the row is there");
  // the number a row shows is the listed search's own reading
  assert.equal(core[core.indexOf("Ceramic Coating") + 1], "#3");
  // headline numbers: the glance, the platform cards and the page-1 line are the same with and without the list
  for (const re of [/At a glance/, /Where you show up/]) {
    const a = sectionOf(L0, re), b = sectionOf(L, re);
    assert.deepEqual(b, a, `${re}: headline numbers keep reading all tracked searches`);
  }
  assert.deepEqual(listed.rankings!.summary, all.rankings!.summary, "the rankings summary is untouched");
  assert.equal(listed.rankings!.keywords.length, 20, "no row is removed from the data");
  ok("list set: the table has exactly the listed searches (list order) and says 'We track 20 searches ... shows 4'; core and results rows without a listed search are left out; headline numbers unchanged");
}

// --- the page gate finds nothing between the tables and the wins with a list ---
{
  for (const list of [LIST, ["detailing search 3"]]) {
    const r = withList(serviceReport(), list);
    assert.deepEqual(consistencyFindings(r, html(r)), [], `gate quiet with ${list.length} listed`);
  }
  ok("the consistency gate is quiet with a list (including one that leaves no service row)");
}

// --- 3. wins read the list too ---
{
  const noCards = (r: ClientReport) => ({ ...r, search: null, ai: null, analytics: null }) as ClientReport;
  const all = noCards(serviceReport()), listed = noCards(withList(serviceReport(), LIST));
  const winText = (r: ClientReport) => winningNow(r).map((w) => w.sentence).join(" | ");
  assert.match(winText(all), /window tinting/i, "without a list the window tint map #1 is the win");
  assert.doesNotMatch(winText(listed), /window tint/i, "with a list the unlisted search's reading is not a win");
  assert.match(winText(listed), /ceramic coating/i);
  // the fallback win (no core service has a rank) reads listed rows only
  const bare = withList({ ...noCards(serviceReport()), setup: undefined, marketShare: undefined } as ClientReport, ["detailing search 3", "ppf naples"]);
  assert.match(winText(bare), /ppf naples/, "the fallback win is a listed search: " + winText(bare));
  const bare2 = withList({ ...noCards(serviceReport()), setup: undefined, marketShare: undefined } as ClientReport, ["detailing search 3"]);
  assert.equal(winText(bare2), "", "no listed search is a win: no card");
  ok("wins: only listed searches' readings are a win");
}

// --- 2. a service whose own search is not listed uses another listed search of that service; else its row is left out ---
{
  const setup = { ...SETUP, services: SETUP.services.map((s) => (s.name === "Window Tinting" ? { ...s, queries: ["window tint naples", "detailing search 7"] } : s)) };
  const r = withList({ ...serviceReport(), setup: setup as never }, ["ceramic coating naples", "detailing search 7"]);
  const one = coreRank(r, setup.services[0] as never);
  assert.equal(one.keyword, "detailing search 7", "the service takes the listed search of it");
  assert.equal(one.google.text, "#16");
  const none = withList({ ...serviceReport(), setup: setup as never }, ["ceramic coating naples"]);
  assert.equal(coreRank(none, setup.services[0] as never).keyword, null);
  assert.equal(marketRank(none, none.marketShare!.markets[0]).keyword, null, "the market's own search is not listed: nothing from it");
  ok("core services: the service's listed search, else the row is left out");
}

// --- 2. a market whose own search is not listed uses another listed search of the same service and city ---
{
  const r0 = serviceReport();
  const src = r0.rankings!.keywords.find((k) => k.keyword === "window tint naples")!;
  const twin = { ...src, keyword: "window tinting naples", google: { start: 7, end: 5 }, measurements: { ...src.measurements!, google: { ...src.measurements!.google, value: 5 } } } as never;
  const r = withList({ ...r0, rankings: { ...r0.rankings!, keywords: [...r0.rankings!.keywords, twin] } as never }, ["window tinting naples", "ppf naples"]);
  const one = marketRank(r, r.marketShare!.markets[0]);
  assert.equal(one.keyword, "window tinting naples", "the market's own search (window tint naples) is not listed: the listed one of that service and city");
  assert.equal(one.google.text, "#5");
  const L = printedLines(html(r)), res = sectionOf(L, /Search results/);
  assert.ok(res.includes("Window Tinting") && !res.includes("Ceramic Coating"), "the row is there for the listed search; the unlisted service has none");
  ok("results by service and city: a listed search of the same service and city stands in for the market's own");
}

// --- 6. a listed search whose phone check was set aside while an earlier phone check outside the month was clean ---
{
  const ID = { domain: "client.example" };
  const loc = "Naples,Florida,United States";
  const chk = (device: string, day: string, rank: number | null, extra: Record<string, unknown> = {}) => ({ keyword: "edge tint", location: loc, device, checkedAt: Date.parse(`${day}T15:00:00Z`), items: rank == null ? [{ type: "organic", rankGroup: 1, domain: "other.example" }] : [{ type: "organic", rankGroup: rank, domain: "client.example" }], ...extra });
  const part = buildRankings([chk("mobile", "2026-09-20", 3), chk("mobile", "2026-10-28", null, { asideAt: Date.parse("2026-11-03T00:00:00Z") }), chk("desktop", "2026-10-20", 5)] as never, [], ID, "2026-10", { selection: { devices: ["mobile"] } });
  const row = part?.keywords.find((k) => k.keyword === "edge tint");
  // a clean computer check of the month stands in (never "Not in top 20"); if the builder drops the search instead it is left out, never printed as not found
  if (row) assert.ok(row.google.end === 5 || row.measurements?.google.reason === "No clean reading", `edge: ${JSON.stringify(row.measurements?.google)}`);
  else console.log("    (note) a search with a September phone check, an aside October phone check and a clean October computer check has NO row: it is left out of the table");
  ok("set-aside edge case checked");
}

// --- 2. the Google pictures ---
{
  const shot = (keyword: string) => ({ keyword, location: null, searchedOn: "2026-10-20", sha256: keyword.replace(/\W/g, "").padEnd(8, "0") });
  const r = withList({ ...serviceReport(), local: { grid: null, gbp: null, shots: [shot("ppf naples"), shot("window tint naples")] } as never }, LIST);
  assert.deepEqual(applySelection(r).local!.shots.map((s) => s.keyword), ["ppf naples"]);
  assert.equal(applySelection({ ...r, custom: { ...r.custom!, reportSearches: undefined } as never }).local!.shots.length, 2, "no list: both");
  ok("Google pictures: listed searches only");
}

// --- 6. a listed search whose check was set aside ---
{
  const ID = { domain: "client.example" };
  const loc = "Naples,Florida,United States";
  const chk = (kw: string, device: string, day: string, rank: number | null, extra: Record<string, unknown> = {}) => ({ keyword: kw, location: loc, device, checkedAt: Date.parse(`${day}T15:00:00Z`), items: rank == null ? [{ type: "organic", rankGroup: 1, domain: "other.example" }] : [{ type: "organic", rankGroup: rank, domain: "client.example" }], ...extra });
  const aside = { asideAt: Date.parse("2026-11-03T00:00:00Z") };
  const checks = [
    // a: the phone check broke; the computer check the same day is clean (#4): the other device's reading
    chk("alpha tint", "mobile", "2026-10-28", null, aside), chk("alpha tint", "desktop", "2026-10-28", 4),
    // b: the phone check of the 28th broke; the 15th was clean (#6): an earlier clean day of the month
    chk("beta tint", "mobile", "2026-10-28", null, aside), chk("beta tint", "mobile", "2026-10-15", 6),
    // c: every check of the month broke, on both devices
    chk("gamma tint", "mobile", "2026-10-28", null, aside), chk("gamma tint", "desktop", "2026-10-28", null, aside),
    // d: a clean search that is not found at all
    chk("delta tint", "mobile", "2026-10-28", null),
  ];
  const part = buildRankings(checks as never, [], ID, "2026-10", { selection: { devices: ["mobile"] } })!;
  const base = serviceReport();
  const r = withList({ ...base, rankings: { ...part, primaryDevice: "mobile" } as never, setup: undefined, marketShare: undefined } as ClientReport, ["alpha tint", "beta tint", "gamma tint", "delta tint"]);
  const page = html(r), L = printedLines(page), rank = sectionOf(L, /Google results/);
  const at = (kw: string) => rank.slice(rank.findIndex((l) => l.startsWith(kw)), rank.findIndex((l) => l.startsWith(kw)) + 3);
  assert.equal(at("alpha tint")[1], "#4", "the other device's clean reading the same day");
  assert.equal(at("beta tint")[1], "#6", "an earlier clean day of the month");
  assert.equal(at("gamma tint")[1], "No clean reading this month", "all set aside: " + at("gamma tint").join(" | "));
  assert.match(at("delta tint")[1], /^Not (found|in top 20)$/, "a clean search that is not found keeps its honest wording");
  assert.ok(!/Not in top 20/.test(at("gamma tint").join(" ")), "never 'Not in top 20' from a set-aside check");
  assert.ok(!DEVICE_WORDS.test(rank.join(" ")), "no device word in the table: " + rank.filter((l) => DEVICE_WORDS.test(l)).join(" | "));
  ok("set-aside listed searches: other device, earlier clean day, else 'No clean reading this month'; never 'Not in top 20'");
}

// --- no device words in the sections the list changes ---
{
  const L = printedLines(html(withList(serviceReport(), LIST)));
  for (const re of [/Your services/, /Search results/, /Google results/]) {
    const s = sectionOf(L, re);
    assert.ok(s.length > 3 && !DEVICE_WORDS.test(s.join(" ")), `${re}: no phone/computer wording`);
  }
  ok("no device words in the changed sections");
}

// --- 4. the intro line ---
{
  assert.equal(tracksLine(120, 15), "We track 120 searches for your shop. This table shows 15 of them.");
  assert.equal(tracksLine(15, 15), "", "everything shown: no line");
  const all = withList(plainReport(), plainReport().rankings!.keywords.map((k) => k.keyword));
  assert.ok(!printedLines(html(all)).some((l) => /^We track/.test(l)), "a list that shows every tracked search: no line");
  ok("the totals line says N and X only when X < N");
}

// --- 5. the suggestion ---
{
  const r = plainReport();
  const tracked = r.rankings!.keywords.map((k) => k.keyword);
  const services = [{ name: "Window Tinting", main: "window tint naples" }, { name: "Ceramic Coating", main: "ceramic coating naples" }, { name: "Paint Protection Film", main: "ppf naples" }];
  const s = suggestReportSearches({ services, rows: r.rankings!.keywords, tracked });
  assert.equal(s.size, 15);
  assert.equal(s.searches.length, 15);
  assert.equal(s.tracked, 20);
  assert.deepEqual(s.searches.filter((x) => x.kind === "main").map((x) => x.search), ["window tint naples", "ceramic coating naples", "ppf naples"], "each core service's main search first");
  assert.match(s.searches[0].why, /^main search of Window Tinting/);
  const weak = s.searches.filter((x) => x.kind === "weak");
  assert.ok(weak.length >= 2 && weak.length <= 3, `2 or 3 weak: ${weak.length}`);
  assert.ok(weak.every((w) => /^weak: /.test(w.why)));
  const strong = s.searches.filter((x) => x.kind === "strong");
  assert.ok(strong.length >= 1 && strong.every((x) => /^strong: (Google|map) #\d+/.test(x.why)), "strong ones say their rank: " + strong.map((x) => x.why).join(" | "));
  assert.equal(new Set(s.searches.map((x) => x.search.toLowerCase())).size, 15, "no search twice");
  assert.ok(s.searches.every((x) => tracked.includes(x.search)), "only tracked searches");
  assert.ok(!s.searches.some((x) => DEVICE_WORDS.test(x.why)), "no device words in the reasons");
  // order: main, strong, weak
  assert.deepEqual(s.searches.map((x) => x.kind), [...s.searches.map((x) => x.kind)].sort((a, b) => ({ main: 0, strong: 1, fill: 2, weak: 3 })[a] - ({ main: 0, strong: 1, fill: 2, weak: 3 })[b]));
  // size bounds
  assert.equal(clampSize(3), 10);
  assert.equal(clampSize(99), 50);
  assert.equal(clampSize(undefined), 15);
  assert.equal(suggestReportSearches({ services, rows: r.rankings!.keywords, tracked, size: 3 }).searches.length, 10);
  assert.equal(suggestReportSearches({ services, rows: r.rankings!.keywords, tracked, size: 50 }).searches.length, 20, "no more than the tracked searches that have a clean reading");
  // a set-aside reading is neither strong nor weak
  const withAside = r.rankings!.keywords.map((k) => (k.keyword === "detailing search 3" ? { ...k, measurements: { ...k.measurements!, google: { state: "insufficient-sample", value: null, reason: "No clean reading" } }, google: { start: null, end: null } } : k)) as never;
  assert.ok(!suggestReportSearches({ services, rows: withAside, tracked, size: 50 }).searches.some((x) => x.search === "detailing search 3" && x.kind !== "main"), "a search with no clean reading is not suggested as strong or weak");
  ok("suggestion: core mains, strong clean results, 2 or 3 weak ones, why for each, size 10 to 50");
}

// --- 1. storage: client default, draft override, resolved onto the report ---
{
  const prefs = normalisePrefs({ searches: ["PPF  Naples", "ppf naples", " window tint naples "] }, DEFAULT_PREFS);
  assert.deepEqual(prefs.searches, ["PPF Naples", "window tint naples"], "trimmed, one per search");
  assert.deepEqual(prefsOf(JSON.parse(JSON.stringify(prefs))).searches, prefs.searches, "stored and read back");
  assert.equal(normalisePrefs({ searches: [] }, prefs).searches, undefined, "an empty list clears it");
  assert.equal(normalisePrefs({ searches: null }, prefs).searches, undefined);
  assert.throws(() => normaliseSearches(Array.from({ length: 51 }, (_, i) => `s${i}`)), /at most 50/);
  assert.deepEqual(resolveCustom(prefs, EMPTY_EDITS)?.reportSearches, prefs.searches, "the client's list reaches the report");
  const draft = applyPatch(EMPTY_EDITS, { searches: ["ppf naples"] });
  assert.deepEqual(editsOf(JSON.parse(JSON.stringify(draft))).searches, ["ppf naples"], "the draft override survives storage");
  assert.deepEqual(resolveCustom(prefs, draft)?.reportSearches, ["ppf naples"], "a draft's list replaces the client's");
  assert.equal(resolveCustom(prefs, applyPatch(draft, { searches: [] }))?.reportSearches, undefined, "[] turns the list off for the draft");
  assert.deepEqual(resolveCustom(prefs, applyPatch(draft, { searches: null }))?.reportSearches, prefs.searches, "null goes back to the client's list");
  assert.equal(resolveCustom(DEFAULT_PREFS, EMPTY_EDITS), null, "no list, nothing else: no custom at all (as before)");
  ok("storage: client default, draft override, [] / null, nothing without a list");
}
