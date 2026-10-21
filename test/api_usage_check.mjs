// Ahrefs units, Mangools backlink rows and Semrush units, per client (server/apiUse.mjs, src/lib/costs/apiUse.ts, GET /api/costs/usage/*): every spender writes one
// row with the right client, API, feature and amount, against FAKE providers (nothing real is called, nothing is spent); the month's sums per client; the Costs
// route with DataForSEO's dollars beside the units; and the daily ceiling (daily_spend) left exactly as it was.
// Run: node test/api_usage_check.mjs
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { withDfsContext } from "../server/dfsClient.mjs";
import { openApiUse } from "../server/apiUse.mjs";
import { logApiUse, setApiUse } from "../server/apiUseSink.mjs";
import { fetchBacklinks } from "../server/backlinkPull.mjs";
import { createGate } from "../server/mangoolsClient.mjs";
import { createDifficultyStore, pullDifficulty } from "../server/keywordDifficulty.mjs";
import { createResearchStore } from "../server/researchStore.mjs";
import { createResearch } from "../server/research.mjs";
import { createResearchScheduler } from "../server/researchScheduler.mjs";
import { openCostStore } from "../server/costStore.mjs";
import { createCostApi } from "../server/costApi.mjs";
import { API_AGENCY, monthUse, useText } from "../src/lib/costs/apiUse.ts";

for (const k of ["DATAFORSEO_LOGIN", "DATAFORSEO_PASSWORD", "AHREFS_API_KEY", "SEMRUSH_API_KEY", "MANGOOLS_API_KEY"]) delete process.env[k];
const ok = (m) => console.log(`  ✓ ${m}`);
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body), headers: { get: () => null } });
const NOW = Date.parse("2026-10-21T12:00:00Z");
const MONTH = "2026-10";

const db = new DatabaseSync(":memory:");
const log = openApiUse(db, { now: () => NOW });
setApiUse(log);
const lastRow = () => log.rows({ limit: 1 }).rows[0];
const rowsOf = (f = {}) => log.rows({ limit: 500, ...f }).rows;
const count = () => log.rows({ limit: 1 }).total;

// --- the log itself ---------------------------------------------------------------------------------------------------------
{
  assert.equal(log.record({ source: "moz", feature: "x", units: 5 }), null, "an unknown API is not a use");
  assert.equal(log.record({ source: "ahrefs", feature: "", units: 5 }), null, "no feature: not a use");
  assert.equal(log.record({ source: "ahrefs", feature: "keyword-gap", units: 0 }), null, "nothing used: no row");
  assert.equal(log.record({ source: "ahrefs", feature: "keyword-gap", units: -4 }), null);
  assert.equal(count(), 0);
  const r = log.record({ source: "ahrefs", feature: "keyword-gap", units: 120, client: "pX", what: "x.example", basis: "read", askedBy: "person" });
  assert.deepEqual({ client: r.client, source: r.source, feature: r.feature, units: r.units, basis: r.basis, month: r.month, at: r.at }, { client: "pX", source: "ahrefs", feature: "keyword-gap", units: 120, basis: "read", month: MONTH, at: NOW });
  assert.equal(log.record({ source: "semrush", feature: "backlinks-pull", units: 40 }).client, API_AGENCY, "no client: the agency");
  assert.equal(log.record({ source: "semrush", feature: "backlinks-pull", units: 40, basis: "made-up" }).basis, "estimated", "an unknown basis is read as an estimate");
  db.exec("DELETE FROM api_use");
  // Without the sink plugged in, a spender's call does nothing (and never throws).
  setApiUse(null);
  assert.equal(logApiUse({ source: "ahrefs", feature: "keyword-gap", units: 9 }), null);
  setApiUse({ record: () => { throw new Error("disk full"); } });
  const warn = console.warn;
  console.warn = () => {};
  assert.equal(logApiUse({ source: "ahrefs", feature: "keyword-gap", units: 9 }), null, "a failed write never fails the spend it describes");
  console.warn = warn;
  setApiUse(log);
  assert.equal(count(), 0);
  ok("the log: needs a known API, a feature and units above zero; the agency when no client; a failed write is swallowed; unplugged it is silent");
}

