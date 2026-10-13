// Competitors by service (docs/MARKET-PLAN-2.md §1): the service × place footprint, who beats the client where (and "not measured" is never a
// win), the threat that sorts the lists, the chips, and the per-market readings entities.ts now keeps.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json node_modules/.bin/tsx test/competitor_map_check.ts
import assert from "node:assert/strict";
import { annotateCompetitors, buildCompetitorMap, footprintFor, readClient, serviceOfKeyword, tagText, type ClientReading } from "../src/lib/market/competitorMap";
import { buildEntities } from "../src/lib/market/entities";
import { rosterKey } from "../src/lib/rank/types";
import type { Cell, Competitor, MarketReading, Place } from "../src/lib/market/types";
import type { RunRow } from "../src/lib/ai/metrics";

const ok = (m: string) => console.log(`  ✓ ${m}`);
const NOW = Date.parse("2026-10-13T14:00:00Z");
const cell = (state: Cell["state"], label: string): Cell => ({ state, value: state === "off" ? null : 0.5, label, detail: null, checkedAt: null, place: null, proof: null });
const off = cell("off", "not measured");
const cells = (o: Partial<Record<Place, Cell>> = {}) => ({ organic: off, mapPack: off, grid: off, ai: off, aiOverview: off, ...o }) as Record<Place, Cell>;
const markets = [
  { id: "ppf|naples", service: "PPF", area: "Naples", keywords: ["ppf naples"], cells: cells({ organic: cell("close", "#4"), mapPack: cell("losing", "#5") }) },
  { id: "ppf|estero", service: "PPF", area: "Estero", keywords: ["ppf estero"], cells: cells({ organic: cell("win", "#2") }) },
  { id: "ceramic coating|naples", service: "Ceramic coating", area: "Naples", keywords: ["ceramic coating naples"], cells: cells({ organic: cell("win", "#2"), ai: cell("close", "named in 6 of 16 answers") }) },
];
const rival = (entityId: string, name: string, byMarket: Record<string, MarketReading>, extra: Partial<Competitor> = {}): Competitor => ({
  entityId,
  name,
  domains: [entityId],
  cids: [],
  places: { organic: null, mapPack: null, grid: null, ai: null },
  aiCited: null,
  strengths: { refDomains: 48, linkWeight: null, gbpCategories: ["Window tinting service"], gbpReviews: 120, gbpRating: 4.9 },
  chosen: false,
  ranks: { organic: true, mapPack: true, grid: true, ai: true, aiOverview: false } as Record<Place, boolean>,
  byMarket,
  ...extra,
});
const client: Record<string, ClientReading> = {
  "ppf|naples": { organic: 4, mapPack: 5, grid: 20 },
  "ppf|estero": { organic: 2 },
  "ceramic coating|naples": { organic: 2, ai: { hits: 6, of: 16 } },
};

// --- the footprint: service × place, who beats the client where ------------------------------------------------------------
{
  const x = rival(
    "xpel-naples.example",
    "XPEL Naples",
    {
      "ppf|naples": { organic: 1, mapPack: 2, grid: 41, page: "https://xpel-naples.example/ppf" },
      "ppf|estero": { organic: 3 },
      "ceramic coating|naples": { organic: 1, ai: { named: 4, of: 16 }, aiFrom: ["yelp.com"] },
    },
    { chosen: true },
  );
  const map = buildCompetitorMap({ markets, competitors: [x], client });
  assert.deepEqual(map.services.map((s) => s.service), ["PPF", "Ceramic coating"], "services in the order the markets come");
  const f = map.competitors[0];
  assert.equal(f.services.length, 2, "a competitor in two services shows in both");
  const ppf = f.services.find((s) => s.service === "PPF")!;
  assert.deepEqual(ppf.beats, ["organic", "mapPack", "grid"]);
  assert.equal(ppf.cells.organic?.markets, 2);
  assert.equal(ppf.cells.organic?.best, 1);
  assert.equal(ppf.cells.organic?.beatsIn, 1, "#1 beats the client's #4 in Naples, #3 does not beat its #2 in Estero");
  assert.equal(ppf.cells.organic?.compared, 2);
  assert.equal(ppf.cells.organic?.label, "#1 in 2 of 2 markets");
  assert.equal(ppf.cells.grid?.label, "top 3 at 41% of points in 1 of 2 markets");
  const cer = f.services.find((s) => s.service === "Ceramic coating")!;
  assert.deepEqual(cer.beats, ["organic"], "AI 4/16 does not beat the client's 6/16");
  assert.equal(cer.cells.ai?.label, "named in 4 of 16 answers");
  assert.equal(f.threat, 4, "service × place cells where it beats the client");
  assert.equal(f.beatsMarkets, 2, "PPF Naples and Ceramic coating Naples");
  assert.deepEqual(ppf.tags.map((t) => [t.group, t.text, t.beats]), [["google", "Google #1", true], ["map", "Map #2 · 41%", true]]);
  assert.equal(tagText(cer.tags.find((t) => t.group === "ai")!), "Ceramic coating · AI 4/16");
  assert.equal(cer.tags.find((t) => t.group === "ai")?.beats, false);
  assert.ok(ppf.why.lines.some((l) => l.includes("48 sites link to it")) && ppf.why.lines.some((l) => l.includes("xpel-naples.example/ppf")), "why: links and the page that ranks");
  assert.deepEqual(cer.why.aiFrom, ["yelp.com"]);
  assert.deepEqual(map.services[0].markets.map((m) => m.area), ["Naples", "Estero"]);
  assert.equal(map.services[0].client.organic?.state, "win", "the client's cell in a service is its best over the markets");
  ok("service × place footprint: a competitor in two services shows in both, beats are per market, threat counts the cells, chips and why are read");
}

