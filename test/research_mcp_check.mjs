// The four research tools (keyword_gap, competitor_top_pages, authority_history, broken_backlinks), end to end: a REAL server on a throwaway state
// directory with a seeded research store, a real MCP client, and DataForSEO / Ahrefs answered by a local stand-in (test/lib/fakeResearchFetch.mjs),
// so nothing real is reached and nothing can be bought. For each tool: the stored read, the dry run that calls and writes nothing, and the
// confirmed pull. broken_backlinks also files "reclaim" items in the Action queue (dryRun first). Run: node test/research_mcp_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { openMarketStore } from "../server/marketStore.mjs";
import { createResearchStore } from "../server/researchStore.mjs";
import { openGscStore, toDay } from "../server/gscStore.mjs";
import { earliestAvailableDay, FINAL_AFTER_DAYS } from "../server/gscIngest.mjs";

const log = (...a) => console.log(...a);
const PW = "research mcp check";
const FAKE = fileURLToPath(new URL("./lib/fakeResearchFetch.mjs", import.meta.url));
const LOGFILE = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-research-")), "outbound.jsonl");
fs.writeFileSync(LOGFILE, "");
const outbound = () => fs.readFileSync(LOGFILE, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => !/limits-and-usage|user_data/.test(r.url));
const DAY = 86_400_000;
const P = { id: "p-res-1", name: "Research Detailer", client: null, domain: "client-detailer.invalid", gscProperty: "sc-domain:client-detailer.invalid", competitorDomains: ["rival-one.invalid", "rival-two.invalid"], cities: ["Naples"], business: { addressLocality: "Naples" }, createdAt: 1, updatedAt: 1 };
const SITE = "https://client-detailer.invalid";
const monthsAgo = (n) => {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - n);
  return d.toISOString().slice(0, 7);
};
const thisMonth = monthsAgo(0);