// --- Ahrefs backlinks pull ---------------------------------------------------------------------------------------------------
const booked = { ahrefsUnits: 0, semrushUnits: 0, mangoolsRows: 0 };
const spend = {
  async reserve(c) {
    for (const k of Object.keys(booked)) booked[k] += c[k] ?? 0;
    return { ok: true };
  },
  async record(c) {
    for (const k of Object.keys(booked)) booked[k] += c[k] ?? 0;
  },
};
const env = { AHREFS_API_KEY: "a", SEMRUSH_API_KEY: "s", MANGOOLS_API_KEY: "m" };
{
  let usage = 5000;
  const ahrefsRows = [
    { url_from: "https://a.example/1", first_seen: "2026-09-05T00:00:00Z" },
    { url_from: "https://b.example/1", first_seen: "2026-08-01T00:00:00Z" },
    { url_from: "https://c.example/1", first_seen: "2026-07-01T00:00:00Z" },
  ].map((r) => ({ ...r, url_to: "https://rival.example/", anchor: "a", is_dofollow: true, last_seen: "2026-10-01T00:00:00Z", is_lost: false, domain_rating_source: 20 }));
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/limits-and-usage")) return json({ limits_and_usage: { units_usage_api_key: usage } });
    usage += 300; // what each Ahrefs request cost the account
    const where = u.searchParams.get("where");
    let rows = ahrefsRows;
    if (where) rows = rows.filter((r) => r.first_seen < JSON.parse(where).is[1] || r.first_seen <= JSON.parse(where).is[1]);
    return json({ backlinks: rows.slice(0, 2) }); // the plan returns 2 a request
  };
  const r = await fetchBacklinks({ spend, fetchImpl, env }, { target: "rival.example", source: "ahrefs", limit: 3, project: "p1" });
  assert.equal(r.spent.ahrefsUnits, 600, "two requests read back from the account");
  assert.equal(r.reservedUnits, undefined, "the answer to callers has no new field");
  const row = lastRow();
  assert.deepEqual({ client: row.client, source: row.source, feature: row.feature, units: row.units, basis: row.basis, what: row.what }, { client: "p1", source: "ahrefs", feature: "backlinks-pull", units: 600, basis: "read", what: "rival.example" });
  assert.equal(count(), 1);
  assert.equal(booked.ahrefsUnits > 0, true, "the spend guard still counted it");
  ok("backlinks pull, Ahrefs: one row for the client, the units the account counter rose by (read back)");

  // When the account counter cannot be read the reserved estimate is logged, marked as one.
  const blind = async (url) => (new URL(url).pathname.endsWith("/limits-and-usage") ? json({}, 500) : json({ backlinks: ahrefsRows.slice(0, 1) }));
  await fetchBacklinks({ spend, fetchImpl: blind, env }, { target: "rival.example", source: "ahrefs", limit: 1, project: "p2" });
  const est = lastRow();
  assert.deepEqual({ client: est.client, units: est.units, basis: est.basis }, { client: "p2", units: 50, basis: "estimated" }, "50 units is the least a request is reserved for");
  ok("backlinks pull, Ahrefs: the usage counter unreadable → the reserved estimate, marked estimated");
}

