// The safety lock on every paid route (security audit 2026-10-27, finished 2026-11-03): from Claude's MCP (x-ranklens-source: claude-mcp) a paid route does not
// spend on a bare confirm. Its dry run carries a QUOTE (the price the route works out itself, and a signed confirmToken); the paid call must send the token
// back; the server refuses a missing, foreign, other-parameter, expired or forged token and a price that grew since the quote; and a person in the app is
// not gated. This table drives EVERY gated route through that: map grid, GBP reads and extras, nearby shops, find listing, volumes, screenshots, difficulty,
// competitor and own backlink pulls (DataForSEO, Ahrefs, Semrush, Mangools), the AI runs (prompts, keywords, pilot, discovery), and the research pulls.
// Throwaway fakes only: every spending call (spend guard, provider, scheduler) bumps ONE counter, and a refusal must leave it exactly where it was.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/paid_gate_routes.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createPaidConfirm } from "../server/paidConfirm.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { createMarketApi } from "../server/marketApi.mjs";
import { createAiApi } from "../server/aiApi.mjs";
import { createGbpExtrasApi } from "../server/gbpExtrasApi.mjs";
import { createResearchApi } from "../server/researchApi.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-paidgate-"));

// ---- nothing real can be reached ---------------------------------------------------------------------------------------------------------
let touched = 0; // every spending call anywhere: the spend guard, a provider, the scheduler, a network fetch
const realFetch = globalThis.fetch;
// (a GET is a free read, like Mangools' rows-left counter; a POST is what buys)
const fakeFetch = async (_u, init) => (init?.method === "POST" && touched++, new Response("{}", { status: 500 }));
globalThis.fetch = fakeFetch;
Object.assign(process.env, { DATAFORSEO_LOGIN: "stand-in", DATAFORSEO_PASSWORD: "stand-in", AHREFS_API_KEY: "stand-in", SEMRUSH_API_KEY: "stand-in", MANGOOLS_API_KEY: "stand-in" });

// ---- the fakes, with prices a case can make grow ------------------------------------------------------------------------------------------
const S = { gbp: 0.5, shot: 0.004, picks: 2, grid: 0.1, area: 0.066, vol: 0.18, kw: 0.3, mentions: 0.62, pilot: 0.19, gbpx: 0.4, gbpxMonthly: 0.2, resUnits: 700, authUnits: 900 };
const spend = { async reserve() { touched++; return { ok: false, reason: "the fake ceiling" }; }, async record() {} };

let clock = 1_800_000_000_000;
const paid = createPaidConfirm({ secret: "p".repeat(64), now: () => clock });

const P = (id) => ({ id, name: `Client ${id}`, client: `https://${id}.invalid/`, homePoint: { lat: 26.1, lng: -81.8, source: "gbp", confirmedAt: 1 }, gbpTracking: { on: true }, areaShops: { on: true }, keywordVolumes: { on: true }, reportShots: { on: true, max: 3 }, aiTracking: { on: true, keywords: true, mentions: true }, aiPrompts: [{ id: "p1", text: "best ceramic coating naples", kind: "commercial", active: true }] });
const projects = { a: P("a"), b: P("b") };

const store = (await openMarketStore(path.join(dir, "m.sqlite"))).store;
const sent = [];
const sendJson = (res, status, body) => void sent.push({ status, body });
const resFake = {};

const market = createMarketApi({
  store,
  sendJson,
  spend,
  paid,
  now: () => clock,
  readProject: async (id) => projects[id] ?? null,
  readTables: async () => ({ trackedKeyword: [], project: Object.values(projects) }),
  mapsLive: Object.assign(async () => (touched++, [{ error: "fake" }]), { available: () => true }),
  gbp: {
    plan: () => ({ runUsd: S.gbp, businesses: [{}, {}], due: { profile: [1], reviews: [1], posts: [] } }),
    run: async (_t, run) => void (touched++, (run.gbp = { clients: 1 })),
  },
  shots: {
    plan: () => ({ existing: null, reason: null, costUsd: S.shot }),
    candidates: () => Array.from({ length: S.picks }, (_, i) => ({ keyword: `kw${i}`, checkId: `c${i}`, checkedAt: 1, tier: "money", hasShot: false })),
    shoot: async () => (touched++, { ok: true, shot: {} }),
    run: async () => void touched++,
  },
  grid: {
    plan: (_p, kws) => ({ ok: true, keywords: kws, cfg: { size: 7, spacingMiles: 1, zoom: 12 }, cost: { points: 49, checks: 49 * Math.max(1, kws.length), usd: S.grid, perKeywordUsd: S.grid } }),
    start: async () => (touched++, { started: [{ keyword: "x" }], costUsd: S.grid, cfg: {}, cost: {} }),
  },
  area: {
    plan: async () => ({ cfg: { on: true, radiusKm: 25 }, blocked: null, costMaxUsd: S.area, categories: { names: ["Car detailer"] }, lastPullAt: null }),
    pull: async () => (touched++, { ok: true, found: 1 }),
  },
  volumes: {
    plan: async () => ({ cfg: { on: true }, places: [{ place: "Naples, FL", keywords: [1] }], cost: { places: 1, keywords: 1, tasks: 1, usd: 0.06, worstUsd: S.vol }, pending: 0 }),
    post: async () => (touched++, { ok: true, posted: 1 }),
  },
  pullDeps: { env: process.env, fetchImpl: fakeFetch },
});

