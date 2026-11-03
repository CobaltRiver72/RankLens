// The Market overview's pure rules (docs/MARKET-PLAN.md): the five measures and their colours, markets as intents (variants collapse, demand
// is the max), coverage (off is never a zero, the switch's cost), the competitor merge, the moves (an estimate until 5 measured changes, never a
// disavow), and the assembled overview on SFSC's 13 Oct state (map pack, grid and volumes off, AI one reading, depth-20 organic from Naples).
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/market_lib_check.ts
import assert from "node:assert/strict";
import { aiCell, gridCell, hardToWin, isFarFromShop, mapPackCell, marketStatus, offCell, organicCell } from "../src/lib/market/visibility";
import { demandOf, groupMarkets, intentOf, marketForText, marketIdOf } from "../src/lib/market/markets";
import { coverageRows, switchOnTotalUsd } from "../src/lib/market/coverage";
import { buildEntities } from "../src/lib/market/entities";
import { buildCauses } from "../src/lib/market/causes";
import { buildMoves, gainOf } from "../src/lib/market/moves";
import { buildOverview, fleetRow, statusMap } from "../src/lib/market/overview";
import { rosterKey } from "../src/lib/rank/types";
import type { Cell, Market, Place } from "../src/lib/market/types";
import type { RunRow } from "../src/lib/ai/metrics";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const NOW = Date.parse("2026-10-13T14:00:00Z");
const DAY = 86_400_000;
const proof = { kind: "serp" as const, id: "c1" };

// --- visibility: position-weighted, off is never a zero -----------------------------------------------------------------
{
  const win = organicCell({ position: 2, depth: 20, checkedAt: NOW, place: "Naples", proof });
  assert.equal(win.state, "win");
  assert.equal(win.value, 0.544, "ctr(2) / ctr(1) = 0.155 / 0.285");
  assert.equal(organicCell({ position: 4, depth: 20, checkedAt: NOW, place: "Naples", proof }).state, "close");
  assert.equal(organicCell({ position: 11, depth: 20, checkedAt: NOW, place: "Naples", proof }).state, "losing");
  const none = organicCell({ position: null, depth: 20, checkedAt: NOW, place: "Naples", proof });
  assert.equal(none.state, "losing");
  assert.equal(none.value, 0, "read, not found: a real zero");
  assert.equal(none.label, "not in the top 20");
  const off = offCell();
  assert.equal(off.state, "off");
  assert.equal(off.value, null, "not measured is null, never 0");
  assert.equal(off.label, "not measured");
  const m3 = mapPackCell({ position: 3, depth: 20, checkedAt: NOW, place: "Naples", proof });
  assert.equal(m3.state, "win");
  const m5 = mapPackCell({ position: 5, depth: 20, checkedAt: NOW, place: "Naples", proof });
  assert.equal(m5.state, "close");
  assert.equal(m5.value, 0, "the map pack's top 3 only counts");
  assert.equal(gridCell({ shareTop3: null, points: 0, size: 7, checkedAt: NOW, proof }).state, "off", "no points read: off");
  assert.equal(gridCell({ shareTop3: 60, points: 49, size: 7, checkedAt: NOW, proof }).state, "win");
  assert.equal(gridCell({ shareTop3: 22, points: 49, size: 7, checkedAt: NOW, proof }).state, "close");
  assert.equal(gridCell({ shareTop3: 4, points: 49, size: 7, checkedAt: NOW, proof }).state, "losing");
  assert.equal(aiCell({ hits: 0, of: 0, checkedAt: null, place: null, detail: null, proof: null }).state, "off", "no answers: off, not 0 of 0");
  const zero = aiCell({ hits: 0, of: 9, checkedAt: NOW, place: "Naples", detail: null, proof: null });
  assert.equal(zero.state, "losing");
  assert.equal(zero.label, "named in 0 of 9 answers");
  assert.equal(aiCell({ hits: 1, of: 1, checkedAt: NOW, place: null, detail: null, proof: null }).label, "named in 1 of 1 answer");
  const far = hardToWin(organicCell({ position: 9, depth: 20, checkedAt: NOW, place: "Estero", proof }), 31);
  assert.equal(far.state, "hardToWin");
  assert.equal(hardToWin(offCell(), 31).state, "off", "a cell with no reading stays off");
  assert.ok(isFarFromShop(25) && !isFarFromShop(8) && !isFarFromShop(null));
  const cells = (o: Partial<Record<Place, Cell>>) => ({ organic: offCell(), mapPack: offCell(), grid: offCell(), ai: offCell(), aiKeyword: offCell(), aiOverview: offCell(), ...o }) as Record<Place, Cell>;
  assert.equal(marketStatus(cells({})), "unmeasured");
  assert.equal(marketStatus(cells({ organic: win, ai: zero })), "won", "one win of two measured is half: won");
  assert.equal(marketStatus(cells({ organic: none, ai: zero, aiOverview: aiCell({ hits: 3, of: 9, checkedAt: NOW, place: null, detail: null, proof: null }) })), "close", "nothing wins but one is close");
  assert.equal(marketStatus(cells({ organic: none, ai: zero })), "lost");
  assert.equal(marketStatus(cells({ organic: none, grid: far })), "unmeasured", "a hard-to-win cell is left out of the status: one measured place is not a verdict");
  assert.equal(marketStatus(cells({ organic: none })), "unmeasured", "fewer than 2 places measured: unmeasured, never lost on one Google position");
  ok("visibility: position-weighted (#2 = 54% of #1's clicks), the map pack's top 3 only, off is null and never 0, hard to win is left out");
}

