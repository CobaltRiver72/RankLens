// The Market overview behind the routes (docs/MARKET-PLAN.md): the collector on a REAL market store (throwaway file) with a fake vault and a
// fake AI store, the app's GET /api/market/overview and /fleet, and LinkMap's GET /api/v1/clients/:id/market. SFSC's 13 Oct state: depth-20
// organic from Naples, the map pack, the grid and volumes off, AI tracking off with one cycle stored, two chosen competitors not in the top 10.
// Nothing here can spend: no spend ceiling, no provider, no key.
// Run: node test/market_overview_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { createMarketApi } from "../server/marketApi.mjs";
import { normalisePrefs } from "../src/lib/report/custom.ts";
import { createMarketOverview } from "../server/marketOverview.mjs";
import { createV1Market } from "../server/v1Market.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const DAY = 86_400_000;
const NOW = Date.parse("2026-10-13T14:00:00Z");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-market-overview-"));
const store = (await openMarketStore(path.join(dir, "m.sqlite"))).store;

const org = (id, keyword, at, items) => store.addCheck({ id, projectId: "sfsc", keyword, checkedAt: at, locationName: "Naples,Florida,United States", depth: 20, device: "desktop", checkedFrom: { kind: "city-center", label: "Naples (city center)" }, items }, "schedule");
const item = (rankGroup, domain) => ({ type: "organic", rankGroup, domain, url: `https://${domain}/`, title: domain });
// Today's checks and last week's (a week ago ceramic Naples was #6; now #2: it became won this week).
org("c-ppf-now", "ppf naples", NOW - 4 * 3_600_000, [item(1, "xpel-naples.example"), item(2, "yelp.com"), item(4, "sfsc.example")]);
org("c-cc-now", "ceramic coating naples", NOW - 4 * 3_600_000, [item(1, "xpel-naples.example"), item(2, "sfsc.example")]);
org("c-cc-old", "ceramic coating naples", NOW - 8 * DAY, [item(1, "xpel-naples.example"), item(6, "sfsc.example")]);
org("c-ppf-old", "ppf naples", NOW - 8 * DAY, [item(1, "xpel-naples.example"), item(7, "sfsc.example")]);

const project = { id: "sfsc", name: "SFSC", domain: "sfsc.example", cities: ["Naples"], rankSchedule: { cadence: "daily", depth: 20 }, aiTracking: { on: false }, aiPrompts: [
  { id: "p1", text: "best ppf in naples", kind: "commercial", keyword: "ppf naples", starred: false, active: true, createdAt: 1 },
  { id: "p2", text: "Who are the best ceramic coating shops in Naples?", kind: "commercial", starred: false, active: true, createdAt: 1 },
  { id: "p3", text: "is SFSC any good", kind: "brand", starred: false, active: true, createdAt: 1 },
] };
const tables = {
  project: [project, { id: "gone", name: "Trashed", domain: "t.example", trashedAt: 1 }],
  trackedKeyword: [
    { id: "sfsc|ppf naples", projectId: "sfsc", query: "ppf naples", status: "active", tier: "money", location: "Naples, Florida", pageUrl: "https://sfsc.example/ppf", competitors: [{ domain: "ppfnaples.com", chosenBy: "user", since: 1 }, { domain: "ceramicpronaples.com", chosenBy: "user", since: 1 }] },
    { id: "sfsc|ceramic coating naples", projectId: "sfsc", query: "ceramic coating naples", status: "active", tier: "money", location: "Naples, Florida", pageUrl: "https://sfsc.example/ceramic-coating" },
    { id: "sfsc|old", projectId: "sfsc", query: "old thing", status: "retired" },
  ],
  issue: [
    { id: "lm|sfsc|redirect-chain", projectId: "sfsc", title: "Redirect chains on internal links", category: "technical", severity: "high", status: "open", sourceTool: "linkmap", evidence: "3 chains", linkedWorkItemIds: [] },
    { id: "iss|sfsc|cannibal:ppf naples", projectId: "sfsc", title: "ppf naples is split", category: "content", severity: "medium", status: "open", sourceTool: "manual", evidence: "/ppf and /paint-protection-film both rank", linkedWorkItemIds: [] },
    { id: "iss|sfsc|done", projectId: "sfsc", title: "Fixed thing", category: "technical", severity: "low", status: "fixed", sourceTool: "manual", linkedWorkItemIds: [] },
  ],
  workItem: [],
  linkVendor: [{ id: "v1", status: "active", avgPrice: 40 }, { id: "v2", status: "active", minPrice: 20 }, { id: "v3", status: "rejected", avgPrice: 1 }],
};
const run = (id, promptId, platform, mentioned, named) => ({ id, promptId, platform, sample: 1, at: NOW - 6 * DAY, cycleAt: NOW - 6 * DAY, kind: "cycle", mentioned, rank: mentioned ? 2 : null, cited: false, citedUrls: [], competitors: [], sources: [{ domain: "yelp.com", rank: 1 }], named });
const aiRows = [
  ...Array.from({ length: 12 }, (_, i) => i).map((i) => run(`a${i}`, "p1", "chatgpt", false, [{ name: "Ceramic Pro Naples", who: "ceramicpronaples.com" }])),
  ...Array.from({ length: 12 }, (_, i) => i).map((i) => run(`b${i}`, "p2", "chatgpt", i < 4, [{ name: "Ceramic Pro Naples", who: "ceramicpronaples.com" }])),
  run("brand1", "p3", "chatgpt", true, []),
];
const aiStore = { rows: (_c, { from, to }) => aiRows.filter((r) => r.at >= from && r.at < to), measuredPrices: () => ({}) };
let calls = 0;
const mo = createMarketOverview({ store, reportPrefs: () => normalisePrefs({ settings: { device: "desktop", markets: "all" } }), ai: () => aiStore, readTables: async (names) => (calls++, Object.fromEntries(names.map((n) => [n, tables[n] ?? []]))), learn: async () => ({ playbook: async () => ({ rows: [] }), events: async () => ({ events: [{ id: "e1", day: "2026-10-05", source: "work", kind: "title", title: "PPF title rewritten", keywords: ["ppf naples"], ref: { workItemId: "w1" } }] }) }), now: () => NOW });