// --- Semrush, and the monthly pull -------------------------------------------------------------------------------------------
{
  const fetchImpl = async () => ({ ok: true, status: 200, text: async () => "Source Url;Target Url;Anchor;Nofollow;Page Ascore;First Seen;Last Seen;Lostlink\nhttps://dir.example/x;https://rival.example/;Rival;false;12;1609459200;1727740800;false\nhttps://dir.example/y;https://rival.example/;Rival;false;12;1609459200;1727740800;false\n" });
  await fetchBacklinks({ spend, fetchImpl, env }, { target: "rival.example", source: "semrush", limit: 10, project: "p1" });
  const row = lastRow();
  assert.deepEqual({ client: row.client, source: row.source, feature: row.feature, units: row.units, basis: row.basis, askedBy: row.askedBy }, { client: "p1", source: "semrush", feature: "backlinks-pull", units: 80, basis: "counted", askedBy: "person" }, "two lines at 40 units");
  ok("backlinks pull, Semrush: 40 units a line that came back, counted, asked by a person");

  // The scheduled monthly pull (the rank scheduler runs it inside its own scope): its own feature, asked by the schedule.
  await withDfsContext({ source: "schedule" }, () => fetchBacklinks({ spend, fetchImpl, env }, { target: "rival.example", source: "semrush", limit: 10, project: "p1" }));
  const monthly = lastRow();
  assert.deepEqual({ feature: monthly.feature, askedBy: monthly.askedBy, units: monthly.units }, { feature: "backlinks-monthly", askedBy: "schedule", units: 80 });
  // Claude through the MCP is told apart too.
  await withDfsContext({ source: "claude-mcp", sourceDetail: "pull_competitor_backlinks" }, () => fetchBacklinks({ spend, fetchImpl, env }, { target: "rival.example", source: "semrush", limit: 10, project: "p3" }));
  assert.deepEqual({ askedBy: lastRow().askedBy, askedDetail: lastRow().askedDetail, client: lastRow().client }, { askedBy: "claude-mcp", askedDetail: "pull_competitor_backlinks", client: "p3" });

  // Nothing came back (or the ceiling refused): nothing is logged.
  const before = count();
  const empty = async () => ({ ok: true, status: 200, text: async () => "ERROR 50 :: NOTHING FOUND" });
  await fetchBacklinks({ spend, fetchImpl: empty, env }, { target: "rival.example", source: "semrush", limit: 10, project: "p1" });
  await fetchBacklinks({ spend: { reserve: async () => ({ ok: false, reason: "daily Semrush ceiling reached" }) }, fetchImpl, env }, { target: "rival.example", source: "semrush", limit: 10, project: "p1" });
  assert.equal(count(), before, "a pull that returned nothing used nothing");
  ok("backlinks pull: the monthly re-pull is its own feature, asked by the schedule; Claude's tool name is kept; an empty or refused pull writes nothing");
}

// --- Mangools ----------------------------------------------------------------------------------------------------------------
{
  let clock = 1_000_000;
  const gate = createGate({ sleep: async (ms) => void (clock += ms), now: () => clock });
  const link = (n) => ({ source: `https://site${n}.example/p`, target: "https://rival.example/", type: "TextLink", anchor: "a", first_seen: "2025-01-02", last_seen: "2026-10-01", no_follow: false, deleted: false, domainId: `site${n}.example` });
  const reply = (body) => ({ ok: true, status: 200, headers: { get: () => null }, text: async () => JSON.stringify(body) });
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.pathname === "/v3/kwfinder/limits") return reply({ resources: { links: { limit: 1_200_000, remaining: 1_000_000, reset: 86400 } } });
    const page = Number(u.searchParams.get("page"));
    const links = [];
    for (let n = page * 500; n < Math.min(700, page * 500 + 500); n++) links.push(link(n));
    return reply({ meta: { available_links: 700 }, links });
  };
  const r = await fetchBacklinks({ spend, fetchImpl, env, gate }, { target: "rival.example", source: "mangools", limit: 1000, project: "p1" });
  assert.equal(r.spent.mangoolsRows, 700);
  const row = lastRow();
  assert.deepEqual({ client: row.client, source: row.source, feature: row.feature, units: row.units, basis: row.basis }, { client: "p1", source: "mangools", feature: "backlinks-pull", units: 700, basis: "counted" }, "rows of the plan, one a link that came back");
  ok("backlinks pull, Mangools: the backlink rows that came back, for the client the background job is for");
}