// --- markets: an intent, not a keyword; demand is the max ---------------------------------------------------------------
{
  assert.deepEqual(intentOf({ query: "ceramic coating naples fl" }), { service: "Ceramic coating", area: "Naples" });
  assert.deepEqual(intentOf({ query: "best ceramic coating cost naples" }, ["Naples"]), { service: "Ceramic coating", area: "Naples" }, "modifiers don't make a new service");
  assert.deepEqual(intentOf({ query: "window tint near me", location: "Naples, Florida" }), { service: "Window tinting", area: "Naples" }, "near me takes the city the keyword is checked in");
  assert.deepEqual(intentOf({ query: "window tint near me" }), { service: "Window tinting", area: "near me" });
  assert.deepEqual(intentOf({ query: "ceramic coating naples", location: "Naples, Florida" }), { service: "Ceramic coating", area: "Naples" }, "the city it is checked in counts as a city of the query");
  const kws = [
    { query: "ceramic coating naples", tier: "money" as const, pageUrl: "https://s.example/ceramic-coating" },
    { query: "best ceramic coating naples fl", location: "Naples, Florida" },
    { query: "ceramic coating estero", tier: "supporting" as const },
    { query: "window tint near me", location: "Naples, Florida" },
    { query: "window tint naples" },
    { query: "old thing naples", status: "retired" as const },
  ];
  const vols = [
    { keyword: rosterKey("ceramic coating naples"), locationName: "Naples,Florida,United States", volume: 320, cpc: 4 },
    { keyword: rosterKey("best ceramic coating naples fl"), locationName: "Naples,Florida,United States", volume: 90, cpc: 6 },
  ];
  const ms = groupMarkets(kws, { cities: ["Naples", "Estero"], volumes: vols });
  assert.deepEqual(ms.map((m) => m.id), ["ceramic coating|naples", "ceramic coating|estero", "window tinting|naples"], "money first, retired keywords dropped, near me joins its city");
  assert.deepEqual(ms[0].keywords, ["best ceramic coating naples fl", "ceramic coating naples"]);
  assert.equal(ms[0].tier, "money");
  assert.equal(ms[0].targetPage, "https://s.example/ceramic-coating");
  assert.equal(ms[0].demand?.searches, 320, "the MAX of the variants (320, 90), never the sum");
  assert.equal(ms[0].demand?.source, "Naples");
  assert.ok(ms[0].demand?.worthUsd != null && ms[0].demand.worthUsd > 0);
  assert.equal(ms[1].demand, null, "no volumes read: null (the page says every market weighs the same)");
  assert.equal(demandOf([], vols), null);
  assert.equal(marketIdOf("window tint near me", [], "Naples, Florida"), "window tinting|naples");
  ok("markets: variants collapse by service + city, near me takes its check city, demand is the max (not 320 + 90), no volume is null");
}