const ai = createAiApi({
  store: { measuredPrices: () => ({}), rows: () => [], spent: () => 0 },
  vault: { read: async () => ({ tables: { project: Object.values(projects), trackedKeyword: [] } }) },
  sendJson,
  paid,
  now: () => clock,
  scheduler: {
    keywordsPreview: async () => ({ cost: { cycleRuns: 4, cycleUsd: S.kw, estimate: false }, needsPilot: false, platforms: ["chatgpt"], keywords: 2 }),
    keywordsNow: async () => (touched++, { posted: 1 }),
    mentionsPreview: async () => ({ requests: 6, maxUsd: S.mentions, domain: "a.invalid", topics: [], on: true }),
    mentionsNow: async () => (touched++, { pulled: 1 }),
    pilot: async ({ confirm }) => (confirm && touched++, { platforms: ["claude", "perplexity"], calls: 10, estimateUsd: S.pilot, dryRun: !confirm, ...(confirm ? { run: { posted: 10 } } : {}) }),
    runNow: async () => (touched++, { posted: 1 }),
    preview: async () => ({}),
    tick: async () => (touched++, {}),
  },
});

const gbpx = createGbpExtrasApi({
  xstore: {},
  sendJson,
  paid,
  now: () => clock,
  waitMs: 200,
  readProject: async (id) => projects[id] ?? null,
  extras: {
    plan: async (_p, feature) => ({ feature, usd: S.gbpx, monthlyUsd: S.gbpxMonthly, businesses: 3, reading: 3, keyOnServer: true, blocked: null }),
    pull: async (_p, feature, o) => (o.confirm ? (touched++, { ok: true, reads: [{ ok: true }], spentUsd: S.gbpx }) : { ok: true, dryRun: true, wrote: false, feature, usd: S.gbpx, businesses: 3, reading: 3 }),
    setSwitch: async (_p, feature, { on, confirm }) => (on && confirm ? (touched++, { ok: true, wrote: true, switch: { on: true } }) : { ok: true, dryRun: !!on, wrote: !on, feature, monthlyUsd: S.gbpxMonthly, label: feature, businesses: 3 }),
  },
});

const research = createResearchApi({
  store: {},
  sendJson,
  paid,
  now: () => clock,
  waitMs: 200,
  research: {
    plan: async (o) => ({ feature: o.feature, targets: [{ domain: "rival.example", action: "read" }], estimate: o.source === "ahrefs" ? { ahrefsUnits: S.resUnits, label: "units" } : { dataforseoUsd: 0.02, label: "$" }, keyOnServer: true }),
    pull: async (o) => (o.confirm ? (touched++, { ok: true, reads: [{ ok: true }], spent: {} }) : { ok: true, dryRun: true, wrote: false, feature: o.feature }),
    setAuthoritySwitch: async (o) => (o.on && o.confirm ? (touched++, { ok: true, wrote: true, switch: { on: true } }) : { ok: true, dryRun: !!o.on, wrote: false, source: o.source ?? "ahrefs", domains: 3, monthly: { ahrefsUnits: S.authUnits, label: "units" }, keyOnServer: true, switch: { on: false } }),
  },
});

// ---- a call ---------------------------------------------------------------------------------------------------------------------------------
const APIS = { market, ai: ai.handle, gbpx, research };
async function call(api, spec, extraHeaders = {}) {
  sent.length = 0;
  const body = spec.body === undefined ? "" : JSON.stringify(spec.body);
  const req = Readable.from(body ? [Buffer.from(body)] : []);
  req.method = spec.method ?? "POST";
  req.headers = { ...extraHeaders };
  await APIS[api](req, resFake, new URL(`http://x${spec.url}`));
  return sent[0];
}
const MCP = { "x-ranklens-source": "claude-mcp", "x-ranklens-tool": "paid_gate_check" };
const withConfirm = (spec, api) => (api === "ai" ? { ...spec, body: { ...spec.body, confirm: true } } : { ...spec, url: `${spec.url}${spec.url.includes("?") ? "&" : "?"}confirm=1` });