// --- not measured is never a win; ordering ---------------------------------------------------------------------------------------
{
  const blind = buildCompetitorMap({ markets, competitors: [rival("a.example", "A", { "ppf|naples": { organic: 1 } })], client: { "ppf|naples": {} } });
  const c = blind.competitors[0].services[0].cells.organic!;
  assert.equal(c.beats, null, "the client is not measured on Google: nothing is said, never 'beats'");
  assert.equal(blind.competitors[0].threat, 0);
  const notFound = buildCompetitorMap({ markets, competitors: [rival("a.example", "A", { "ppf|naples": { organic: 9 } })], client: { "ppf|naples": { organic: null } } });
  assert.equal(notFound.competitors[0].services[0].cells.organic?.beats, true, "the client was measured and is not in the results: anyone present is ahead");
  const small = rival("small.example", "Small", { "ppf|naples": { organic: 8 } });
  const big = rival("big.example", "Big", { "ppf|naples": { organic: 1, mapPack: 1 }, "ppf|estero": { organic: 1 } });
  const both = buildCompetitorMap({ markets, competitors: [small, big], client });
  assert.deepEqual(both.competitors.map((c) => c.entityId), ["big.example", "small.example"], "the biggest threat first");
  assert.deepEqual(both.services[0].competitors, ["big.example", "small.example"]);
  const anno = annotateCompetitors([small, big], both);
  assert.deepEqual(anno.map((c) => c.entityId), ["big.example", "small.example"]);
  assert.equal(anno[0].threat, 2, "PPF organic and PPF map pack: two service × place cells");
  assert.deepEqual(anno[0].services, ["PPF"]);
  ok("not measured says nothing; measured-and-absent loses; lists sort by threat");
}

// --- lookups the lists use -----------------------------------------------------------------------------------------------------------
{
  const map = buildCompetitorMap({ markets, competitors: [rival("ceramicpronaples.com", "Ceramic Pro Naples", { "ceramic coating|naples": { ai: { named: 7, of: 9 } } }, { cids: ["123"] })], client });
  assert.equal(footprintFor(map, { domain: "https://www.ceramicpronaples.com/x" })?.entityId, "ceramicpronaples.com");
  assert.equal(footprintFor(map, { cid: "123" })?.entityId, "ceramicpronaples.com");
  assert.equal(footprintFor(map, { name: "Ceramic Pro Naples" })?.entityId, "ceramicpronaples.com", "a listing with no website is found by its name");
  assert.equal(footprintFor(map, { domain: "nobody.example" }), null);
  assert.equal(serviceOfKeyword(map, "Ceramic Coating  Naples", rosterKey)?.service, "Ceramic coating");
  assert.equal(serviceOfKeyword(map, "boat wash", rosterKey), null);
  ok("a business is found by domain, cid or name; a keyword finds its service");
}