const sent = [];
const api = createMarketApi({ store, sendJson: (res, status, body) => (sent.push({ status, body }), undefined), overview: async () => mo, now: () => NOW });
const call = async (method, url) => {
  sent.length = 0;
  await api({ method, headers: {}, [Symbol.asyncIterator]: async function* () {} }, {}, new URL(`http://x${url}`));
  return sent[0];
};

// --- the app's overview -----------------------------------------------------------------------------------------------
{
  assert.equal((await call("GET", "/api/market/overview")).status, 400, "?client= is required");
  assert.equal((await call("GET", "/api/market/overview?client=nope")).status, 404, "no such client");
  assert.equal((await call("GET", "/api/market/overview?client=gone")).status, 404, "a trashed client is not read");
  const r = await call("GET", "/api/market/overview?client=sfsc");
  assert.equal(r.status, 200);
  const o = r.body;
  assert.equal(o.ok, true);
  assert.equal(o.client.id, "sfsc");
  assert.deepEqual(o.markets.map((m) => m.id).sort(), ["ceramic coating|naples", "ppf|naples"], "the retired keyword makes no market");
  const ppf = o.markets.find((m) => m.id === "ppf|naples");
  assert.equal(ppf.cells.organic.state, "close");
  assert.equal(ppf.cells.organic.label, "#4");
  assert.equal(ppf.cells.organic.proof.kind, "serp");
  assert.equal(ppf.cells.organic.proof.id, "c-ppf-now", "the proof is the newest check, not last week's");
  assert.equal(ppf.cells.organic.place, "Naples (city center)", "every cell says where its check was made from, in words");
  assert.equal(o.checkedFrom, "Naples (city center); the shop's pin is not confirmed", "checkedFrom is the label, never [object Object]");
  for (const place of ["mapPack", "grid", "aiOverview"]) {
    assert.equal(ppf.cells[place].state, "off", `${place} off`);
    assert.equal(ppf.cells[place].value, null, `${place}: not measured is never 0`);
  }
  assert.equal(ppf.cells.ai.label, "named in 0 of 12 answers", "brand checks are not counted");
  assert.equal(o.markets.find((m) => m.id === "ceramic coating|naples").cells.ai.label, "named in 4 of 12 answers", "a prompt with no keyword is mapped to its market by its text");
  assert.equal(o.markets.find((m) => m.id === "ppf|naples").service, "PPF");
  const cov = Object.fromEntries(o.coverage.map((c) => [c.place, c]));
  assert.equal(cov.organic.state, "measured");
  assert.equal(cov.mapPack.state, "off");
  assert.equal(cov.grid.state, "off");
  assert.equal(cov.ai.state, "partial", "AI off with one cycle stored");
  assert.equal(cov.demand.state, "off");
  assert.ok(cov.mapPack.costPerMonthUsd > 0 && cov.mapPack.switch.tool === "set_maps_schedule");
  const ceramic = o.competitors.find((c) => c.entityId === "ceramicpronaples.com");
  assert.equal(ceramic.chosen, true);
  assert.equal(ceramic.ranks.organic, false, "chosen and an AI favourite, but not in Google's top 10");
  assert.equal(ceramic.ranks.ai, true);
  assert.deepEqual(ceramic.places.ai, { named: 24, of: 24 });
  assert.ok(o.chosenCheck.some((c) => c.market === "ppf|naples" && c.notRanking.includes("ppfnaples.com") && c.suggested.includes("xpel-naples.example")));
  assert.ok(o.causes.some((c) => c.source === "linkmap" && c.issueId === "lm|sfsc|redirect-chain"), "LinkMap's finding reaches the market");
  assert.ok(o.causes.some((c) => c.source === "cannibalisation" && c.markets[0] === "ppf|naples"), "the cannibalisation issue reaches its market");
  assert.ok(o.causes.some((c) => c.source === "aiSources" && /0 of 24/.test(c.evidence)), "AI cites the client 0 of 6 times");
  assert.ok(!o.causes.some((c) => c.source === "issue" && /Fixed thing/.test(c.title)), "a fixed issue is not a cause");
  assert.ok(o.moves.length > 0 && o.moves.every((m) => m.gain.basis === "estimate"), "no measured changes: estimates");
  {
    // Ranked moves first, best gain per hour first; switching a place on comes after them.
    const ranked = o.moves.filter((m) => m.action.kind !== "switchOn");
    for (let i = 1; i < ranked.length; i++) assert.ok(ranked[i - 1].score >= ranked[i].score, "ranked by gain per hour, best first");
    const firstSwitch = o.moves.findIndex((m) => m.action.kind === "switchOn");
    if (firstSwitch >= 0) assert.ok(o.moves.slice(firstSwitch).every((m) => m.action.kind === "switchOn"), "switch-ons come after the ranked moves");
  }
  assert.ok(o.moves.every((m) => !/disavow/i.test(`${m.title} ${m.why}`)));
  assert.ok(o.timeline.markets["ppf|naples"].series.organic.length >= 2, "the timeline reads the stored checks");
  assert.ok(o.timeline.markets["ppf|naples"].changes.some((c) => c.title === "PPF title rewritten"));
  assert.ok(o.notes.some((n) => /every market weighs the same/.test(n)));
  const before = calls;
  await call("GET", "/api/market/overview?client=sfsc");
  assert.equal(calls, before, "a repeat within a minute is served from the cache");
  ok("GET /api/market/overview: off is off (never 0), proof is the newest check, brand checks left out, chosen-but-unranked per place, causes from LinkMap / cannibalisation / AI sources, moves are estimates, repeats are cached");
}