// ---- the table: every gated route -----------------------------------------------------------------------------------------------------------
// dry: the route's own dry run; other: the same call for something else (another client / list / source); grow/shrink: make the price rise, and put it back.
const mutate = (obj, key, to) => {
  const was = obj[key];
  return { grow: () => void (obj[key] = to), reset: () => void (obj[key] = was) };
};
const env = (key, to) => {
  const was = process.env[key];
  return { grow: () => void (process.env[key] = to), reset: () => void (was === undefined ? delete process.env[key] : (process.env[key] = was)) };
};
const CASES = [
  { name: "map grid scan", api: "market", route: "POST /api/market/grid/scan", dry: { url: "/api/market/grid/scan?client=a&keywords=ceramic%20coating" }, other: { url: "/api/market/grid/scan?client=a&keywords=window%20tint" }, ...mutate(S, "grid", 5) },
  { name: "GBP reads", api: "market", route: "POST /api/market/gbp/run", dry: { url: "/api/market/gbp/run?client=a" }, other: { url: "/api/market/gbp/run?client=b" }, ...mutate(S, "gbp", 9) },
  { name: "nearby shops", api: "market", route: "POST /api/market/area/pull", dry: { url: "/api/market/area/pull?client=a" }, other: { url: "/api/market/area/pull?client=b" }, ...mutate(S, "area", 2) },
  { name: "find listing (live Maps $0.002)", api: "market", route: "POST /api/market/find-listing", dry: { url: "/api/market/find-listing?client=a&query=Acme%20Naples&location=Naples,Florida,United+States" }, other: { url: "/api/market/find-listing?client=a&query=Other%20Naples&location=Naples,Florida,United+States" } },
  { name: "keyword volumes", api: "market", route: "POST /api/market/volumes/pull", dry: { url: "/api/market/volumes/pull?client=a" }, other: { url: "/api/market/volumes/pull?client=b" }, ...mutate(S, "vol", 5) },
  { name: "screenshot of one check", api: "market", route: "POST /api/market/shots/take", dry: { url: "/api/market/shots/take?client=a&check=c1" }, other: { url: "/api/market/shots/take?client=a&check=c2" }, ...mutate(S, "shot", 0.4) },
  { name: "screenshot set", api: "market", route: "POST /api/market/shots/set", dry: { url: "/api/market/shots/set?client=a" }, other: { url: "/api/market/shots/set?client=b" }, ...mutate(S, "picks", 3) },
  { name: "keyword difficulty (Ahrefs units)", api: "market", route: "POST /api/market/difficulty/pull", dry: { url: "/api/market/difficulty/pull?client=a&source=ahrefs", body: { keywords: ["ceramic coating", "window tint"] } }, other: { url: "/api/market/difficulty/pull?client=a&source=ahrefs", body: { keywords: ["ceramic coating", "paint protection"] } }, ...env("AHREFS_UNITS_PER_KEYWORD", "900") },
  { name: "competitor backlinks, Ahrefs units", api: "market", route: "POST /api/market/backlinks/pull", dry: { url: "/api/market/backlinks/pull?client=a&competitor=rival1.example&source=ahrefs&limit=100" }, other: { url: "/api/market/backlinks/pull?client=a&competitor=rival2.example&source=ahrefs&limit=100" }, ...env("AHREFS_UNITS_PER_ROW", "60") },
  { name: "competitor backlinks, DataForSEO dollars", api: "market", route: "POST /api/market/backlinks/pull", dry: { url: "/api/market/backlinks/pull?client=a&competitor=rival3.example&source=dataforseo&limit=500" }, other: { url: "/api/market/backlinks/pull?client=a&competitor=rival3.example&source=dataforseo&limit=2000" } },
  { name: "competitor backlinks, Semrush units", api: "market", route: "POST /api/market/backlinks/pull", dry: { url: "/api/market/backlinks/pull?client=a&competitor=rival4.example&source=semrush&limit=100" }, other: { url: "/api/market/backlinks/pull?client=a&competitor=rival4.example&source=semrush&limit=100&perDomain=1" } },
  { name: "competitor backlinks, Mangools rows", api: "market", route: "POST /api/market/backlinks/pull", dry: { url: "/api/market/backlinks/pull?client=a&competitor=rival5.example&source=mangools&limit=500" }, other: { url: "/api/market/backlinks/pull?client=a&competitor=rival6.example&source=mangools&limit=500" }, noRun: true },
  { name: "own backlinks fetch (Ahrefs units)", api: "market", route: "POST /api/market/backlinks/fetch", dry: { url: "/api/market/backlinks/fetch?client=a&target=a.invalid&source=ahrefs&limit=100" }, other: { url: "/api/market/backlinks/fetch?client=a&target=b.invalid&source=ahrefs&limit=100" }, ...env("AHREFS_UNITS_PER_ROW", "60") },
  { name: "AI run (prompts)", api: "ai", route: "POST /api/ai/run", dry: { url: "/api/ai/run?client=a", body: {} }, other: { url: "/api/ai/run?client=b", body: {} }, grow: () => void projects.a.aiPrompts.push({ id: "p2", text: "second", kind: "commercial", active: true }, { id: "p3", text: "third", kind: "commercial", active: true }), reset: () => void (projects.a.aiPrompts.length = 1) },
  { name: "AI keyword run", api: "ai", route: "POST /api/ai/keywords/run", dry: { url: "/api/ai/keywords/run?client=a", body: {} }, other: { url: "/api/ai/keywords/run?client=b", body: {} }, ...mutate(S, "kw", 9) },
  { name: "AI price pilot", api: "ai", route: "POST /api/ai/pilot", dry: { url: "/api/ai/pilot?client=a", body: {} }, other: { url: "/api/ai/pilot?client=b", body: {} }, ...mutate(S, "pilot", 5) },
  { name: "AI discovery (mentions)", api: "ai", route: "POST /api/ai/mentions", dry: { url: "/api/ai/mentions?client=a", body: {} }, other: { url: "/api/ai/mentions?client=b", body: {} }, ...mutate(S, "mentions", 9) },
  { name: "Business Profile extras read", api: "gbpx", route: "POST /api/gbpx/pull", dry: { url: "/api/gbpx/pull?client=a&feature=reviews" }, other: { url: "/api/gbpx/pull?client=a&feature=posts" }, ...mutate(S, "gbpx", 9) },
  { name: "Business Profile extras monthly switch", api: "gbpx", route: "POST /api/gbpx/switch", dry: { url: "/api/gbpx/switch?client=a&feature=reviews&on=1" }, other: { url: "/api/gbpx/switch?client=b&feature=reviews&on=1" }, ...mutate(S, "gbpxMonthly", 9) },
  { name: "research pull (Ahrefs units)", api: "research", route: "POST /api/research/pull", dry: { url: "/api/research/pull?client=a&feature=gap&source=ahrefs" }, other: { url: "/api/research/pull?client=a&feature=pages&source=ahrefs" }, ...mutate(S, "resUnits", 9000) },
  { name: "research authority monthly switch", api: "research", route: "POST /api/research/authority/switch", dry: { url: "/api/research/authority/switch?client=a&on=1&source=ahrefs" }, other: { url: "/api/research/authority/switch?client=b&on=1&source=ahrefs" }, ...mutate(S, "authUnits", 9000) },
];