// --- the client's own reading ---------------------------------------------------------------------------------------------------------
{
  const item = (type: string, rankGroup: number, domain: string, extra: object = {}) => ({ type, rankGroup, domain, title: domain, ...extra });
  const chk = (id: string, keyword: string, items: any[]) => ({ id, keyword, location: "Naples,Florida,United States", checkedAt: NOW, depth: 20, items });
  const run = (id: string, mentioned: boolean) => ({ id, promptId: "p1", platform: "chatgpt", sample: 1, at: NOW, cycleAt: NOW, kind: "cycle", mentioned, rank: null, cited: false, citedUrls: [], competitors: [], sources: [] }) as unknown as RunRow;
  const r = readClient(
    [
      { id: "m1", organic: [chk("o1", "ppf naples", [item("organic", 1, "x.example"), item("organic", 4, "sfsc.example")])], maps: [], grid: [], ai: [run("a1", true), run("a2", false)], aiKeyword: [], aiOverview: [] },
      { id: "m2", organic: [], maps: [], grid: [], ai: [], aiKeyword: [], aiOverview: [] },
    ],
    { own: "sfsc.example", names: ["SFSC"] },
  );
  assert.equal(r.m1.organic, 4);
  assert.equal(r.m1.mapPack, undefined, "no map check: not measured");
  assert.deepEqual(r.m1.ai, { hits: 1, of: 2 });
  assert.deepEqual(r.m2, {}, "a market with nothing read has nothing measured");
  ok("the client's reading: a place with no check is absent, never 0");
}

// --- entities keep the per-market readings, the page, the sources AI cites ----------------------------------------------------------
{
  const item = (type: string, rankGroup: number, domain: string, url?: string) => ({ type, rankGroup, domain, title: domain, url: url ?? `https://${domain}/` });
  const chk = (id: string, keyword: string, items: any[]) => ({ id, keyword, location: "Naples,Florida,United States", checkedAt: NOW, depth: 20, from: "Naples, Florida", items });
  const run = (id: string, promptId: string, named: { name: string; who: string | null }[], extra: Partial<RunRow> = {}): RunRow => ({ id, promptId, platform: "chatgpt", sample: 1, at: NOW, cycleAt: NOW, kind: "cycle", mentioned: false, rank: null, cited: false, citedUrls: [], competitors: [], sources: [{ domain: "yelp.com", rank: 1 }, { domain: "xpel-naples.example", rank: 2 }, { domain: "google.com", rank: 3 }], named, ...extra });
  const { competitors } = buildEntities({
    marketOfKeyword: { "ppf naples": "ppf|naples", "ceramic coating naples": "ceramic coating|naples" },
    organic: [chk("o1", "ppf naples", [item("organic", 1, "xpel-naples.example", "https://xpel-naples.example/ppf-naples")]), chk("o2", "ceramic coating naples", [item("organic", 3, "xpel-naples.example", "https://xpel-naples.example/ceramic")])],
    maps: [],
    grid: [],
    aiRuns: [run("a1", "p1", [{ name: "XPEL Naples", who: "xpel-naples.example" }]), run("a2", "p1", []), run("a3", "p2", [{ name: "XPEL Naples", who: "xpel-naples.example" }])],
    marketOfPrompt: new Map([["p1", "ppf|naples"], ["p2", "ceramic coating|naples"]]),
    aiKeywordRuns: [{ ...run("k1", "k", [{ name: "XPEL Naples", who: "xpel-naples.example" }]), keyword: "ppf naples" }, { ...run("k2", "k", []), keyword: "ppf naples" }],
    ownDomain: "sfsc.example",
    ownNames: ["SFSC"],
    chosenByMarket: {},
    chosenAll: [],
    refDomains: {},
    rosterKey,
  });
  const x = competitors.find((c) => c.entityId === "xpel-naples.example")!;
  assert.equal(x.byMarket?.["ppf|naples"]?.organic, 1);
  assert.equal(x.byMarket?.["ppf|naples"]?.page, "https://xpel-naples.example/ppf-naples");
  assert.deepEqual(x.byMarket?.["ppf|naples"]?.ai, { named: 1, of: 2 }, "named in 1 of the 2 answers read for that market");
  assert.deepEqual(x.byMarket?.["ceramic coating|naples"]?.ai, { named: 1, of: 1 });
  assert.deepEqual(x.byMarket?.["ppf|naples"]?.aiKeyword, { named: 1, of: 2 }, "the keyword typed as-is");
  assert.deepEqual(x.byMarket?.["ppf|naples"]?.aiFrom, ["yelp.com"], "its own site and Google's pages are not where AI finds it");
  assert.deepEqual(x.places.aiKeyword, { named: 1, of: 2 });
  assert.equal(x.ranks.aiKeyword, true);
  ok("entities keep per-market readings: position, ranking page, AI named of read, keyword AI, the sites AI cites");
}

console.log("competitor map: all good");
