// Recommended competitors per service (docs/PROMPT-COMP-RECOMMEND.md): recurrence per place, the keyword and place weights, the gap cut (3 to 12),
// directories left out and national brands marked, the reasons in plain words, and chosen / "seldom seen now" / "dropped off".
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/recommend_check.ts
import assert from "node:assert/strict";
import {
  AHEAD_BONUS,
  ALSO_SEEN,
  CONSISTENCY_BONUS,
  GRID_MIN_SHARE,
  IMPORTED_GRID_MAX_AVG,
  KEYWORD_WEIGHT,
  MAX_RECOMMENDED,
  MIN_RECOMMENDED,
  PLACE_WEIGHT,
  chosenNote,
  cutAt,
  keywordWeight,
  pickService,
  reasonsOf,
  recommendCompetitors,
  serviceOfText,
  type RecCheck,
  type RecScan,
  type RecommendInputs,
} from "../src/lib/market/recommend";
import type { RankedItem } from "../src/lib/rank/competitors";
import type { RunRow } from "../src/lib/ai/metrics";
import type { ScanPoint } from "../src/lib/grid/metrics";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const NOW = Date.parse("2026-10-13T14:00:00Z");

const organic = (...domains: string[]): RankedItem[] => domains.map((d, n) => ({ type: "organic", rankGroup: n + 1, domain: d, url: `https://${d}/` }));
const pack = (...biz: { title: string; cid: string; domain?: string }[]): RankedItem[] => biz.map((b, n) => ({ type: "local_pack", rankGroup: n + 1, title: b.title, cid: b.cid, ...(b.domain ? { domain: b.domain } : {}) }));
const mapsList = (...biz: { title: string; cid: string; domain?: string }[]): RankedItem[] => biz.map((b, n) => ({ type: "maps", rankGroup: n + 1, title: b.title, cid: b.cid, ...(b.domain ? { domain: b.domain } : {}) }));
const chk = (keyword: string, items: RankedItem[], daysAgo = 0): RecCheck => ({ keyword, checkedAt: NOW - daysAgo * DAY, items });

const services = [
  { name: "Window Tinting", mainKeyword: "window tinting wilmington nc", core: true },
  { name: "Ceramic Coating", mainKeyword: "ceramic coating wilmington nc", core: true },
];
const TINT = ["window tinting wilmington nc", "car window tint wilmington nc", "auto tint wilmington nc", "tint shop near me"];
const base = (o: Partial<RecommendInputs> = {}): RecommendInputs => ({
  client: { domain: "nvscustoms.com", names: ["NVS Customs"], cid: "900" },
  services,
  keywords: [...TINT, "ceramic coating wilmington nc"].map((query) => ({ query, ...(query === TINT[0] ? { tier: "money" as const } : {}) })),
  organic: [],
  maps: [],
  grid: [],
  ...o,
});
const tint = (r: ReturnType<typeof recommendCompetitors>) => pickService(r, "Window Tinting")!;
const byName = (rows: { name: string; domain: string | null }[], who: string) => rows.find((r) => r.name === who || r.domain === who)!;

// --- the weights are what the prompt says ------------------------------------------------------------------------------------------------
{
  assert.deepEqual(KEYWORD_WEIGHT, { main: 3, money: 2, high: 1.5, other: 1 });
  assert.deepEqual(PLACE_WEIGHT, { google: 1.0, pack: 1.0, maps: 0.8, grid: 0.8, ai: 0.6 });
  assert.equal(keywordWeight({ main: true, tier: "money" }), 3, "main ★ x3 (the biggest that applies, not a product)");
  assert.equal(keywordWeight({ main: false, tier: "money", priority: "high" }), 2, "money x2");
  assert.equal(keywordWeight({ main: false, priority: "high" }), 1.5, "high priority x1.5");
  assert.equal(keywordWeight({ main: false }), 1);
  const v = keywordWeight({ main: false, volume: 1000 });
  assert.ok(v > 1 && v < 3, "volume multiplies, damped");
  assert.ok(Math.abs(keywordWeight({ main: false, volume: 1000 }) - 2) < 0.01, "1,000 searches: about x2");
  assert.equal(keywordWeight({ main: false, volume: null }), 1, "volume is optional");
  assert.ok(keywordWeight({ main: false, volume: 100_000 }) < 3, "a huge volume does not swamp the importance");
  ok("keyword and place weights");
}