// --- markets: the filler strip, the synonym table and the brand modifiers (docs/MARKET-FIXES.md §2) ---------------------------------------
{
  const sfsc = [
    "auto detailing naples", "boat detailing near me", "ceramic coating shop naples fl", "ceramic coating naples fl", "ceramic coating near me",
    "clear bra near me", "paint protection film naples fl", "paint protection film near me", "ppf installers near me", "ppf near me", "tesla ppf near me",
    "window tinting naples fl", "auto detailing bonita springs", "auto detailing marco island", "bonita springs ceramic coating", "estero ceramic coating",
  ].map((query) => ({ query, tier: "money" as const, location: "Naples, Florida" }));
  const cities = ["Naples", "Bonita Springs", "Marco Island", "Estero"];
  const ids = groupMarkets(sfsc.map((k) => (/bonita|marco|estero/.test(k.query) ? { ...k, location: undefined } : k)), { cities }).map((m) => m.id).sort();
  assert.deepEqual(ids, ["auto detailing|bonita springs", "auto detailing|marco island", "auto detailing|naples", "boat detailing|naples", "ceramic coating|bonita springs", "ceramic coating|estero", "ceramic coating|naples", "ppf|naples", "window tinting|naples"], "16 keywords are 9 markets: PPF is one market in Naples, not five");
  assert.equal(intentOf({ query: "ceramic coating shop naples fl" }).service, "Ceramic coating", "'shop' is a filler");
  assert.equal(intentOf({ query: "ppf installers near me", location: "Naples, Florida" }).service, "PPF", "'installers' is a filler, ppf is PPF");
  assert.equal(intentOf({ query: "tesla ppf near me", location: "Naples, Florida" }).service, "PPF", "a brand modifier is a variant of its service, not a market");
  assert.equal(intentOf({ query: "clear bra near me", location: "Naples, Florida" }).service, "PPF");
  assert.equal(intentOf({ query: "3m window tinting near me", location: "Naples, Florida" }).service, "Window tinting");
  assert.equal(intentOf({ query: "marine detailing near me", location: "Naples, Florida" }).service, "Boat detailing");
  assert.equal(intentOf({ query: "car detailing naples fl" }).service, "Auto detailing");
  assert.equal(intentOf({ query: "paint correction naples fl" }).service, "paint correction", "a service the table doesn't know keeps its own words");
  const custom = groupMarkets([{ query: "paint correction naples fl" }, { query: "swirl removal naples fl" }], { rules: { fillers: [], brands: [], questionWords: [], synonyms: [{ label: "Paint correction", phrases: ["paint correction", "swirl removal"] }] } });
  assert.deepEqual(custom.map((m) => m.id), ["paint correction|naples"], "a client's own rules can fold its own synonyms");
  ok("fragmentation: 16 SFSC keywords collapse to 9 markets (PPF, Ceramic, Window tinting, Auto detailing, Boat in Naples and the other towns); fillers, brands and synonyms are data");

  // A prompt belongs to a market by its text (the prompts carry no keyword).
  const ms = groupMarkets(sfsc, { cities });
  const m = (t: string) => marketForText(t, ms);
  assert.equal(m("Who are the best ceramic coating shops in Naples, FL?"), "ceramic coating|naples");
  assert.equal(m("best ppf installers in naples"), "ppf|naples");
  assert.equal(m("Which Naples shops install paint protection film on a Tesla?"), "ppf|naples");
  assert.equal(m("window tint near me"), "window tinting|naples", "no town named: the home town");
  assert.equal(m("Is a ceramic coating worth it in Estero?"), "ceramic coating|estero");
  assert.equal(m("southwest florida ceramic coatings"), "ceramic coating|naples", "an issue's keyword nobody tracks still lands on the home market");
  assert.equal(m("best boat detailing in Naples"), "boat detailing|naples");
  assert.equal(m("best plumber in Naples"), null, "no market of that service: no guess");
  assert.equal(m("best ppf in Tampa"), "ppf|naples", "a town the client has no market in is not named: the text reads as the home town's service");
  ok("prompts map to markets by their own text: the service (synonyms, fillers) and the town named, the home town when none; no market of that service is null");
}

// --- coverage: the switch costs come from the cost helpers --------------------------------------------------------------
const KEYWORDS = [
  { query: "ppf naples", tier: "money" as const, location: "Naples, Florida" },
  { query: "ceramic coating naples", tier: "money" as const, location: "Naples, Florida" },
  { query: "window tint naples", tier: "supporting" as const, location: "Naples, Florida" },
];
const SFSC_PROJECT = { id: "sfsc", name: "SFSC", domain: "sfsc.example", names: ["SFSC"], cities: ["Naples"], homePoint: null, rankSchedule: { cadence: "daily" as const, depth: 20 }, mapsSchedule: null, mapGrid: null, aiTracking: { on: false }, keywordVolumes: null };
{
  const rows = coverageRows({
    project: SFSC_PROJECT,
    keywords: KEYWORDS,
    aiPrompts: [],
    organic: { read: 3, lastAt: NOW },
    maps: { read: 0, lastAt: null },
    grid: { read: 0, lastAt: null },
    ai: { answers: 54, cycles: 1, lastAt: NOW - 6 * DAY, aoAnswers: 9, aoLastAt: NOW - 6 * DAY },
    volumes: { read: 0, lastAt: null },
  });
  const by = Object.fromEntries(rows.map((r) => [r.place, r]));
  assert.deepEqual(rows.map((r) => r.place), ["organic", "mapPack", "grid", "ai", "aiKeyword", "aiOverview", "demand"]);
  assert.equal(by.organic.state, "measured");
  assert.equal(by.organic.switch, null, "already on: no switch");
  assert.equal(by.organic.costPerMonthUsd, null);
  assert.equal(by.mapPack.state, "off");
  assert.equal(by.grid.state, "off");
  assert.equal(by.ai.state, "partial", "tracking off with one cycle stored: partial");
  assert.match(by.ai.note, /one reading/);
  assert.equal(by.aiOverview.state, "partial");
  assert.equal(by.demand.state, "off");
  for (const p of ["mapPack", "grid", "ai", "demand"]) {
    assert.ok((by[p].costPerMonthUsd ?? 0) > 0, `${p}: the cost to switch on comes from the cost helper`);
    assert.ok(by[p].switch?.tool, `${p}: names the tool`);
  }
  assert.ok(switchOnTotalUsd(rows) > 0);
  const onRows = coverageRows({ project: { ...SFSC_PROJECT, mapsSchedule: { on: true }, mapGrid: { weekly: ["ppf naples"] }, aiTracking: { on: true, keywords: true }, keywordVolumes: { on: true } }, keywords: KEYWORDS, aiPrompts: [], organic: { read: 3, lastAt: NOW }, maps: { read: 3, lastAt: NOW }, grid: { read: 1, lastAt: NOW }, ai: { answers: 90, cycles: 3, lastAt: NOW, aoAnswers: 10, aoLastAt: NOW }, aiKeyword: { answers: 40, paid: 30, overviews: 10, cycles: 3, lastAt: NOW }, volumes: { read: 3, lastAt: NOW } });
  assert.ok(onRows.every((r) => r.state === "measured" && r.costPerMonthUsd == null), "everything on and read: measured, nothing to switch");
  ok("coverage: map pack, grid and demand off with their cost and tool; AI one reading is partial; everything on is measured");
}