const token = (answer) => answer.body?.quote?.confirmToken;
const refused = (answer, code) => {
  assert.ok([409, 428].includes(answer.status), `refused (${answer.status} ${JSON.stringify(answer.body)?.slice(0, 200)})`);
  if (code) assert.equal(answer.body.code, code);
};

for (const c of CASES) {
  const go = withConfirm(c.dry, c.api);
  const otherGo = withConfirm(c.other, c.api);
  const before = touched;

  // The app (no MCP label): the dry run as it always was, no quote; the confirmed call needs no token and runs.
  const appDry = await call(c.api, c.dry);
  assert.equal(appDry.status, 200, `${c.name}: the app's dry run`);
  assert.equal(appDry.body.quote, undefined, `${c.name}: a person in the app is shown no quote`);
  assert.equal(touched, before, `${c.name}: a dry run spends nothing`);

  // The MCP's dry run carries the quote: the route's own price and a signed token.
  const dry = await call(c.api, c.dry, MCP);
  assert.equal(dry.status, 200, `${c.name}: MCP dry run ${JSON.stringify(dry.body)?.slice(0, 200)}`);
  const tk = token(dry);
  assert.ok(tk, `${c.name}: the MCP's dry run carries a confirmToken`);
  assert.equal(dry.body.quote.route, c.route, `${c.name}: the quote names its route`);
  assert.ok((dry.body.quote.priceUsd ?? dry.body.quote.units) > 0, `${c.name}: the quote carries the price (dollars or units)`);
  assert.ok(Number(dry.body.quote.expiresAt) > clock, `${c.name}: the quote expires`);
  assert.equal(touched, before, `${c.name}: asking for a quote spends nothing`);

  // A quote request with the confirm flag still only quotes.
  const quoteOnly = await call(c.api, go, { ...MCP, "x-ranklens-quote": "1" });
  assert.equal(quoteOnly.status, 200, `${c.name}: a quote request with confirm is only a quote`);
  assert.equal(touched, before, `${c.name}: …and spends nothing`);

  // Refusals: nothing may be called.
  refused(await call(c.api, go, MCP), "confirm-token-required"); // no token
  const foreign = paid.issue({ route: "POST /api/somewhere/else", params: {}, priceUsd: 1000 }).confirmToken;
  refused(await call(c.api, go, { ...MCP, "x-ranklens-confirm": foreign }), "confirm-token-invalid"); // a token of another route (and any price)
  refused(await call(c.api, go, { ...MCP, "x-ranklens-confirm": "garbage" }), "confirm-token-invalid");
  refused(await call(c.api, go, { ...MCP, "x-ranklens-confirm": tk.slice(0, -3) + "AAA" }), "confirm-token-invalid"); // forged
  refused(await call(c.api, otherGo, { ...MCP, "x-ranklens-confirm": tk }), "confirm-token-invalid"); // a token for other parameters
  clock += 16 * 60_000;
  refused(await call(c.api, go, { ...MCP, "x-ranklens-confirm": tk }), "confirm-token-expired"); // after 15 minutes
  clock -= 16 * 60_000;
  if (c.grow) {
    c.grow();
    refused(await call(c.api, go, { ...MCP, "x-ranklens-confirm": tk }), "confirm-token-price-changed"); // the price grew since the quote
    c.reset();
  }
  assert.equal(touched, before, `${c.name}: every refusal left the spend guard, the provider and the scheduler uncalled`);

  // The right token goes through (the fakes then answer what they like; what matters is that the call was let in).
  if (!c.noRun) {
    const through = await call(c.api, go, { ...MCP, "x-ranklens-confirm": tk });
    assert.ok(![409, 428].includes(through.status), `${c.name}: the right token passes the gate (answered ${through.status} ${JSON.stringify(through.body)?.slice(0, 200)})`);
    assert.ok(touched > before, `${c.name}: with the token the paid call ran`);
    const after = touched;
    // (another competitor name for a backlinks pull, so the once-a-day and already-running locks of the app's own flow are not what answers)
    const app = await call(c.api, { ...go, url: go.url.replace(/rival(\d)/, "rival$1x") });
    assert.ok(![409, 428].includes(app.status), `${c.name}: a person in the app needs no token (answered ${app.status})`);
    assert.ok(touched > after, `${c.name}: the app's confirmed call ran without a token`);
  } else {
    // Mangools runs as a background job on the server: only the gate is checked here (a refusal above, a quote, and the app's own call is not gated).
    const app = await call(c.api, go);
    assert.notEqual(app.status, 428, `${c.name}: not gated for the app`);
  }
}
ok(`${CASES.length} paid routes: the dry run carries the quote from the MCP and none for the app; no token, a token of another route, a forged one, one for other parameters, an expired one and a grown price are all refused with nothing called; the right token runs; the app needs no token`);