// --- recurrence counting, the 3-pack, Maps, and the reasons -------------------------------------------------------------------------------
{
  const A = "coastalglasstinting.com";
  const r = recommendCompetitors(
    base({
      organic: [
        chk(TINT[0], [...organic(A, "tintworld.com", "yelp.com", "nvscustoms.com"), ...pack({ title: "Coastal Glass Tinting", cid: "1", domain: A }, { title: "Tint X Customs", cid: "2" })]),
        chk(TINT[1], organic("other.com", A)),
        chk(TINT[2], organic(A, "nvscustoms.com")),
        chk(TINT[3], organic("other.com", "x.com")),
        chk("ceramic coating wilmington nc", organic("ceramicfolks.com")),
      ],
      maps: [chk(TINT[0], mapsList({ title: "Coastal Glass Tinting", cid: "1", domain: A }, { title: "NVS Customs", cid: "900" })), chk(TINT[1], mapsList({ title: "Coastal Glass Tinting", cid: "1", domain: A }))],
    }),
  );
  const t = tint(r);
  assert.equal(t.keywords, 4, "the service's four tracked keywords");
  assert.deepEqual(t.main, ["window tinting wilmington nc"], "the main ★ keyword");
  const a = byName(t.recommended, A);
  assert.deepEqual([a.places.google!.seen, a.places.google!.of], [3, 4], "in Google's top 10 on 3 of 4");
  assert.deepEqual([a.places.pack!.seen, a.places.pack!.of], [1, 1], "the 3-pack counts only where Google showed one");
  assert.deepEqual([a.places.maps!.seen, a.places.maps!.of], [2, 2], "Maps: 2 of the 2 keywords with a Maps check");
  assert.equal(a.places.grid, null, "no grid scans: not measured, not zero");
  assert.equal(a.places.ai, null);
  assert.deepEqual(a.main, { seen: 1, of: 1 }, "★ 1 of 1");
  assert.equal(a.cid, "1", "the Google listing merged onto the site by its cid");
  assert.equal(a.name, "Coastal Glass Tinting", "a listing's own name beats a bare domain");
  assert.match(a.reasons, /^In Google's top 10 for 3 of 4 Window Tinting keywords \(★ 1 of 1\), in the 3-pack on 1/, a.reasons);
  assert.match(a.reasons, /in Google Maps' top 10 on 2/);
  assert.ok(!r.services[0].recommended.some((x) => x.domain === "nvscustoms.com"), "the client itself is left out");
  assert.ok(!t.recommended.some((x) => x.name === "NVS Customs") && !t.alsoSeen.some((x) => x.name === "NVS Customs"), "…its own Maps listing too (by cid)");
  assert.equal(t.measured.google, 4);
  assert.equal(t.measured.maps, 2);
  assert.equal(t.measured.grid, 0);
  assert.ok(t.notes.some((n) => /Not measured/.test(n) && /Grid/.test(n) && /not counted as zero/.test(n)));
  // ahead of you: A is #1 on keyword 1 (the client is #4), #2 on keyword 2 (the client is not there), #1 on keyword 3 (client #2): 3 of the 3 it appears on in Google, and Maps #1 vs #2 on keyword 1.
  assert.equal(a.ahead.seen, 3);
  assert.match(a.reasons, /ahead of you on 3/);
  ok("recurrence per place, 3-pack only where shown, the client left out, ★ counts, reasons");
}

// --- keyword weights decide: one main ★ beats two ordinary keywords ---------------------------------------------------------------------
{
  const r = recommendCompetitors(
    base({
      organic: [chk(TINT[0], organic("mainonly.com")), chk(TINT[1], organic("a.com")), chk(TINT[2], organic("a.com")), chk(TINT[3], organic("x.com"))],
    }),
  );
  const t = tint(r);
  const all = [...t.recommended, ...t.alsoSeen];
  const mainOnly = all.find((x) => x.domain === "mainonly.com")!;
  const twoOrdinary = all.find((x) => x.domain === "a.com")!;
  assert.ok(mainOnly.score > twoOrdinary.score, "weight 3 (★) beats 1 + 1");
  ok("a main ★ keyword counts triple");
}

// --- left out and marked ---------------------------------------------------------------------------------------------------------------
{
  const r = recommendCompetitors(
    base({
      organic: TINT.map((k) => chk(k, [...organic("yelp.com", "facebook.com", "angi.com", "tintworld.com", "localtint.com"), ...pack({ title: "Ceramic Pro Elite Wilmington", cid: "7" })])),
    }),
  );
  const t = tint(r);
  const names = [...t.recommended, ...t.alsoSeen].map((x) => x.domain ?? x.name);
  for (const d of ["yelp.com", "facebook.com", "angi.com"]) assert.ok(!names.includes(d), `${d} (a directory or social site) is left out`);
  const tw = byName(t.recommended, "tintworld.com");
  assert.equal(tw.national, true, "Tint World is marked national, not dropped");
  assert.equal(byName(t.recommended, "localtint.com").national, false);
  const cp = t.recommended.find((x) => x.name === "Ceramic Pro Elite Wilmington")!;
  assert.equal(cp.national, true, "a listing with no website is marked by its name");
  ok("directories and social sites left out, national brands marked");
}

// --- a listing with no website is matched to its domain by name --------------------------------------------------------------------------
{
  const r = recommendCompetitors(
    base({
      organic: [chk(TINT[0], organic("coastalglasstinting.com"))],
      maps: [chk(TINT[0], mapsList({ title: "Coastal Glass Tinting", cid: "55" }))],
    }),
  );
  const t = tint(r);
  const rows = [...t.recommended, ...t.alsoSeen].filter((x) => /coastal/i.test(x.name + (x.domain ?? "")));
  assert.equal(rows.length, 1, "one business, not two");
  assert.deepEqual(rows[0].domain, "coastalglasstinting.com");
  assert.equal(rows[0].cid, "55");
  assert.equal(rows[0].places.maps!.seen, 1);
  ok("a no-website listing merges with its site");
}

// --- the map grid: top 3 at >= 20% of points; imported scans count and are labelled ------------------------------------------------------
{
  const pt = (n: number, top: string[]): ScanPoint => ({ row: Math.floor(n / 4), col: n % 4, lat: 34 + n / 100, lng: -77 - n / 100, rank: null, top });
  // Business "k1" is in the top 3 at 2 of 8 points (25%), "k2" at 1 of 8 (12.5%).
  const points = [pt(0, ["k1", "k2"]), pt(1, ["k1"]), ...[2, 3, 4, 5, 6, 7].map((n) => pt(n, ["zz", "yy", "xx", "k2"]))];
  assert.equal(GRID_MIN_SHARE, 20);
  assert.equal(IMPORTED_GRID_MAX_AVG, 5);
  const scan = (): RecScan => ({
    keyword: TINT[0],
    startedAt: NOW,
    points,
    businesses: { k1: { title: "Grid Tint", domain: "gridtint.com" }, k2: { title: "Weak Tint", domain: "weaktint.com" }, zz: { title: "Zed", domain: null }, yy: { title: "Why", domain: null }, xx: { title: "Ex", domain: null } },
  });
  const mine = tint(recommendCompetitors(base({ grid: [scan()] })));
  const k1 = [...mine.recommended, ...mine.alsoSeen].find((x) => x.domain === "gridtint.com")!;
  assert.deepEqual([k1.places.grid!.seen, k1.places.grid!.of], [1, 1]);
  assert.equal(k1.places.grid!.imported, false);
  assert.ok(![...mine.recommended, ...mine.alsoSeen].some((x) => x.domain === "weaktint.com"), "12.5% of points is under the 20% line");
  assert.match(k1.reasons, /^Top 3 on 1 of 1 map grids$/);
  // An imported BrightLocal scan has the client's rank per point and the tool's competitor table: a printed average rank of 5 or better counts, labelled.
  const imported: RecScan = {
    keyword: TINT[0],
    startedAt: NOW - 30 * DAY,
    source: "brightlocal",
    points: [pt(0, [])],
    businesses: {},
    competitors: [
      { name: "Imported Tint", averageRank: 2.4 },
      { name: "Far Tint", averageRank: 9.5 },
      { name: "Unknown Tint", averageRank: null },
    ],
  };
  const t2 = tint(recommendCompetitors(base({ grid: [imported] })));
  const rows = [...t2.recommended, ...t2.alsoSeen];
  const ii = rows.find((x) => x.name === "Imported Tint")!;
  assert.deepEqual([ii.places.grid!.seen, ii.places.grid!.of], [1, 1]);
  assert.equal(ii.places.grid!.imported, true);
  assert.match(ii.reasons, /\(imported BrightLocal scan\)/, "an imported scan is labelled");
  assert.ok(!rows.some((x) => x.name === "Far Tint" || x.name === "Unknown Tint"), "an average rank of 9.5, or none printed, is not 'top 3'");
  // Both an own scan and an imported one on the same keyword: a business in either counts once.
  const both = tint(recommendCompetitors(base({ grid: [scan(), imported] })));
  const rowsBoth = [...both.recommended, ...both.alsoSeen];
  assert.ok(rowsBoth.some((x) => x.domain === "gridtint.com") && rowsBoth.some((x) => x.name === "Imported Tint"));
  ok("map grid: top 3 at >= 20% of points; imported BrightLocal scans count, labelled");
}

// --- AI: named in the answers for the service's questions and keywords -------------------------------------------------------------------
{
  const run = (promptId: string, who: [string, string | null][]): RunRow =>
    ({ id: promptId + who.length, promptId, platform: "chatgpt", sample: 1, at: NOW, cycleAt: NOW, kind: "cycle", mentioned: false, rank: null, cited: false, citedUrls: [], competitors: [], sources: [], named: who.map(([name, w]) => ({ name, who: w })) }) as unknown as RunRow;
  const prompts = [
    { id: "p1", text: "Who are the best window tinting shops in Wilmington NC?" },
    { id: "p2", text: "Who does the best ceramic coating in Wilmington?" },
  ];
  assert.equal(serviceOfText(prompts[0].text, services), "Window Tinting");
  assert.equal(serviceOfText(prompts[1].text, services), "Ceramic Coating");
  const r = recommendCompetitors(
    base({
      aiPrompts: prompts,
      aiRuns: [run("p1", [["Coastal Glass Tinting", null], ["NVS Customs", "client"]]), run("p1", [["Coastal Glass Tinting", null], ["Tint X Customs", null]]), run("p1", [["Tint X Customs", null]]), run("p2", [["Ceramic Folks", null]])],
    }),
  );
  const t = tint(r);
  const c = [...t.recommended, ...t.alsoSeen].find((x) => x.name === "Coastal Glass Tinting")!;
  assert.deepEqual([c.places.ai!.seen, c.places.ai!.of], [2, 3], "named in 2 of the service's 3 answers (the ceramic answer is another service)");
  assert.match(c.reasons, /named by AI in 2 of 3 answers/i);
  const ceramic = pickService(r, "Ceramic Coating")!;
  assert.equal(ceramic.measured.ai, 1);
  const all = pickService(r)!;
  assert.equal(all.measured.ai, 4, "all services read every answer");
  assert.ok(![...t.recommended, ...t.alsoSeen].some((x) => x.name === "NVS Customs"), "the client's own mention is not a competitor");
  ok("AI answers counted per service");
}

// --- a keyword that names the client is a brand check, not a competitor search --------------------------------------------------------------
{
  const brand = "nvs customs - window tinting wilmington";
  const r = recommendCompetitors(base({ keywords: [...TINT, brand].map((query) => ({ query })), organic: [chk(brand, organic("brandonly.com")), chk(TINT[0], organic("real.com"))] }));
  const t = tint(r);
  assert.equal(t.keywords, 4, "the brand keyword is not one of the service's keywords");
  assert.ok(![...t.recommended, ...t.alsoSeen].some((x) => x.domain === "brandonly.com"), "nobody is recommended for a brand search");
  ok("brand keywords left out");
}

// --- the cut: a natural break, 3 to 12 ---------------------------------------------------------------------------------------------------
{
  assert.equal(MIN_RECOMMENDED, 3);
  assert.equal(MAX_RECOMMENDED, 12);
  assert.equal(cutAt([0.8, 0.78, 0.75, 0.74, 0.3, 0.28, 0.1]), 4, "the break is after the fourth");
  assert.equal(cutAt([0.9, 0.85, 0.8, 0.79, 0.78, 0.77, 0.3, 0.1]), 6, "six when the break is after six");
  assert.equal(cutAt([0.9, 0.2, 0.18, 0.17, 0.1]), 3, "never fewer than 3, whatever the break");
  assert.equal(cutAt([0.9, 0.88]), 2, "fewer than 3 candidates: all of them");
  assert.equal(cutAt(Array.from({ length: 20 }, (_, n) => 0.9 - n * 0.01)), MAX_RECOMMENDED, "never more than 12");
  assert.equal(cutAt([0.9, 0.85, 0.8, 0.75, 0.7, 0.65, 0.6, 0.55, 0.5]), 9, "no break: they are all close, so all of them");
  assert.equal(cutAt([]), 0);
  // End to end: 5 recurring rivals and 8 seen once.
  const common = ["r1.com", "r2.com", "r3.com", "r4.com", "r5.com"];
  const once = ["o1.com", "o2.com", "o3.com", "o4.com", "o5.com", "o6.com", "o7.com", "o8.com"];
  const r = recommendCompetitors(base({ organic: TINT.map((k, n) => chk(k, organic(...common, ...(n < once.length ? [once[n]] : [])))) }));
  const t = tint(r);
  assert.deepEqual(t.recommended.map((x) => x.domain).sort(), common, "the five that keep showing up");
  assert.ok(t.alsoSeen.length <= ALSO_SEEN);
  assert.ok(t.alsoSeen.every((x) => x.domain!.startsWith("o")), "the one-offs are 'also seen', below the cut");
  assert.ok(t.recommended.every((x) => x.score > t.alsoSeen[0].score));
  ok("the cut: a natural break, 3 to 12, the next few 'also seen'");
}

// --- consistency and being ahead nudge the score -------------------------------------------------------------------------------------------
{
  assert.ok(AHEAD_BONUS > CONSISTENCY_BONUS && CONSISTENCY_BONUS > 0, "the ahead bonus is the bigger of the two small ones");
  const steady = (daysAgo: number, d: string[]) => chk(TINT[0], organic(...d), daysAgo);
  const r = recommendCompetitors(
    base({
      // "steady.com" is in all 4 checks of the main keyword; "lucky.com" only in today's.
      organic: [steady(0, ["steady.com", "lucky.com", "z1.com"]), steady(1, ["steady.com", "z2.com", "z3.com"]), steady(2, ["steady.com", "z4.com", "z5.com"]), steady(3, ["steady.com", "z6.com", "z7.com"])],
    }),
  );
  const t = tint(r);
  const all = [...t.recommended, ...t.alsoSeen];
  const s = all.find((x) => x.domain === "steady.com")!;
  const l = all.find((x) => x.domain === "lucky.com")!;
  assert.ok(s.score > l.score, "it holds its place across checks, not one lucky day");
  // the same today-only reading (one check each): consistency adds nothing, they tie.
  const one = tint(recommendCompetitors(base({ organic: [steady(0, ["a.com", "b.com"])] })));
  const [x, y] = [...one.recommended, ...one.alsoSeen];
  assert.equal(x.score, y.score, "one check each, the client in neither: the same score (the order breaks by name, not by luck)");
  ok("consistency and being ahead of the client");
}

// --- already chosen: marked; seldom seen now; dropped off the data -----------------------------------------------------------------------
{
  const common = ["r1.com", "r2.com", "r3.com"];
  const kws = TINT.map((query) => ({ query, ...(query === TINT[0] ? { tier: "money" as const } : {}), competitors: [{ domain: "r1.com" }, { domain: "rare.com" }, { domain: "ghost.com" }] }));
  const r = recommendCompetitors(
    base({
      keywords: kws,
      chosen: ["r1.com", "rare.com", "ghost.com"],
      organic: TINT.map((k, n) => chk(k, organic(...common, ...(n === 0 ? ["rare.com"] : [])))).map((c) => ({ ...c, items: c.items })),
    }),
  );
  const t = tint(r);
  const r1 = byName(t.recommended, "r1.com");
  assert.equal(r1.chosen, true);
  assert.equal(chosenNote(r1), "Already chosen");
  const rare = t.chosenNotRecurring.find((x) => x.domain === "rare.com")!;
  assert.ok(rare, "chosen, seen once of four: listed under 'chosen, not recurring'");
  assert.equal(rare.seldom, true);
  assert.equal(chosenNote(rare), "Chosen, but seldom seen now");
  const ghost = t.chosenNotRecurring.find((x) => x.domain === "ghost.com")!;
  assert.equal(ghost.gone, true);
  assert.equal(ghost.seldom, false);
  assert.equal(chosenNote(ghost), "Chosen, but not in any stored check now");
  assert.match(ghost.reasons, /none of the stored checks/);
  assert.ok(!t.alsoSeen.some((x) => x.chosen), "chosen ones are not also listed as 'also seen'");
  assert.equal(chosenNote({ chosen: false, seldom: false, gone: false }), null);
  ok("chosen: marked, 'seldom seen now', 'dropped off'");
}

// --- the reasons line, in the words of the prompt -------------------------------------------------------------------------------------
{
  const text = reasonsOf(
    {
      places: { google: { seen: 7, of: 9 }, pack: { seen: 5, of: 9 }, maps: null, grid: null, ai: { seen: 3, of: 16 } },
      main: { seen: 3, of: 3 },
      ahead: { seen: 4, of: 9 },
      gone: false,
    },
    "Window tinting keywords",
  );
  assert.equal(text, "In Google's top 10 for 7 of 9 Window tinting keywords (★ 3 of 3), in the 3-pack on 5, ahead of you on 4, named by AI in 3 of 16 answers");
  ok("the reasons read like the example");
}

console.log("recommend_check: all passed");