// --- entities: one competitor across the places --------------------------------------------------------------------------
const item = (type: string, rankGroup: number, domain: string, extra: object = {}) => ({ type, rankGroup, domain, title: domain, ...extra });
const check = (id: string, keyword: string, items: any[], depth = 20) => ({ id, keyword, location: "Naples,Florida,United States", checkedAt: NOW - 6 * 3_600_000, depth, from: "Naples, Florida", items });
const run = (id: string, promptId: string, platform: any, mentioned: boolean, named: { name: string; who: string | null }[] = [], extra: Partial<RunRow> = {}): RunRow => ({ id, promptId, platform, sample: 1, at: NOW - 6 * DAY, cycleAt: NOW - 6 * DAY, kind: "cycle", mentioned, rank: mentioned ? 1 : null, cited: false, citedUrls: [], competitors: [], sources: [], named, ...extra });
{
  const marketOfKeyword = { "ppf naples": "ppf|naples", "ceramic coating naples": "ceramic coating|naples" };
  const organic = [
    check("o1", "ppf naples", [item("organic", 1, "xpel-naples.example"), item("organic", 2, "yelp.com"), item("organic", 4, "sfsc.example")]),
    check("o2", "ceramic coating naples", [item("organic", 1, "xpel-naples.example"), item("organic", 2, "sfsc.example")]),
  ];
  const aiRuns: RunRow[] = [
    ...Array.from({ length: 9 }, (_, i) => run(`a${i}`, "p1", "chatgpt", false, i < 7 ? [{ name: "Ceramic Pro Naples", who: "ceramicpronaples.com" }] : [{ name: "Someone Else", who: null }])),
    run("ao1", "p1", "ai_overview", false, [{ name: "XPEL Naples", who: "xpel-naples.example" }]),
  ];
  const { competitors, chosenCheck } = buildEntities({
    marketOfKeyword,
    organic,
    maps: [],
    grid: [],
    aiRuns,
    ownDomain: "sfsc.example",
    ownNames: ["SFSC"],
    chosenByMarket: { "ppf|naples": ["ppfnaples.com", "ceramicpronaples.com"] },
    chosenAll: ["ppfnaples.com", "ceramicpronaples.com"],
    refDomains: { "xpel-naples.example": 48 },
    rosterKey,
  });
  const x = competitors.find((c) => c.entityId === "xpel-naples.example")!;
  assert.equal(x.places.organic?.markets, 2);
  assert.equal(x.places.organic?.best, 1);
  assert.equal(x.strengths.refDomains, 48);
  assert.equal(x.ranks.aiOverview, true, "named in the AI Overview");
  assert.equal(x.ranks.ai, false);
  assert.equal(x.chosen, false);
  const cp = competitors.find((c) => c.entityId === "ceramicpronaples.com")!;
  assert.equal(cp.chosen, true);
  assert.deepEqual(cp.places.ai, { named: 7, of: 9 }, "named in 7 of the 9 answers read");
  assert.equal(cp.ranks.organic, false, "chosen, an AI favourite, and not in the Google top 10: ranks are per place");
  assert.equal(cp.ranks.ai, true);
  const pf = competitors.find((c) => c.entityId === "ppfnaples.com")!;
  assert.ok(pf.chosen && Object.values(pf.ranks).every((v) => !v), "a chosen competitor that ranks nowhere is still listed");
  assert.ok(!competitors.some((c) => c.domains.includes("yelp.com")), "directories are left out");
  assert.ok(!competitors.some((c) => c.domains.includes("sfsc.example")), "the client is not its own competitor");
  const cc = chosenCheck.find((c) => c.market === "ppf|naples")!;
  assert.deepEqual(cc.notRanking.sort(), ["ceramicpronaples.com", "ppfnaples.com"]);
  assert.deepEqual(cc.suggested, ["xpel-naples.example"], "the domain that does rank, one click to accept");
  ok("entities: one row per competitor across the places; chosen ones that rank nowhere are flagged; the one that does rank is suggested; directories out");
}