// --- keyword difficulty ------------------------------------------------------------------------------------------------------
{
  const market = new DatabaseSync(":memory:");
  const difficulty = createDifficultyStore(market);
  let usage = 100;
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/limits-and-usage")) return json({ limits_and_usage: { units_usage_api_key: usage } });
    usage += 33; // 3 keywords at 11 units
    return json({ keywords: [{ keyword: "ppf near me", difficulty: 21 }, { keyword: "window tint naples", difficulty: 12 }, { keyword: "ceramic coating naples", difficulty: 40 }] });
  };
  const r = await pullDifficulty({ difficulty, spend, fetchImpl, env, now: () => NOW }, { client: "p1", keywords: ["ppf near me", "window tint naples", "ceramic coating naples"], source: "ahrefs", confirm: true });
  assert.equal(r.read, 3);
  const row = lastRow();
  assert.deepEqual({ client: row.client, source: row.source, feature: row.feature, units: row.units, basis: row.basis, what: row.what }, { client: "p1", source: "ahrefs", feature: "keyword-difficulty", units: 33, basis: "read", what: "3 keywords" });
  // A dry run (no confirm) calls and logs nothing.
  const n = count();
  await pullDifficulty({ difficulty, spend, fetchImpl, env, now: () => NOW }, { client: "p1", keywords: ["boat detailing"], source: "ahrefs" });
  assert.equal(count(), n);
  ok("keyword difficulty, Ahrefs: one row for the client with the units read back; a dry run logs nothing");
}

// --- competitor research: keyword gap, top pages, authority (and its monthly re-pull), broken backlinks -------------------------
{
  let clock = NOW;
  const rdb = new DatabaseSync(":memory:");
  const store = createResearchStore(rdb, { now: () => clock });
  const project = { id: "p1", name: "Rival Test", domain: "client.example", competitorDomains: ["rival-a.example"], cities: ["Naples"] };
  let usage = 1000;
  let bump = 0;
  const fetchImpl = async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/limits-and-usage")) return json({ limits_and_usage: { units_usage_api_key: usage } });
    usage += bump;
    const p = u.pathname;
    if (p.endsWith("organic-keywords")) return json({ keywords: [{ keyword: "boat detailing naples", best_position: 4, best_position_url: "https://rival-a.example/b/", volume: 260, sum_traffic: 31, cpc: 350 }] });
    if (p.endsWith("top-pages")) return json({ pages: [{ url: "https://rival-a.example/ppf/", sum_traffic: 210, keywords: 33, top_keyword: "ppf", top_keyword_best_position: 2, top_keyword_volume: 400, value: 15000 }] });
    if (p.endsWith("broken-backlinks")) return json({ backlinks: [{ url_from: "https://a.example/x", url_to: "https://rival-a.example/gone", anchor: "x", http_code_target: 404, domain_rating_source: 30, first_seen_link: "2025-01-01", last_visited: "2026-10-01" }] });
    if (p.endsWith("domain-rating-history")) return json({ domain_ratings: [{ date: "2026-10-01", domain_rating: 33 }] });
    if (p.endsWith("metrics-history")) return json({ metrics: [{ date: "2026-10-01", org_traffic: 100 }] });
    return json({ refdomains: [{ date: "2026-10-01", refdomains: 9 }] });
  };
  const research = createResearch({ store, spend, readProject: async () => project, readTables: async () => ({ sitePage: [] }), fetchImpl, env, now: () => clock });

  const feature = async (name) => {
    bump = 210;
    await research.pull({ client: "p1", feature: name, source: "ahrefs", competitors: ["rival-a.example"], confirm: true });
    return lastRow();
  };
  const gap = await feature("gap");
  assert.deepEqual({ client: gap.client, source: gap.source, feature: gap.feature, units: gap.units, basis: gap.basis, what: gap.what, askedBy: gap.askedBy }, { client: "p1", source: "ahrefs", feature: "keyword-gap", units: 210, basis: "read", what: "rival-a.example", askedBy: "person" });
  const pages = await feature("pages");
  assert.deepEqual({ feature: pages.feature, units: pages.units }, { feature: "top-pages", units: 210 });
  const broken = await feature("broken");
  assert.deepEqual({ feature: broken.feature, units: broken.units }, { feature: "broken-backlinks", units: 210 });
  bump = 50;
  await research.pull({ client: "p1", feature: "authority", source: "ahrefs", competitors: ["rival-a.example"], confirm: true });
  const auth = lastRow();
  assert.deepEqual({ feature: auth.feature, units: auth.units, askedBy: auth.askedBy }, { feature: "authority", units: 150, askedBy: "person" }, "the three history requests, read back as one");
  ok("competitor research, Ahrefs: keyword gap, top pages, broken backlinks and authority each write one row with the units read back");

  // The monthly authority switch: the re-pull is its own feature, asked by the schedule, for each site.
  const before = count();
  await research.setAuthoritySwitch({ client: "p1", on: true, source: "ahrefs", confirm: true });
  clock = Date.parse("2026-11-03T00:00:00Z");
  const sched = createResearchScheduler({ research, store, readProject: async () => project, now: () => clock, log: { warn() {} } });
  await sched.tick();
  const added = rowsOf().slice(0, count() - before);
  assert.ok(added.length >= 1, "the scheduled pass logged its reads");
  assert.ok(added.every((x) => x.feature === "authority-monthly" && x.askedBy === "schedule" && x.client === "p1" && x.source === "ahrefs"), JSON.stringify(added));
  ok("competitor research, the monthly re-pull: authority-monthly, asked by the schedule, for the client");

  // A DataForSEO read is dollars: it is the spend ledger's, not this log's.
  const n = count();
  await research.pull({ client: "p1", feature: "gap", source: "dataforseo", competitors: ["rival-a.example"] });
  assert.equal(count(), n, "a dry run logs nothing");
}

