// GBP intelligence end to end (docs/LOCAL-AND-AI-PLAN.md, phase L1): a REAL server on a throwaway state directory (no DataForSEO
// key: nothing can spend), a seeded market store of map checks, a real MCP client reading the comparison and switching tracking,
// and the LinkMap read route. Nothing real is read.
// Run: node test/gbp_mcp_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const DAY = 86_400_000;
const NAPLES = "Naples,Florida,United States";
const P = { id: "p-gbp", name: "So Fresh Test Detailers", client: "https://sofresh.invalid/", domain: "sofresh.invalid", createdAt: 1, updatedAt: 1, business: { gmbName: "So Fresh Test Detailers" } };
const hours = { mon: [[480, 1020]], tue: [[480, 1020]], wed: [[480, 1020]], thu: [[480, 1020]], fri: [[480, 1020]] };
const biz = (rank, title, cid, extra) => ({ type: "maps", rankGroup: rank, title, cid, category: "Auto detailing service", isClaimed: true, workHours: hours, ...extra });
const now = Date.now();

const srv = await startThrowawayServer({
  password: "gbp check",
  async beforeStart(stateDir) {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    store.addCheck({
      id: "m1", projectId: P.id, keyword: "auto detailing naples", kind: "maps", locationName: NAPLES, device: "desktop", depth: 100, checkedAt: now - DAY,
      items: [
        biz(1, "Detail Pros", "111", { domain: "detailpros.invalid", ratingValue: 4.9, ratingVotes: 210, totalPhotos: 120, additionalCategories: ["Paint protection film service"] }),
        biz(2, "Naples Auto Spa", "222", { domain: "autospa.invalid", ratingValue: 4.8, ratingVotes: 180, totalPhotos: 90, additionalCategories: ["Paint protection film service", "Window tinting service"] }),
        biz(3, "So Fresh Test Detailers", "42", { domain: "sofresh.invalid", ratingValue: 4.4, ratingVotes: 40, totalPhotos: 8, additionalCategories: [] }),
        biz(4, "Coast Coatings", "333", { domain: "coast.invalid", ratingValue: 4.7, ratingVotes: 150, totalPhotos: 70, additionalCategories: ["Paint protection film service"] }),
      ],
    }, "schedule");
    store.addCheck({ id: "o1", projectId: P.id, keyword: "auto detailing naples", locationName: NAPLES, device: "desktop", depth: 20, checkedAt: now - DAY, items: ["detailpros.invalid", "sofresh.invalid", "autospa.invalid"].map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/`, title: d })) }, "schedule");
    store.close();
  },
});
let client;
async function call(name, args = {}, { expectError = false } = {}) {
  const res = await client.callTool({ name, arguments: { project: P.id, ...args } });
  const text = res.content?.[0]?.text ?? "";
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  if (expectError) assert.ok(res.isError, `${name} should have failed, got ${text.slice(0, 300)}`);
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 600)}`);
  return body;
}
const vaultProject = async () => ((await (await fetch(`${srv.base}/__vault/tables?names=project`, { headers: { cookie: srv.cookie } })).json()).tables.project ?? [])[0];

async function main() {
  const put = await srv.putVault({ project: [P], trackedKeyword: [], serpCheck: [], workItem: [], annotation: [], issue: [], "~tombstones": [] });
  assert.equal(put.status, 200, JSON.stringify(put.body));

  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "gbp check";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "gbp-check", version: "1" });
  await client.connect(b);
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const t of ["gbp_compare", "gbp_reviews", "gbp_changes", "set_gbp_tracking"]) assert.ok(tools.includes(t), t);

  // The free comparison, from the stored map checks.
  const cmp = await call("gbp_compare");
  assert.equal(cmp.you.name, "So Fresh Test Detailers");
  assert.equal(cmp.you.cid, "42");
  assert.equal(cmp.competitors.length, 3);
  assert.deepEqual(cmp.competitors.map((c) => c.name).sort(), ["Coast Coatings", "Detail Pros", "Naples Auto Spa"]);
  assert.match(cmp.you.source, /^map check \(/, "every number says where it came from");
  assert.ok(cmp.youTrailMostCompetitorsOn.includes("reviews") && cmp.youTrailMostCompetitorsOn.includes("photos"));
  const fix = cmp.whatToFix.map((f) => f.text);
  assert.ok(fix.includes(`3 of 3 competitors list "Paint protection film service" as a category; you don't.`), JSON.stringify(fix));
  assert.ok(fix.some((t) => /^Competitors have about 1\d\d reviews; you have 40\.$/.test(t)));
  assert.equal(cmp.tracking.on, false, "tracking is OFF until the user switches it on");
  assert.ok(cmp.tracking.costOver30Days.usd > 0, "the cost is shown even while it is off");
  assert.ok(!("reviewsLast30Days" in cmp.you), "no paid number is made up without tracking");
  log("  ok: gbp_compare — the free table and what to fix (a category 3 of 3 list, reviews, photos), sources and dates, no paid numbers without tracking");

  const rv = await call("gbp_reviews", {});
  assert.equal(rv.stored, 0);
  assert.match(rv.note, /GBP tracking is off/);
  const ch = await call("gbp_changes", {});
  assert.equal(ch.count, 0);
  log("  ok: gbp_reviews and gbp_changes — empty, and they say why");

  // The switch: OFF; shows the cost; never spends without confirm; off needs none.
  const ask = await call("set_gbp_tracking", { on: true });
  assert.equal(ask.wrote, false);
  assert.equal(ask.dryRun, true);
  assert.match(ask.summary, /^GBP tracking would read 4 business\(es\): about \$\d+\.\d+ a month/);
  assert.equal(ask.businesses.length, 4);
  assert.ok(!(await vaultProject()).gbpTracking, "nothing is written without confirm");
  const askBackfill = await call("set_gbp_tracking", { on: true, backfill: true, dryRun: true });
  assert.ok(askBackfill.costOver30Days.backfillUsd > 0 && /plus \$/.test(askBackfill.summary), "the one-off backfill is priced apart");
  const on = await call("set_gbp_tracking", { on: true, confirm: true });
  assert.equal(on.wrote, true);
  const row = await vaultProject();
  assert.deepEqual([row.gbpTracking.on, row.gbpTracking.reviews, row.gbpTracking.posts, row.gbpTracking.backfill], [true, true, true, false]);
  assert.ok(row.gbpTracking.since > 0);
  const off = await call("set_gbp_tracking", { on: false });
  assert.equal(off.wrote, true, "off needs no confirm");
  assert.equal((await vaultProject()).gbpTracking.on, false);
  await call("set_gbp_tracking", { on: true, confirm: true });
  log("  ok: set_gbp_tracking — off by default, the cost first, nothing written without confirm, off needs none");

  // Reading now with the switch on and no DataForSEO key: the cost first, then it refuses and spends nothing.
  const est = await srv.app("POST", `/api/market/gbp/run?client=${P.id}`);
  assert.equal(est.status, 200);
  assert.equal(est.body.dryRun, true);
  assert.deepEqual(est.body.due, { profile: 4, reviews: 4, posts: 4 });
  assert.ok(est.body.costUsd > 0);
  const real = await srv.app("POST", `/api/market/gbp/run?client=${P.id}&confirm=1`);
  assert.equal(real.status, 429);
  assert.match(real.body.message, /no DataForSEO key/);
  log("  ok: read now — the cost first; with no key on the server it stops and says so");

  // LinkMap's read route.
  const T = (await srv.app("POST", "/api/settings/integration-tokens", { name: "LinkMap", scopes: ["read"] })).body.token;
  const v1 = await srv.v1(T, "GET", `/api/v1/clients/${P.id}/gbp`);
  assert.equal(v1.status, 200, JSON.stringify(v1.body));
  assert.equal(v1.body.schemaVersion, 1);
  assert.equal(v1.body.rows[0].isYou, true);
  assert.equal(v1.body.rows.length, 4);
  assert.equal(v1.body.rows[0].reviews, 40);
  assert.ok(!("reviews30" in v1.body.rows[0]), "absent, never zero");
  assert.ok(v1.body.fixes.length >= 3);
  assert.equal(v1.body.tracking.on, true);
  const v1c = await srv.v1(T, "GET", `/api/v1/clients/${P.id}/gbp/changes`);
  assert.equal(v1c.status, 200);
  assert.deepEqual(v1c.body.items, []);
  assert.equal((await srv.v1(null, "GET", `/api/v1/clients/${P.id}/gbp`)).status, 401, "a token is needed");
  assert.equal((await srv.v1(T, "GET", `/api/v1/clients/nobody/gbp`)).status, 404);
  log("  ok: /api/v1/clients/:id/gbp and /gbp/changes — rows, fixes, tracking state; token required; nothing spends");
}

main()
  .then(async () => {
    log("\ngbp MCP check: passed");
    await srv.stop();
    setTimeout(() => process.exit(0), 200).unref();
  })
  .catch(async (e) => {
    console.error(e);
    console.error("--- server log ---\n" + srv.log().slice(-3000));
    await srv.stop();
    process.exitCode = 1;
    process.exitCode = 1; // a failed check must fail the run even when the timer below is cut short
    setTimeout(() => process.exit(1), 200).unref();
  });