// --- moves: an estimate until five measured changes; never a disavow -----------------------------------------------------
{
  assert.equal(gainOf("internal-links", 2, []).basis, "estimate");
  assert.match(gainOf("internal-links", 2, []).note, /estimate/);
  assert.equal(gainOf("internal-links", 2, [{ label: "Internal links", kinds: ["internal-links"], measured: 4, gains: 4 }]).basis, "estimate", "4 measured is not enough");
  const ev = gainOf("internal-links", 2, [{ label: "Internal links", kinds: ["internal-links"], measured: 5, gains: 4 }]);
  assert.equal(ev.basis, "evidence", "5 measured changes of the kind: RankLens's own evidence");
  assert.equal(ev.value, 0.48, "0.8 of changes gained × 0.3 × 2 markets");
  const m = (id: string, o: Partial<Record<Place, Cell>>): Market => ({ id, service: id.split("|")[0], area: "Naples", tier: "money", keywords: [id], targetPage: `https://s.example/${id.split("|")[0]}`, demand: null, cells: { organic: offCell(), mapPack: offCell(), grid: offCell(), ai: offCell(), aiOverview: offCell(), ...o }, ahead: [], status: "lost" });
  const lost = organicCell({ position: null, depth: 20, checkedAt: NOW, place: "Naples", proof });
  const markets = [m("ppf|naples", { organic: lost, mapPack: hardToWin(mapPackCell({ position: 9, depth: 20, checkedAt: NOW, place: "Naples", proof }), 40) }), m("tint|naples", { organic: lost })];
  const coverage = coverageRows({ project: SFSC_PROJECT, keywords: KEYWORDS, aiPrompts: [], organic: { read: 3, lastAt: NOW }, maps: { read: 0, lastAt: null }, grid: { read: 0, lastAt: null }, ai: { answers: 0, cycles: 0, lastAt: null, aoAnswers: 0, aoLastAt: null }, volumes: { read: 0, lastAt: null } });
  const causes = buildCauses({
    markets,
    coverage,
    issues: [
      { id: "lm|sfsc|redirect-chain", title: "Internal links point to a redirect", category: "technical", severity: "high", status: "open", sourceTool: "linkmap", evidence: "34 pages", count: 34, pages: [{ url: "https://s.example/blog/a", target: "https://s.example/ppf" }, { url: "https://s.example/blog/b", target: null }] },
      { id: "lm|sfsc|missing-slash", title: 'Link to your own site is missing a "/" after the domain', category: "technical", severity: "medium", status: "open", sourceTool: "linkmap", count: 8, pages: [{ url: "https://s.example/ppf", target: null }] },
      { id: "lm|sfsc|dup-title", title: "Duplicate title tag: 9 pages", category: "on-page", severity: "high", status: "open", sourceTool: "linkmap", count: 9, pages: [{ url: "https://s.example/blog/category/x", target: null }] },
      { id: "lm|sfsc|meta", title: "Missing meta description: 2 pages", category: "on-page", severity: "low", status: "open", sourceTool: "linkmap", count: 2, pages: [{ url: "https://s.example/blog/category/y", target: null }] },
      { id: "iss|x", title: "Disavow the spammy domains", category: "links", severity: "high", status: "open", sourceTool: "manual" },
    ],
    cannibalisation: [{ keyword: "ppf naples", pages: [], marketId: "ppf|naples", evidence: "/ppf and /paint-protection-film both rank", issueId: "iss|c" }],
    aiSources: null,
    backlinkGap: { title: "Fewer linking domains than the median competitor", evidence: "12 behind", marketIds: ["ppf|naples"] },
    gbpGap: null,
  });
  const redirect = causes.find((c) => c.issueId === "lm|sfsc|redirect-chain")!;
  assert.deepEqual(redirect.markets, ["ppf|naples"], "a LinkMap finding names the market whose target page a page links to");
  assert.deepEqual(redirect.pages, { total: 34, onTargets: 1 });
  assert.equal(redirect.scope, "markets");
  assert.deepEqual(causes.find((c) => c.issueId === "lm|sfsc|missing-slash")!.markets, ["ppf|naples"], "...and the one whose target page it is on");
  const dup = causes.find((c) => c.issueId === "lm|sfsc|dup-title")!;
  assert.deepEqual(dup.markets, [], "category pages are no market's page");
  assert.equal(dup.scope, "site");
  assert.ok(causes.some((c) => c.source === "cannibalisation" && c.markets[0] === "ppf|naples"));
  assert.ok(causes.some((c) => c.source === "coverage" && c.place === "mapPack"), "a place that is not measured is a cause");
  const moves = buildMoves({ markets, coverage, causes: causes.filter((c) => !/disavow/i.test(c.title)), playbook: [], citationUnitUsd: null });
  assert.ok(moves.length > 0);
  assert.ok(moves.every((x) => x.gain.basis === "estimate"), "no playbook evidence: every gain is an estimate");
  assert.ok(!moves.some((x) => /disavow/i.test(`${x.title} ${x.why}`)), "never a disavow");
  {
    // Ranked moves first, best gain per hour first; switching a place on comes after them.
    const ranked = moves.filter((m) => m.action.kind !== "switchOn");
    for (let i = 1; i < ranked.length; i++) assert.ok(ranked[i - 1].score >= ranked[i].score, "ranked by gain per hour, best first");
    const firstSwitch = moves.findIndex((m) => m.action.kind === "switchOn");
    if (firstSwitch >= 0) assert.ok(moves.slice(firstSwitch).every((m) => m.action.kind === "switchOn"), "switch-ons come after the ranked moves");
  }
  const sw = moves.find((x) => x.id === "move-switch-mapPack")!;
  assert.equal(sw.costUsd, coverage.find((c) => c.place === "mapPack")!.costPerMonthUsd, "the switch's cost is the cost helper's");
  assert.equal(sw.action.kind, "switchOn");
  assert.equal(sw.gain.note, "coverage, not a ranking gain");
  const links = moves.find((x) => x.id === "move-fix-internal-links")!;
  assert.match(links.title, /Fix internal links \(2 findings\)/, "the links to redirects and the missing '/' are ONE move");
  assert.deepEqual(links.markets, ["ppf|naples"]);
  assert.equal(links.costUsd, null);
  assert.match(links.costNote!, /unpriced: web team hours/, "no hourly rate: priced in hours, never $0");
  assert.ok(links.hours! > 0);
  const small = moves.find((x) => x.id === "move-small-fixes")!;
  assert.equal(small.group, "small");
  assert.deepEqual(small.items!.sort(), ["Duplicate title tag: 9 pages", "Missing meta description: 2 pages"], "site-wide fixes that touch no market's page are one bundle");
  assert.ok(links.score > small.score, "a fix on a market's page outranks a bundle of category-page fixes");
  assert.ok(moves.indexOf(links) < moves.indexOf(small));
  const rated = buildMoves({ markets, coverage, causes, playbook: [], citationUnitUsd: null, webTeamHourlyUsd: 80 }).find((x) => x.id === "move-fix-internal-links")!;
  assert.equal(rated.costUsd, rated.hours! * 80, "with the web team's rate, the cost is hours × rate");
  assert.match(rated.costNote!, /at \$80\/h/);
  const asMoves = buildMoves({ markets, coverage, causes: [{ id: "cause-d", place: "organic", markets: ["ppf|naples"], title: "Disavow bad links", evidence: "x", source: "backlinkGap" }], playbook: [], citationUnitUsd: null });
  assert.ok(!asMoves.some((x) => /disavow/i.test(x.title)), "even a cause that reads like a disavow never becomes a move");
  const planned = buildMoves({ markets, coverage, causes, playbook: [], citationUnitUsd: null, plannedIssueIds: new Set(["lm|sfsc|redirect-chain", "lm|sfsc|missing-slash"]) });
  assert.ok(!planned.some((x) => x.id === "move-fix-internal-links"), "issues already in the work plan are not a new move");
  const hard = buildMoves({ markets: [m("far|estero", { mapPack: hardToWin(mapPackCell({ position: 9, depth: 20, checkedAt: NOW, place: "Estero", proof }), 40) })], coverage, causes: [{ id: "cause-gbp", place: "mapPack", markets: ["far|estero"], title: "GBP gap", evidence: "x", source: "gbpGap" }], playbook: [], citationUnitUsd: null });
  assert.ok(!hard.some((x) => x.id === "move-cause-gbp"), "a hard-to-win cell is left out of Next moves");
  ok("moves: estimate until 5 measured changes then evidence; ranked by gain per cost; unpriced says why; hard-to-win left out; already planned left out; never a disavow");
}