// --- Domains traffic (the companion job) -------------------------------------------------------------------------------------
{
  process.env.RANKLENS_DATA_DIR = (await import("node:fs")).mkdtempSync((await import("node:path")).join((await import("node:os")).tmpdir(), "ranklens-usage-companion-"));
  process.env.RANKLENS_COMPANION_TOKEN = "test-token-0123456789";
  process.env.AHREFS_API_KEY = "AHREFS-SECRET";
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => (String(url).includes("api.ahrefs.com") ? new Response(JSON.stringify(String(url).includes("bad.example") ? { error: { message: "nope" } } : { metrics: { org_traffic: 1 } }), { status: String(url).includes("bad.example") ? 500 : 200 }) : new Response("{}", { status: 404 }));
  const { handle } = await import("../companion/server.mjs");
  const call = (method, url, body) =>
    new Promise((resolve) => {
      const req = Object.assign(new PassThrough(), { method, url, headers: { host: "127.0.0.1", authorization: "Bearer test-token-0123456789", "content-type": "application/json" } });
      const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(s) { resolve({ status: this.statusCode, body: JSON.parse(s) }); }, on() {}, off() {} };
      void handle(req, res);
      req.end(body === undefined ? undefined : Buffer.from(JSON.stringify(body)));
    });
  try {
    const items = [{ id: "1", domain: "a.example" }, { id: "2", domain: "b.example" }, { id: "3", domain: "bad.example" }];
    const post = await call("POST", "/v1/jobs", { kind: "domain-traffic", items, provider: { name: "ahrefs", apiKey: "k" }, meta: { client: "p1", action: "Domains traffic" } });
    assert.equal(post.status, 200);
    for (let i = 0; i < 100; i++) {
      const j = await call("GET", `/v1/jobs/${post.body.jobId}`);
      if (j.body.status === "done") break;
      await new Promise((r) => setTimeout(r, 20));
    }
    const row = lastRow();
    assert.deepEqual({ client: row.client, source: row.source, feature: row.feature, units: row.units, basis: row.basis }, { client: "p1", source: "ahrefs", feature: "domain-traffic", units: 20, basis: "counted" }, "10 units for each of the two domains read; the failed one costs nothing");

    // A vendor check on the marketplace names no client: the agency's.
    const n = count();
    const post2 = await call("POST", "/v1/jobs", { kind: "domain-traffic", items: [items[0]], provider: { name: "ahrefs", apiKey: "k" } });
    for (let i = 0; i < 100; i++) {
      if (count() > n) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(post2.status, 200);
    assert.deepEqual({ client: lastRow().client, units: lastRow().units }, { client: API_AGENCY, units: 10 });
    // The free Domain Rating read uses no units and writes nothing.
    const m = count();
    await call("POST", "/v1/jobs", { kind: "domain-dr-free", items: [items[0]], provider: { name: "ahrefs", apiKey: "k" }, meta: { client: "p1" } });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(count(), m);
    ok("Domains traffic: 10 units a domain that was read, for the client the job names; no client: the agency; the free DR check logs nothing");
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.AHREFS_API_KEY;
  }
}

