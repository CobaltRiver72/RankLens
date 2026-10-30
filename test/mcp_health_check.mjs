// MCP session A §3 + §4: site_integrity and spend_status through a real MCP client on a throwaway server with a throwaway
// Search Console store (injected-spam queries for one client, ordinary ones for another) and a throwaway spend ledger.
// Nothing real is read; no keys are set; nothing can spend.
// Run: node test/mcp_health_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";
import { spendDay } from "../server/spendDay.mjs"; // the spend day is a Pacific day: after 5 PM it is not the UTC date

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";
const DAYS = 10;
const to = Math.floor(Date.now() / 86_400_000) - 3;
const from = to - DAYS + 1;
const ALPHA = "sc-domain:alpha.invalid";
const BRAVO = "sc-domain:bravo.invalid";
const PAGE_OK = "https://alpha.invalid/ceramic-coating/";
const PAGE_BAD = "https://alpha.invalid/contact/";
const SECRET = "do-not-leak-this-key";

const srv = await startThrowawayServer({
  password: PASSWORD,
  env: { DATAFORSEO_LOGIN: "login-secret", DATAFORSEO_PASSWORD: SECRET, MAX_DATAFORSEO_USD_PER_DAY: "10", MAX_AHREFS_UNITS_PER_DAY: "1000", MAX_AI_USD_PER_DAY: "2" },
  async beforeStart(stateDir) {
    const { openGscStore } = await import("../server/gscStore.mjs");
    fs.mkdirSync(path.join(stateDir, "gsc"), { recursive: true });
    const o = await openGscStore(path.join(stateDir, "gsc", "gsc.sqlite"));
    assert.ok(o.ok, o.reason);
    const seed = (site, qp) => {
      const rows = { total: [], query: [], page: [], queryPage: [], device: [], country: [] };
      for (let d = from; d <= to; d++) {
        rows.total.push({ day: d, keys: [], clicks: 1, impressions: 10, position: 5 });
        for (const [q, page, imp, clicks] of qp) {
          rows.query.push({ day: d, keys: [q], clicks, impressions: imp, position: 8 });
          rows.queryPage.push({ day: d, keys: [q, page], clicks, impressions: imp, position: 8 });
        }
      }
      o.store.replaceDays(site, from, to, rows, () => true);
      o.store.setTracked(site, true);
    };
    seed(ALPHA, [
      ["ceramic coating naples", PAGE_OK, 30, 1],
      ["alpha detail", PAGE_OK, 10, 2],
      ["slot gacor hari ini", PAGE_BAD, 12, 0],
      ["arwahtoto login", PAGE_BAD, 8, 0],
      ["situs toto 4d", PAGE_BAD, 6, 0],
      ["photo gallery of our work", PAGE_OK, 5, 0],
    ]);
    seed(BRAVO, [
      ["window tint keller", "https://bravo.invalid/tint/", 30, 2],
      ["bravo tint", "https://bravo.invalid/", 10, 3],
      ["photo gallery", "https://bravo.invalid/gallery/", 5, 0],
    ]);
    o.store.close();
    // Today's spend so far: $4.50 of DataForSEO, 250 Ahrefs units, $0.75 of AI runs.
    fs.mkdirSync(path.join(stateDir, "spend"), { recursive: true });
    fs.writeFileSync(path.join(stateDir, "spend", `${spendDay(Date.now())}.json`), JSON.stringify({ ahrefsUnits: 250, dataforseoUsd: 4.5, semrushUnits: 0, aiUsd: 0.75 }));
  },
});
try {
  const mk = (id, name, extra = {}) => ({ id, name, client: `${id}.invalid`, domain: `${id}.invalid`, createdAt: 1, updatedAt: 1, ...extra });
  const A = mk("alpha", "Alpha Detail", { gscProperty: ALPHA, business: { gmbName: "Alpha Detail" }, cities: ["Naples, FL"] });
  const B = mk("bravo", "Bravo Tint", { gscProperty: BRAVO });
  const C = mk("charlie", "Charlie Wraps");
  const D = mk("delta", "Delta Auto", { gscProperty: "sc-domain:delta.invalid" });
  const empty = { trackedKeyword: [], linkPlanItem: [], placementKit: [], placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], servicePage: [{ id: "sv1", projectId: "alpha", name: "Ceramic Coating" }], sitePage: [{ id: "sp1", projectId: "alpha", url: PAGE_OK, kind: "service" }], brand: [], "~tombstones": [] };
  assert.equal((await srv.putVault({ project: [A, B, C, D], ...empty })).status, 200);
  const reg = [A, B, C, D].map((p) => ({ clientId: p.id, projectId: p.id, name: p.name, domain: p.domain, gscProperty: p.gscProperty, rules: {} }));
  assert.equal((await srv.app("POST", "/api/companion/v1/clients/sync", { clients: reg })).status, 200);

  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "health-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 600)}`);
    return expectError ? text : JSON.parse(text);
  };
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["site_integrity", "spend_status"]) assert.ok(tools.includes(n), n);

  // --- site_integrity: fleet
  const fleet = await call("site_integrity");
  assert.equal(fleet.flaggedCount, 1, JSON.stringify(fleet).slice(0, 800));
  const f = fleet.flagged[0];
  assert.equal(f.project.name, "Alpha Detail");
  assert.equal(f.severity, "alarm");
  assert.deepEqual(f.families, ["gambling"]);
  assert.deepEqual(f.spamQueries.map((q) => q.query).sort(), ["arwahtoto login", "situs toto 4d", "slot gacor hari ini"]);
  assert.equal(f.spamQueries.find((q) => q.query === "slot gacor hari ini").impressions, 12 * DAYS);
  assert.equal(f.coverage, "page-level");
  assert.equal(f.pagesFlagged, 1);
  assert.equal(f.pages[0].page, PAGE_BAD);
  assert.equal(f.pages[0].severity, "alarm");
  assert.equal(f.pages[0].inSitemap, false, "the bad page is not in the sitemap inventory");
  assert.ok(f.pages[0].queries.length === 3);
  assert.ok(!fleet.flagged.some((x) => x.project.name === "Bravo Tint"), "a clean client is not listed in fleet mode");
  assert.ok(!JSON.stringify(fleet).includes("photo gallery"), "'photo' is not 'toto'");
  const why = Object.fromEntries(fleet.couldNotCheck.map((x) => [x.project, x.why]));
  assert.match(why["Charlie Wraps"], /no Search Console property/);
  assert.match(why["Delta Auto"], /no Search Console data/);
  assert.equal(fleet.clientsChecked, 2);
  ok("site_integrity fleet: only the flagged client, with its queries, the page serving them, not in the sitemap; clean, unconnected and empty clients are not listed as flagged; the unchecked are named");

  // --- one client
  const clean = await call("site_integrity", { project: "Bravo Tint" });
  assert.equal(clean.flagged, false);
  assert.equal(clean.queriesSeen, 3);
  assert.ok(clean.vocabularyTerms >= 3);
  assert.match(clean.range, /→/);
  const bad = await call("site_integrity", { project: "alpha.invalid" });
  assert.equal(bad.flagged, true);
  assert.match(bad.headline, /gambling/);
  assert.match(await call("site_integrity", { project: "Charlie Wraps" }, true), /no Search Console property/);
  assert.match(await call("site_integrity", { project: "Delta Auto" }, true), /no Search Console data/);
  ok("site_integrity for one client returns the full result, clean or flagged; no data is refused, not read as clean");

  // a record that explains the words removes the alarm (the app's rule: words in no service, city or brand)
  const A2 = { ...A, business: { gmbName: "Alpha Detail", description: "We also run slot gacor hari ini arwahtoto login situs toto 4d nights." } };
  assert.equal((await srv.putVault({ project: [A2, B, C, D], ...empty })).status, 200);
  const explained = await call("site_integrity", { project: "alpha.invalid" });
  assert.equal(explained.flagged, false, "queries the record explains are not foreign");
  ok("words the client's record explains do not raise the alarm");

  // --- spend_status
  const sp = await call("spend_status");
  assert.equal(sp.day, spendDay(Date.now()));
  assert.deepEqual(sp.dataforseo, { keySet: true, usedUsd: 4.5, ceilingUsd: 10, leftUsd: 5.5 });
  assert.deepEqual(sp.ahrefs, { keySet: false, usedUnits: 250, ceilingUnits: 1000, leftUnits: 750 });
  assert.equal(sp.ai.usedUsd, 0.75);
  assert.equal(sp.ai.leftUsd, 1.25);
  assert.equal(sp.serper.keySet, false);
  const text = JSON.stringify(sp);
  assert.ok(!text.includes(SECRET) && !text.includes("login-secret"), "no secret is ever in the output");
  assert.ok(!/semrush/i.test(text), "Semrush stays out of it");
  ok("spend_status: today's spend, ceilings and what is left, which keys are set (true/false), no secret anywhere");
} finally {
  await srv.stop();
}