// --- the fleet ---------------------------------------------------------------------------------------------------------
{
  const r = await call("GET", "/api/market/fleet");
  assert.equal(r.status, 200);
  assert.equal(r.body.clients.length, 1, "a trashed client is left out");
  const row = r.body.clients[0];
  assert.equal(row.client.id, "sfsc");
  assert.equal(row.markets, 2);
  const cc = row.services.find((s) => s.service === "Ceramic coating");
  assert.equal(cc.won, 1);
  // A week ago only Google was measured here (the AI runs are newer), so the market was "unmeasured" then: no gain is claimed.
  // The gain itself is covered in market_lib_check.ts, where both weeks are measured.
  assert.equal(cc.gainedThisWeek, 0, "unmeasured a week ago: no gain claimed");
  assert.equal(row.coverage.off, 4);
  ok("GET /api/market/fleet: one row per client, read against the checks of a week ago; a market unmeasured then claims no gain");
}

// --- no overview on this server ------------------------------------------------------------------------------------------
{
  const bare = createMarketApi({ store, sendJson: (res, status, body) => (sent.push({ status, body }), undefined), overview: null });
  sent.length = 0;
  await bare({ method: "GET", headers: {}, [Symbol.asyncIterator]: async function* () {} }, {}, new URL("http://x/api/market/overview?client=sfsc"));
  assert.equal(sent[0].status, 503);
  ok("without the overview the route says 503, not a guess");
}