const HISTORY_FROM = earliestAvailableDay();
const HISTORY_TO = Math.floor(Date.now() / DAY) - FINAL_AFTER_DAYS - 1;
const srv = await startThrowawayServer({
  password: PW,
  env: { DATAFORSEO_LOGIN: "fake-login", DATAFORSEO_PASSWORD: "fake-password", AHREFS_API_KEY: "fake-key", RESEARCH_FAKE_LOG: LOGFILE, NODE_OPTIONS: `--import ${FAKE}` },
  async beforeStart(stateDir) {
    // Search Console: the client ranks #4 for one keyword the rival has at #3 (level) and #35 for one the rival has at #5 (far below).
    fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
    const g = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
    assert.ok(g.ok, g.reason);
    const from = toDay("2026-05-10");
    const to = toDay("2026-05-28");
    const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
    for (let d = from; d <= to; d++) {
      rows.query.push({ day: d, keys: ["ceramic coating naples"], clicks: 4, impressions: 80, position: 4 }, { day: d, keys: ["window tint naples fl"], clicks: 0, impressions: 30, position: 35 });
      rows.total.push({ day: d, keys: [], clicks: 4, impressions: 110, position: 10 });
    }
    g.store.replaceDays(P.gscProperty, Math.min(from, HISTORY_FROM), Math.max(to, HISTORY_TO), rows, () => true);
    g.store.setTracked(P.gscProperty, true);
    g.store.close();
    // The market store: one SERP check of "ceramic coating near me" where the client is #12; then the research store's reads.
    const m = await openMarketStore(path.join(stateDir, "market", "market.sqlite"));
    assert.ok(m.ok, m.reason);
    m.store.addCheck({ id: "chk-1", projectId: P.id, keyword: "ceramic coating near me", locationName: "Naples,Florida,United States", device: "desktop", checkedAt: Date.now() - DAY, depth: 20, kind: "organic", itemTypes: ["organic"], items: [{ type: "organic", rankGroup: 12, domain: "client-detailer.invalid", url: `${SITE}/ceramic-coating/`, title: "Ceramic coating" }] }, "manual");
    const r = createResearchStore(m.store.db);
    const at = Date.parse("2026-10-10T12:00:00Z");
    const one = r.addRead({ feature: "gap", client: P.id, domain: "rival-one.invalid", source: "dataforseo", at });
    r.addKeywords({ ...one, client: P.id, domain: "rival-one.invalid", source: "dataforseo" }, [
      { keyword: "ceramic coating naples", position: 3, url: "https://rival-one.invalid/ceramic-coating/", volume: 1900, traffic: 300 },
      { keyword: "ceramic coating near me", position: 2, url: "https://rival-one.invalid/ceramic-coating/", volume: 5400, traffic: 500 },
      { keyword: "window tint naples fl", position: 5, url: "https://rival-one.invalid/window-tint/", volume: 800, traffic: 40 },
      { keyword: "how much is ppf", position: 4, url: "https://rival-one.invalid/blog/ppf-cost/", volume: 3000, traffic: 90 },
    ]);
    const two = r.addRead({ feature: "gap", client: P.id, domain: "rival-two.invalid", source: "ahrefs", at: at + 1000 });
    r.addKeywords({ ...two, client: P.id, domain: "rival-two.invalid", source: "ahrefs" }, [
      { keyword: "ceramic coating near me", position: 6, url: "https://rival-two.invalid/ceramic/", volume: 5400 },
      { keyword: "ppf cost", position: 3, url: "https://rival-two.invalid/ppf/", volume: 1000 },
    ]);
    const pg = r.addRead({ feature: "pages", client: P.id, domain: "rival-one.invalid", source: "dataforseo", at });
    r.addPages({ ...pg, client: P.id, domain: "rival-one.invalid", source: "dataforseo" }, [
      { url: "https://rival-one.invalid/ceramic-coating/", traffic: 500, keywords: 80 },
      { url: "https://rival-one.invalid/blog/ppf-cost/", traffic: 90, keywords: 12 },
    ]);
    // Authority: the client and rival-one, thirteen months each (ending LAST month, so this month is still to be read); rival-two has none.
    for (const [domain, f] of [["client-detailer.invalid", (i) => ({ dr: 10 + i, orgTraffic: 100 + i * 10, refdomains: 20 + i })], ["rival-one.invalid", () => ({ dr: 45, orgTraffic: 900 })]]) {
      const rd = r.addRead({ feature: "authority", client: P.id, domain, source: "ahrefs", period: monthsAgo(1), at: Date.now() - 20 * DAY });
      r.addAuthority({ ...rd, client: P.id, domain, source: "ahrefs" }, Array.from({ length: 13 }, (_, i) => ({ month: monthsAgo(13 - i), ...f(i) })));
    }
    m.store.close();
  },
});

const seed = {
  project: [P],
  workItem: [], playbook: [], annotation: [], gamePlanItem: [], trackedKeyword: [], issue: [], linkPlanItem: [], linkBudget: [], serpCheck: [], linkAction: [],
  servicePage: [
    { id: "sv1", projectId: P.id, name: "Ceramic Coating", url: `${SITE}/ceramic-coating/`, keywords: ["ceramic coating"], createdAt: 1, updatedAt: 1 },
    { id: "sv2", projectId: P.id, name: "Window Tinting", url: `${SITE}/window-tinting/`, keywords: ["window tinting"], createdAt: 1, updatedAt: 1 },
    { id: "sv3", projectId: P.id, name: "Paint Protection Film", url: `${SITE}/ppf/`, keywords: ["ppf"], synonyms: ["ppf", "clear bra"], createdAt: 1, updatedAt: 1 },
  ],
  sitePage: [`${SITE}/`, `${SITE}/ceramic-coating/`, `${SITE}/window-tinting/`, `${SITE}/ppf/`, `${SITE}/contact/`].map((url, i) => ({ id: `sp${i}`, projectId: P.id, url, urlKey: url.replace("https://", ""), kind: i === 0 ? "home" : i === 4 ? "other" : "service", createdAt: 1 })),
};