// ---- a free action needs no token; a person is never gated -------------------------------------------------------------------------------------
{
  S.gbp = 0;
  const before = touched;
  const free = await call("market", withConfirm({ url: "/api/market/gbp/run?client=a" }), MCP);
  assert.ok(![409, 428].includes(free.status), "nothing to spend: nothing to confirm");
  assert.ok(touched > before);
  S.gbp = 0.5;
}
// A route that cannot run (no key / nothing to compare with) quotes nothing: there is nothing to confirm.
{
  const blocked = createGbpExtrasApi({ xstore: {}, sendJson, paid, readProject: async (id) => projects[id] ?? null, extras: { plan: async () => ({ usd: 0.4, monthlyUsd: 0.2, businesses: 0, keyOnServer: true, blocked: "No Maps checks stored." }), pull: async (_p, f, o) => ({ ok: true, dryRun: !o.confirm, blocked: "No Maps checks stored." }), setSwitch: async () => ({ ok: false, code: "blocked" }) } });
  sent.length = 0;
  const req = Readable.from([]);
  Object.assign(req, { method: "POST", headers: MCP });
  await blocked(req, resFake, new URL("http://x/api/gbpx/pull?client=a&feature=reviews"));
  assert.equal(sent[0].body.quote, undefined, "a read that cannot run is quoted at nothing");
}
ok("a free action needs no confirm; a read that cannot run quotes nothing");

globalThis.fetch = realFetch;
console.log("paid_gate_routes: all passed");