// --- LinkMap's read ------------------------------------------------------------------------------------------------------
{
  const out = [];
  const base = { projectOf: async (id) => ({ ...project, id }), passRateLimit: (fn) => fn(), envelope: (p) => ({ ok: true, schemaVersion: 1, client: { id: p.id, name: p.name, domain: p.domain }, asOf: new Date(NOW).toISOString() }) };
  const { routes: all } = createV1Market({ base, overview: async () => mo, sendJson: (res, status, body) => out.push({ status, body }) });
  // Two reads now: the overview and the competitor map (MARKET-PLAN-2 part 1).
  assert.equal(all.length, 2);
  const routes = [all.find((r) => r.path.exec("/api/v1/clients/sfsc/market"))];
  assert.equal(routes[0].scope, "read");
  const m = routes[0].path.exec("/api/v1/clients/sfsc/market");
  assert.ok(m && routes[0].path.exec("/api/v1/clients/sfsc/market/x") === null);
  await routes[0].handler({ res: {}, params: [m[1]] });
  assert.equal(out[0].status, 200);
  assert.equal(out[0].body.schemaVersion, 1);
  assert.equal(out[0].body.markets.length, 2, "the same shape as the app's");
  const dead = createV1Market({ base, overview: async () => null, sendJson: () => {} });
  await assert.rejects(() => dead.routes[0].handler({ res: {}, params: ["sfsc"] }), (e) => e.status === 503);
  ok("GET /api/v1/clients/:id/market: scope read, the app's shape, 503 when there is no store");
}

// --- a copy on disk (2026-10-22): a restart serves the last overview at once while the fresh one builds --------------------
{
  const cacheDir = path.join(dir, "overview-cache");
  const deps = { store, reportPrefs: () => normalisePrefs({ settings: { device: "desktop", markets: "all" } }), ai: () => aiStore, readTables: async (names) => Object.fromEntries(names.map((n) => [n, tables[n] ?? []])), learn: async () => ({ playbook: async () => ({ rows: [] }), events: async () => ({ events: [] }) }) };
  const first = createMarketOverview({ ...deps, cacheDir, now: () => NOW });
  const built = await first.overview("sfsc");
  for (let i = 0; i < 50 && !(fs.existsSync(cacheDir) && fs.readdirSync(cacheDir).some((x) => x.endsWith(".json"))); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(fs.readdirSync(cacheDir).some((x) => x.endsWith(".json")), "the overview is written to disk");
  assert.ok(fs.readdirSync(cacheDir).filter((x) => x.endsWith(".json")).every((x) => x.length === 69), "settings-aware cache filenames stay within filesystem limits");
  // A new server (after a restart) two hours later: the copy on disk is served at once, without waiting for a build.
  let reads = 0;
  const second = createMarketOverview({ ...deps, readTables: async (names) => (reads++, await new Promise((r) => setTimeout(r, 300)), Object.fromEntries(names.map((n) => [n, tables[n] ?? []]))), cacheDir, now: () => NOW + 2 * 3600_000 });
  const t0 = Date.now();
  const served = await second.overview("sfsc");
  assert.ok(Date.now() - t0 < 250, "served from the disk copy without waiting for the rebuild");
  assert.deepEqual(JSON.parse(JSON.stringify(served)), JSON.parse(JSON.stringify(built)), "the same overview comes back");
  // Past 12 hours the copy is too old: the caller waits for a fresh build.
  const third = createMarketOverview({ ...deps, cacheDir, now: () => NOW + 13 * 3600_000 });
  assert.ok(await third.overview("sfsc"), "an old copy is rebuilt");
  console.log("  ✓ the overview is kept on disk; a restart serves it at once (stale while it rebuilds, up to 12 h)");
}

store.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log("market overview: all good");