// --- the month's sums ----------------------------------------------------------------------------------------------------------
{
  db.exec("DELETE FROM api_use");
  const at = (day) => Date.parse(`2026-10-${day}T10:00:00Z`);
  log.record({ source: "ahrefs", feature: "backlinks-pull", units: 3000, client: "precision", basis: "read", at: at("02") });
  log.record({ source: "ahrefs", feature: "keyword-difficulty", units: 500, client: "precision", basis: "read", at: at("03") });
  log.record({ source: "ahrefs", feature: "domain-traffic", units: 100, client: "precision", basis: "estimated", at: at("04") });
  log.record({ source: "mangools", feature: "backlinks-pull", units: 1500, client: "precision", basis: "counted", at: at("05") });
  log.record({ source: "semrush", feature: "backlinks-pull", units: 800, client: "sfsc", basis: "counted", at: at("06") });
  log.record({ source: "ahrefs", feature: "keyword-gap", units: 700, client: "sfsc", basis: "read", at: at("07") });
  log.record({ source: "ahrefs", feature: "domain-traffic", units: 20, basis: "counted", at: at("08") }); // no client: the agency
  log.record({ source: "ahrefs", feature: "backlinks-pull", units: 9999, client: "precision", basis: "read", at: Date.parse("2026-09-30T23:59:00Z") }); // another month
  const m = monthUse(MONTH, log.groups(MONTH), (c) => ({ precision: "Precision Auto Styling", sfsc: "So Fresh So Clean" })[c] ?? "Agency (no client)", { precision: 1.25, sfsc: 0.5, onlydollars: 2 });
  assert.deepEqual(m.total, { ahrefs: 4320, mangools: 1500, semrush: 800 }, "this month across clients, September left out");
  assert.deepEqual(m.estimated, { ahrefs: 100, mangools: 0, semrush: 0 });
  assert.equal(m.dataforseoUsd, 3.75);
  assert.deepEqual(m.clients.map((c) => c.client), ["precision", "sfsc", "onlydollars", "agency"], "biggest Ahrefs first, a client with only dollars still listed, the agency last");
  const p = m.clients[0];
  assert.deepEqual(p.totals, { ahrefs: 3600, mangools: 1500, semrush: 0 });
  assert.equal(p.name, "Precision Auto Styling");
  assert.equal(p.dataforseoUsd, 1.25);
  assert.deepEqual(p.features.map((f) => [f.source, f.feature, f.units]), [["ahrefs", "backlinks-pull", 3000], ["mangools", "backlinks-pull", 1500], ["ahrefs", "keyword-difficulty", 500], ["ahrefs", "domain-traffic", 100]]);
  assert.equal(p.features.find((f) => f.feature === "domain-traffic").estimatedUnits, 100);
  assert.equal(p.features[0].name, "Backlinks pull");
  assert.equal(m.clients.find((c) => c.client === "onlydollars").totals.ahrefs, 0);
  assert.equal(useText("ahrefs", 3000), "3,000 Ahrefs units");
  assert.equal(useText("mangools", 1), "1 Mangools backlink row");
  assert.equal(useText("mangools", 1500), "1,500 Mangools backlink rows");
  assert.deepEqual(log.months().map((x) => [x.month, x.total.ahrefs, x.uses]), [["2026-10", 4320, 7], ["2026-09", 9999, 1]]);
  assert.equal(rowsOf({ client: "sfsc" }).length, 2);
  assert.equal(rowsOf({ source: "mangools" }).length, 1);
  assert.equal(rowsOf({ month: MONTH, feature: "domain-traffic" }).length, 2);
  assert.equal(log.startedOn(), "2026-09-30");
  assert.deepEqual(monthUse(MONTH, []).total, { ahrefs: 0, mangools: 0, semrush: 0 }, "an empty month is zeros, not an error");
  ok("the month: units per client, API and feature; September kept apart; an estimate marked; a client with only DataForSEO dollars listed; the agency last");
}