// --- the assembled overview on SFSC's real state ------------------------------------------------------------------------
{
  const tracked = [
    { query: "ppf naples", tier: "money" as const, location: "Naples, Florida", pageUrl: "https://sfsc.example/ppf", competitors: [{ domain: "ppfnaples.com", chosenBy: "user" as const, since: 1 }, { domain: "ceramicpronaples.com", chosenBy: "user" as const, since: 1 }] },
    { query: "ceramic coating naples", tier: "money" as const, location: "Naples, Florida", pageUrl: "https://sfsc.example/ceramic-coating" },
  ];
  const prompts = [
    { id: "p1", text: "best ppf in naples", kind: "commercial" as const, keyword: "ppf naples", starred: false, active: true, createdAt: 1 },
    { id: "p2", text: "Who are the best ceramic coating shops in Naples, FL?", kind: "commercial" as const, starred: false, active: true, createdAt: 1 },
  ];
  const aiRuns: RunRow[] = [
    ...Array.from({ length: 3 }, (_, i) => run(`x${i}`, "p1", "chatgpt", false, [{ name: "Ceramic Pro Naples", who: "ceramicpronaples.com" }])),
    ...Array.from({ length: 3 }, (_, i) => run(`y${i}`, "p2", "chatgpt", i === 0, [{ name: "Ceramic Pro Naples", who: "ceramicpronaples.com" }])),
  ];
  const base = {
    now: NOW,
    project: SFSC_PROJECT,
    keywords: tracked,
    aiPrompts: prompts,
    organic: [
      check("o1", "ppf naples", [item("organic", 1, "xpel-naples.example"), item("organic", 4, "sfsc.example")]),
      check("o2", "ceramic coating naples", [item("organic", 2, "sfsc.example")]),
    ],
    maps: [],
    grid: [],
    aiRuns,
    volumes: [],
    distanceMiles: {},
    issues: [],
    cannibalisation: [],
    aiSources: { runs: 6, clientCitedRuns: 0, uncited: [{ domain: "yelp.com", citations: 4 }] },
    backlinkGap: null,
    gbpGap: null,
    refDomains: {},
    playbook: [],
    citationUnitUsd: null,
    history: { organic: [{ keyword: "ppf naples", at: NOW - 12 * DAY, position: 6 }, { keyword: "ppf naples", at: NOW - DAY, position: 4 }], maps: [], grid: [] },
    changes: [{ at: NOW - 8 * DAY, kind: "title", title: "PPF page title rewritten", ref: "w1", keywords: ["ppf naples"] }, { at: NOW - 3 * DAY, kind: "other", title: "Sitewide note", ref: null }],
    volumesAt: null,
    gridAt: null,
  };
  const o = buildOverview(base);
  assert.deepEqual(o.markets.map((m) => m.id).sort(), ["ceramic coating|naples", "ppf|naples"]);
  const ppf = o.markets.find((m) => m.id === "ppf|naples")!;
  assert.equal(ppf.cells.organic.state, "close");
  assert.equal(ppf.cells.organic.label, "#4");
  assert.equal(ppf.cells.organic.place, "Naples, Florida", "the cell says where the check was made from");
  assert.equal(ppf.cells.mapPack.state, "off", "map pack off: 'off', never 0");
  // A keyword tracked on both devices is checked on both, the phone's pass last: the Market cell reads the computer's position (as SERP Tracker does).
  {
    const both = buildOverview({
      ...base,
      organic: [
        { ...check("d1", "ppf naples", [item("organic", 2, "sfsc.example")]), device: "desktop" },
        { ...check("m1", "ppf naples", [item("organic", 7, "sfsc.example")]), device: "mobile", checkedAt: NOW - 3_600_000 },
        { ...check("m2", "ceramic coating naples", [item("organic", 9, "sfsc.example")]), device: "mobile" },
      ],
    });
    assert.equal(both.markets.find((m) => m.id === "ppf|naples")!.cells.organic.label, "#2", "the computer's #2, not the phone's newer #7");
    assert.equal(both.markets.find((m) => m.id === "ceramic coating|naples")!.cells.organic.label, "#9", "a keyword with only a phone check reads the phone's");
  }
  assert.equal(ppf.cells.grid.state, "off");
  assert.equal(ppf.cells.mapPack.value, null);
  assert.equal(ppf.cells.ai.state, "losing");
  assert.equal(ppf.cells.ai.label, "named in 0 of 3 answers");
  assert.equal(ppf.cells.aiOverview.state, "off");
  assert.equal(ppf.status, "close", "organic is close, AI is losing: nothing wins but one is close");
  assert.ok(ppf.ahead.some((a) => a.entityId === "xpel-naples.example" && a.place === "organic"));
  assert.ok(ppf.ahead.some((a) => a.entityId === "ceramicpronaples.com" && a.place === "ai"));
  const cc = o.markets.find((m) => m.id === "ceramic coating|naples")!;
  assert.equal(cc.cells.organic.state, "win");
  assert.equal(cc.cells.ai.label, "named in 1 of 3 answers");
  assert.equal(cc.status, "won", "organic wins; AI (1 of 3 = 33%) is close: one win of two measured is half");
  assert.equal(o.coverage.find((c) => c.place === "mapPack")!.state, "off");
  assert.equal(o.coverage.find((c) => c.place === "ai")!.state, "partial");
  assert.ok(o.notes.some((n) => /every market weighs the same/.test(n)), "no volumes: the page says so");
  assert.ok(o.notes.some((n) => /pin is not confirmed/.test(n)));
  assert.match(o.checkedFrom, /Naples, Florida/);
  const ceramic = o.competitors.find((c) => c.entityId === "ceramicpronaples.com")!;
  assert.equal(ceramic.ranks.organic, false);
  assert.equal(ceramic.ranks.ai, true);
  assert.ok(o.chosenCheck.some((c) => c.market === "ppf|naples" && c.notRanking.includes("ppfnaples.com")));
  assert.ok(o.causes.some((c) => c.source === "aiSources" && /0 of 6/.test(c.evidence)), "AI never cites the client: the cause says 0 of 6 answers");
  assert.ok(o.moves.every((m) => m.gain.basis === "estimate"));
  {
    // Ranked moves first, best gain per hour first; switching a place on comes after them.
    const ranked = o.moves.filter((m) => m.action.kind !== "switchOn");
    for (let i = 1; i < ranked.length; i++) assert.ok(ranked[i - 1].score >= ranked[i].score, "ranked by gain per hour, best first");
    const firstSwitch = o.moves.findIndex((m) => m.action.kind === "switchOn");
    if (firstSwitch >= 0) assert.ok(o.moves.slice(firstSwitch).every((m) => m.action.kind === "switchOn"), "switch-ons come after the ranked moves");
  }
  const tl = o.timeline.markets["ppf|naples"];
  assert.equal(tl.series.organic?.length, 2);
  assert.ok(tl.series.organic![1].value > tl.series.organic![0].value, "#6 → #4 reads as a higher share of #1's clicks");
  assert.deepEqual(tl.changes.map((c) => c.title), ["PPF page title rewritten", "Sitewide note"], "a keyword's change and a sitewide one");
  assert.deepEqual(o.timeline.markets["ceramic coating|naples"].changes.map((c) => c.title), ["Sitewide note"], "a change on another keyword is not on this market");
  // Where it was checked from: the label, never an object; the pin is the shop's only when the checks say so.
  const city = { kind: "city-center", label: "Naples (city center)" };
  const fromCity = buildOverview({ ...base, organic: base.organic.map((c) => ({ ...c, from: city as any, fromKind: city.kind })) });
  assert.equal(fromCity.checkedFrom, "Naples (city center); the shop's pin is not confirmed", "SFSC's checks run from the Naples city centre");
  assert.equal(fromCity.markets.find((m) => m.id === "ppf|naples")!.cells.organic.place, "Naples (city center)");
  assert.ok(!/object/.test(fromCity.checkedFrom));
  const fromPin = buildOverview({ ...base, organic: base.organic.map((c) => ({ ...c, from: "Naples (the shop)", fromKind: "home" })) });
  assert.equal(fromPin.checkedFrom, "Naples (the shop), the shop's confirmed pin");
  assert.ok(!fromPin.notes.some((n) => /pin is not confirmed/.test(n)));
  // The fleet: this week's change.
  const before = statusMap(buildOverview({ ...base, organic: [check("o1", "ppf naples", [item("organic", 1, "xpel-naples.example")]), check("o2", "ceramic coating naples", [item("organic", 6, "sfsc.example")])] }));
  assert.equal(before["ceramic coating|naples"], "close");
  const row = fleetRow(o, before);
  assert.equal(row.markets, 2);
  assert.equal(row.won, 1);
  const svc = row.services.find((s) => s.service === "Ceramic coating")!;
  assert.equal(svc.won, 1);
  assert.equal(svc.gainedThisWeek, 1, "ceramic Naples went from close to won this week");
  assert.equal(row.services.find((s) => s.service === "PPF")!.lostThisWeek, 0);
  assert.deepEqual(row.coverage, { measured: 1, partial: 1, off: 4 }, "organic measured; AI partial; map pack, grid, AI keyword and AI Overview off");
  ok("overview on SFSC's state: map pack and grid 'off' not 0, AI partial with its sample, chosen-but-not-ranking flagged per place, the AI-sources cause says 0 of 6, the fleet counts a market won this week");
}

console.log("market lib: all good");