let client;
async function connectMcp() {
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PW;
  process.env.RANKLENS_RESEARCH_POLL_MS = "200";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "research-check", version: "1" });
  await client.connect(b);
}
async function call(name, args = {}, { expectError = false } = {}) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.[0]?.text ?? "";
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (process.env.VERBOSE) log(`\n→ ${name} ${JSON.stringify(args)}\n${text.slice(0, 3000)}`);
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 400)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 900)}`);
  return body;
}
const table = async (name) => (await (await fetch(`${srv.base}/__vault/tables?names=${name}`, { headers: { cookie: srv.cookie } })).json()).tables[name] ?? [];
const stats = async () => (await srv.app("GET", "/api/research/status")).body.store;

try {
  assert.equal((await srv.putVault(seed)).status, 200);
  const sync = await srv.app("POST", "/api/companion/v1/clients/sync", { clients: [{ clientId: "research-detailer", projectId: P.id, name: P.name, domain: P.domain, gscProperty: P.gscProperty }] });
  assert.equal(sync.status, 200, JSON.stringify(sync.body));
  await connectMcp();
  const names = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["keyword_gap", "competitor_top_pages", "authority_history", "broken_backlinks"]) assert.ok(names.includes(n), `${n} is registered`);

  // ---- 1. keyword_gap: the stored read -----------------------------------------------------------------------------------------
  log("\n1. keyword_gap: the stored read");
  const gap = await call("keyword_gap", { project: P.id });
  assert.deepEqual(gap.chosenCompetitors, ["rival-one.invalid", "rival-two.invalid"]);
  assert.equal(gap.reads.length, 2);
  assert.deepEqual(gap.reads.map((r) => r.source).sort(), ["ahrefs", "dataforseo"], "each competitor's read says which API it came from");
  const kws = gap.keywords.map((k) => k.keyword);
  assert.ok(!kws.includes("ceramic coating naples"), "the client ranks #4 against #3: not a gap");
  assert.deepEqual(kws.slice(0, 2), ["ceramic coating near me", "window tint naples fl"], "local keywords first, the one two competitors share first");
  const nearMe = gap.keywords[0];
  assert.equal(nearMe.local, "near me");
  assert.equal(nearMe.kind, "far-below");
  assert.deepEqual(nearMe.client, { position: 12, from: "the latest SERP check" }, "the free position comes from the stored check");
  assert.deepEqual(nearMe.competitors.map((c) => [c.domain, c.position, c.source]), [["rival-one.invalid", 2, "dataforseo"], ["rival-two.invalid", 6, "ahrefs"]]);
  assert.equal(nearMe.service, "Ceramic Coating");
  assert.equal(nearMe.volumePerMonth, 5400);
  assert.ok(nearMe.competitors[0].readAt?.startsWith("2026-10-10"), "and when");
  const tint = gap.keywords[1];
  assert.equal(tint.local, "city");
  assert.equal(tint.place, "naples");
  assert.equal(tint.kind, "far-below");
  assert.equal(tint.client.position, 35);
  assert.match(tint.client.from, /Search Console/);
  assert.equal(tint.service, "Window Tinting");
  const ppf = gap.keywords.find((k) => k.keyword === "ppf cost");
  assert.equal(ppf.kind, "missing");
  assert.equal(ppf.client.position, null);
  assert.equal(gap.clientPositionsFrom.searchConsoleKeywords, 2);
  assert.match(gap.next, /never tracks/);
  const only = await call("keyword_gap", { project: P.id, competitor: "rival-one.invalid", localOnly: true });
  assert.deepEqual(only.keywords.map((k) => k.keyword), ["ceramic coating near me", "window tint naples fl"]);
  const lone = await call("keyword_gap", { project: P.id, competitor: "rival-two.invalid", localOnly: true });
  assert.deepEqual(lone.keywords, [], "against rival-two alone (#6) the client at #12 is not 10 places behind");
  const svc = await call("keyword_gap", { project: P.id, service: "Window Tinting" });
  assert.deepEqual(svc.keywords.map((k) => k.keyword), ["window tint naples fl"]);
  const allRows = await call("keyword_gap", { project: P.id, all: true });
  assert.ok(allRows.keywords.some((k) => k.keyword === "ceramic coating naples" && k.kind === "ranked"));
  log("  ok: local first, the client's position and where it came from, the sources and dates, filters");

  // ---- 2. keyword_gap: the dry run, then the confirmed pull ---------------------------------------------------------------------
  log("\n2. keyword_gap: pull — price first, spend only on confirm");
  const before = await stats();
  const dry = await call("keyword_gap", { project: P.id, pull: { source: "dataforseo", rows: 2, competitors: ["rival-one.invalid"] } });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.wrote, false);
  assert.equal(dry.spends, false);
  assert.equal(dry.plan.dryRun, true);
  assert.ok(dry.plan.estimate.dataforseoUsd > 0, "the price is shown");
  assert.match(dry.summary, /Nothing was called and nothing was spent/);
  assert.equal(outbound().length, 0, "the dry run asked DataForSEO nothing");
  assert.deepEqual(await stats(), before, "and wrote nothing");
  // `confirm` without `pull` does nothing.
  await call("keyword_gap", { project: P.id, confirm: true });
  assert.equal(outbound().length, 0);
  assert.ok(dry.confirmToken, "the dry run carries the server's signed quote");
  const bare = await call("keyword_gap", { project: P.id, pull: { source: "dataforseo", rows: 2, competitors: ["rival-one.invalid"] }, confirm: true });
  assert.equal(bare.dryRun, true, "confirm: true without the token only answers with the quote");
  assert.equal(outbound().length, 0, "and asks DataForSEO nothing");
  const done = await call("keyword_gap", { project: P.id, pull: { source: "dataforseo", rows: 2, competitors: ["rival-one.invalid"] }, confirm: true, confirmToken: dry.confirmToken });
  assert.ok(!done.dryRun);
  assert.match(done.pulled.summary, /Read 1 site from dataforseo, spent \$0\.0132 on DataForSEO/);
  const sent = outbound();
  assert.equal(sent.length, 1, "one request, to the Labs endpoint");
  assert.match(sent[0].url, /\/v3\/dataforseo_labs\/google\/ranked_keywords\/live$/);
  assert.equal(sent[0].body.target, "rival-one.invalid");
  assert.equal(sent[0].body.limit, 2);
  assert.equal(sent[0].body.location_code, 2840);
  assert.deepEqual(sent[0].body.filters, ["ranked_serp_element.serp_item.rank_group", "<=", 20]);
  assert.ok((await stats()).keywords >= before.keywords + 2, "the rows are stored, dated");
  const read = done.reads.find((r) => r.competitor === "rival-one.invalid");
  assert.ok(Date.now() - Date.parse(read.readAt) < 60_000, "the new read is the newest for that competitor");
  assert.ok(done.keywords.some((k) => k.keyword === "car wrap naples"), "the new keywords show");
  log("  ok: dry run called and wrote nothing; confirm made the one Labs request and stored its rows");

  // ---- 3. competitor_top_pages ------------------------------------------------------------------------------------------------
  log("\n3. competitor_top_pages");
  const pages = await call("competitor_top_pages", { project: P.id });
  const r1 = pages.competitors.find((c) => c.domain === "rival-one.invalid");
  assert.equal(r1.source, "dataforseo");
  assert.equal(r1.pages[0].url, "https://rival-one.invalid/ceramic-coating/");
  assert.equal(r1.pages[0].trafficPerMonth, 500);
  assert.equal(r1.pages[0].keywords, 80);
  assert.equal(r1.pages[0].topKeyword, "ceramic coating near me", "Labs names no top keyword: it is the page's biggest in the stored gap rows");
  assert.ok(r1.pages[0].keywordsInGap.includes("ceramic coating near me"), "the page's keywords link into the gap (the newest rival-one read, from step 2, is the one that counts)");
  assert.deepEqual(pages.notReadYet, ["rival-two.invalid"]);
  const mark = outbound().length;
  const pdry = await call("competitor_top_pages", { project: P.id, pull: { source: "ahrefs", rows: 2, competitors: ["rival-one.invalid"] } });
  assert.equal(pdry.dryRun, true);
  assert.equal(pdry.spends, false);
  assert.equal(pdry.plan.estimate.ahrefsUnits, 50, "Ahrefs: at least 50 units a request");
  assert.equal(outbound().length, mark);
  const pdone = await call("competitor_top_pages", { project: P.id, competitor: "rival-one.invalid", pull: { source: "ahrefs", rows: 2, competitors: ["rival-one.invalid"] }, confirm: true, confirmToken: pdry.confirmToken });
  const pa = outbound().slice(mark);
  assert.equal(pa.length, 1);
  assert.match(pa[0].url, /\/v3\/site-explorer\/top-pages\?/);
  const pq = new URL(pa[0].url).searchParams;
  assert.equal(pq.get("target"), "rival-one.invalid");
  assert.equal(pq.get("mode"), "subdomains");
  assert.equal(pq.get("order_by"), "sum_traffic:desc");
  assert.equal(pq.get("limit"), "2");
  assert.equal(pdone.pulled.reads[0].units, 50, "Ahrefs' units are read back from the account");
  assert.equal(pdone.competitors[0].source, "ahrefs", "the newest read is the Ahrefs one");
  assert.equal(pdone.competitors[0].pages[0].topKeyword, "ceramic coating near me");
  log("  ok: stored pages with the gap link, the price (50 units), one top-pages request on confirm, units read back");

  // ---- 4. authority_history ---------------------------------------------------------------------------------------------------
  log("\n4. authority_history");
  const auth = await call("authority_history", { project: P.id });
  const cs = auth.sites.find((s) => s.role === "client");
  assert.equal(cs.domain, "client-detailer.invalid");
  assert.equal(cs.authorityMeasure, "Domain Rating");
  assert.equal(cs.history.length, 13);
  assert.equal(cs.latestMonth, monthsAgo(1));
  assert.equal(cs.now.authority, 22);
  assert.equal(cs.changeOver12Months.authority, 12);
  assert.equal(cs.changeOver12Months.trafficPerMonth, 120);
  assert.ok(cs.lastRead);
  assert.equal(auth.sites.find((s) => s.domain === "rival-two.invalid").history.length, 0, "no invented months for a site not read");
  assert.equal(auth.monthlySwitch.on, false, "the monthly read is off until the owner switches it on");
  const amark = outbound().length;
  const adry = await call("authority_history", { project: P.id, pull: { source: "ahrefs" } });
  assert.equal(adry.dryRun, true);
  assert.equal(adry.spends, false);
  assert.equal(adry.plan.estimate.ahrefsUnits, 450, "three sites, three requests each, 50 units minimum");
  assert.equal(outbound().length, amark);
  const adone = await call("authority_history", { project: P.id, pull: { source: "ahrefs" }, confirm: true, confirmToken: adry.confirmToken });
  const ar = outbound().slice(amark);
  assert.equal(ar.length, 9, "nine requests: Domain Rating, traffic and referring domains for three sites");
  assert.deepEqual([...new Set(ar.map((r) => new URL(r.url).pathname.split("/").pop()))].sort(), ["domain-rating-history", "metrics-history", "refdomains-history"]);
  assert.equal(new URL(ar[0].url).searchParams.get("history_grouping"), "monthly");
  assert.equal(adone.pulled.spent.ahrefsUnits, 450);
  assert.equal(adone.sites.find((s) => s.domain === "rival-two.invalid").history.length, 3, "rival-two's first read");
  assert.equal(adone.sites.find((s) => s.domain === "client-detailer.invalid").latestMonth, thisMonth, "this month is now stored");
  // A site's month is never bought twice.
  const again = await call("authority_history", { project: P.id, pull: { source: "ahrefs" } });
  assert.match(again.summary, /Nothing to read/);
  assert.ok(again.plan.targets.every((t) => t.action === "skip"), "every site was read this month");
  assert.match(again.summary, /bought once/);
  // The monthly switch: off by default, the cost first, on only with confirm.
  const swDry = await call("authority_history", { project: P.id, switchMonthly: { on: true, source: "ahrefs" } });
  assert.equal(swDry.dryRun, true);
  assert.equal(swDry.wrote, false);
  assert.match(swDry.summary, /once a month from ahrefs/);
  assert.ok(swDry.switch.monthlyCost.ahrefsUnits > 0, "the monthly cost is shown");
  assert.equal((await call("authority_history", { project: P.id })).monthlySwitch.on, false, "the dry run switched nothing on");
  assert.ok(swDry.confirmToken, "the monthly price carries the server's signed quote");
  assert.equal((await call("authority_history", { project: P.id, switchMonthly: { on: true, source: "ahrefs" }, confirm: true })).monthlySwitch?.on ?? false, false, "confirm: true without the token switches nothing on");
  const swOn = await call("authority_history", { project: P.id, switchMonthly: { on: true, source: "ahrefs" }, confirm: true, confirmToken: swDry.confirmToken });
  assert.equal(swOn.monthlySwitch.on, true);
  assert.equal(swOn.switchChange.wrote, true);
  const swOff = await call("authority_history", { project: P.id, switchMonthly: { on: false } });
  assert.equal(swOff.monthlySwitch.on, false);
  log("  ok: months, 12-month change, the 450-unit price, nine requests on confirm, a month bought once, the switch: cost first, on only with confirm");

  // ---- 5. broken_backlinks ----------------------------------------------------------------------------------------------------
  log("\n5. broken_backlinks");
  const none = await call("broken_backlinks", { project: P.id });
  assert.equal(none.total, 0);
  assert.match(none.note, /No broken-backlinks read is stored yet/);
  const bmark = outbound().length;
  const bdry = await call("broken_backlinks", { project: P.id, pull: { source: "dataforseo", rows: 4 } });
  assert.equal(bdry.dryRun, true);
  assert.equal(bdry.spends, false);
  assert.ok(Math.abs(bdry.plan.estimate.dataforseoUsd - (0.024 + 4 * 0.000036)) < 1e-4);
  assert.equal(outbound().length, bmark);
  const bdone = await call("broken_backlinks", { project: P.id, pull: { source: "dataforseo", rows: 4 }, confirm: true, confirmToken: bdry.confirmToken });
  const bs = outbound().slice(bmark);
  assert.equal(bs.length, 1);
  assert.match(bs[0].url, /\/v3\/backlinks\/backlinks\/live$/);
  assert.deepEqual(bs[0].body.filters, ["is_broken", "=", true]);
  assert.equal(bs[0].body.target, "client-detailer.invalid");
  assert.equal(bdone.total, 3, "the 503 is not a dead page: only 404 and 410 are kept");
  const links = bdone.links;
  const ceramic = links.find((l) => l.linkingPage === "https://naples-blog.invalid/best-shops");
  assert.equal(ceramic.deadUrl, `${SITE}/ceramic-coating-naples-fl/`);
  assert.equal(ceramic.status, 404);
  assert.equal(ceramic.anchor, "ceramic coating in Naples");
  assert.equal(ceramic.redirectTo.url, `${SITE}/ceramic-coating/`, "the closest live page by the slug's words");
  assert.equal(ceramic.redirectTo.weak, false);
  assert.equal(ceramic.linksToThisDeadUrl, 2);
  const unknown = links.find((l) => l.linkingPage === "https://dir.invalid/listing");
  assert.equal(unknown.status, 410);
  assert.equal(unknown.redirectTo.url, `${SITE}/`);
  assert.equal(unknown.redirectTo.weak, true, "no shared word: the home page, flagged weak");
  assert.ok(bdone.pulled.summary.includes("spent $0.0242"));

  // The queue: dryRun first (nothing written), then the write, then it is idempotent.
  assert.equal((await table("linkAction")).length, 0);
  const qdry = await call("broken_backlinks", { project: P.id, queue: true, dryRun: true });
  assert.equal(qdry.queue.dryRun, true);
  assert.equal(qdry.queue.wrote, false);
  assert.match(qdry.queue.summary, /^Would queue 3 links as reclaim/);
  assert.equal((await table("linkAction")).length, 0, "the dry run wrote nothing");
  const q = await call("broken_backlinks", { project: P.id, queue: true });
  assert.equal(q.queue.wrote, true);
  assert.match(q.queue.summary, /^Queued 3 links as reclaim/);
  const acts = await table("linkAction");
  assert.equal(acts.length, 3);
  const a = acts.find((x) => x.subjectUrl === "https://naples-blog.invalid/best-shops");
  assert.equal(a.kind, "reclaim");
  assert.equal(a.status, "todo");
  assert.equal(a.subjectKind, "link");
  assert.equal(a.subjectKey, "naples-blog.invalid/best-shops", "the same key the app's queue joins on");
  assert.equal(a.targetUrlKey, "client-detailer.invalid/ceramic-coating-naples-fl");
  assert.equal(a.redirectTo, `${SITE}/ceramic-coating/`);
  assert.match(a.notes, /^Reclaim: .*is dead \(404\)\. Redirect it to .*\/ceramic-coating\/\./);
  assert.equal(a.createdBy, "claude");
  assert.equal(a.id, `la|claude|${P.id}|link|naples-blog.invalid/best-shops`);
  const q2 = await call("broken_backlinks", { project: P.id, queue: true });
  assert.equal(q2.queue.wrote, false);
  assert.match(q2.queue.summary, /^Nothing to queue/);
  assert.equal((await table("linkAction")).length, 3, "queueing twice adds nothing");
  // The Action queue tools manage the new kind.
  const aq = await call("action_queue", { project: P.id, status: "open" });
  const item = aq.rows.find((x) => x.link === "https://naples-blog.invalid/best-shops");
  assert.equal(item.kind, "reclaim");
  assert.equal(item.redirectTo, `${SITE}/ceramic-coating/`);
  const upd = await call("update_queue_item", { ids: [item.id], status: "submitted", dryRun: true });
  assert.equal(upd.dryRun, true);
  assert.equal((await table("linkAction")).find((x) => x.id === item.id).status, "todo", "dryRun changed nothing");
  await call("update_queue_item", { ids: [item.id], status: "submitted" });
  assert.equal((await table("linkAction")).find((x) => x.id === item.id).status, "submitted");
  const filtered = await call("action_queue", { project: P.id, kind: "reclaim" });
  assert.equal(filtered.rows.length, 3);
  log("  ok: dead links with the redirect page, 5xx dropped, dry run wrote nothing, the queue gets reclaim items once, update_queue_item manages them");

  // ---- 6. nothing but what was confirmed was ever asked of the APIs ---------------------------------------------------------------
  const all = outbound();
  assert.equal(all.length, 1 + 1 + 9 + 1, "four confirmed pulls: 1 + 1 + 9 + 1 requests, and not one for any dry run or read");
  log(`\n6. ${all.length} requests left the server in the whole run, every one for a confirmed pull`);
  log("\nresearch_mcp_check: all passed");
} finally {
  await srv.stop();
}
process.exit(0);