// --- the Costs route, with DataForSEO's dollars beside the units; the daily ceiling untouched --------------------------------------
{
  const opened = await openCostStore(":memory:", { now: () => NOW });
  assert.ok(opened.ok, opened.reason);
  const store = opened.store;
  store.recordDay("2026-10-21", { ahrefsUnits: 1234, semrushUnits: 80, mangoolsRows: 700, dataforseoUsd: 4 });
  const sent = [];
  const vault = { read: async () => ({ tables: { project: [{ id: "precision", name: "Precision Auto Styling" }, { id: "sfsc", name: "So Fresh So Clean" }, { id: "gone", name: "Old Client", trashedAt: 1 }] } }) };
  const api = createCostApi({
    store,
    measurer: { measured: async () => ({ items: [], problems: [] }) },
    vault,
    sendJson: (res, status, body) => sent.push({ status, body }),
    spend: () => ({ month: async () => ({ clients: [{ client: "precision", charged: 1.25 }, { client: "sfsc", charged: 0.5 }] }) }),
    usage: () => log,
    now: () => NOW,
  });
  const get = async (p) => {
    sent.length = 0;
    const handled = await api.handle({ method: "GET" }, {}, new URL(`http://x${p}`));
    assert.equal(handled, true);
    return sent[0];
  };
  const m = await get(`/api/costs/usage/month?month=${MONTH}`);
  assert.equal(m.status, 200);
  assert.deepEqual(m.body.total, { ahrefs: 4320, mangools: 1500, semrush: 800 });
  assert.equal(m.body.dataforseoUsd, 1.75);
  assert.equal(m.body.startedOn, "2026-09-30");
  const precision = m.body.clients.find((c) => c.client === "precision");
  assert.deepEqual({ name: precision.name, ahrefs: precision.totals.ahrefs, mangools: precision.totals.mangools, usd: precision.dataforseoUsd }, { name: "Precision Auto Styling", ahrefs: 3600, mangools: 1500, usd: 1.25 });
  assert.equal(m.body.clients.at(-1).name, "Agency (no client)");
  assert.equal((await get(`/api/costs/usage/month?month=nope`)).status, 400);
  const def = await get(`/api/costs/usage/month`);
  assert.equal(def.body.month, new Date(NOW).toISOString().slice(0, 7), "this month by default");
  const months = await get(`/api/costs/usage/months?months=12`);
  assert.deepEqual(months.body.months.map((x) => x.month), ["2026-10", "2026-09"]);
  const uses = await get(`/api/costs/usage/uses?month=${MONTH}&client=sfsc`);
  assert.equal(uses.body.total, 2);
  assert.equal(uses.body.rows[0].clientName, "So Fresh So Clean");
  assert.equal((await get(`/api/costs/usage/uses?source=moz`)).status, 400);
  // daily_spend, the safety ceiling's record, is exactly what it was.
  assert.deepEqual(store.daily("2026-10-21", "2026-10-21"), [{ day: "2026-10-21", dataforseoUsd: 4, aiUsd: 0, ahrefsUnits: 1234, semrushUnits: 80, mangoolsRows: 700 }]);
  // Without the log (the cost store failed to start the table) the route says so; nothing else breaks.
  const none = createCostApi({ store, measurer: { measured: async () => ({ items: [], problems: [] }) }, vault, sendJson: (res, status, body) => sent.push({ status, body }), usage: () => null, now: () => NOW });
  sent.length = 0;
  await none.handle({ method: "GET" }, {}, new URL(`http://x/api/costs/usage/month?month=${MONTH}`));
  assert.equal(sent[0].status, 503);
  ok("Costs route: per client and month with DataForSEO's dollars beside the units, this month across clients, the uses behind it; daily_spend untouched");
}

console.log("api usage ok");
process.exit(0);
