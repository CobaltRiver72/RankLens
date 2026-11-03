// grid_size_plan end to end (Kalraj, 2026-10-23): a REAL server on a throwaway state directory with FAKE seeded scans (no DataForSEO key: nothing can spend), a real
// MCP client. Four services: PPF (strong at 7×7, weak at 9×9 → settles on 9×9), Window Tinting (weak at 7×7 → stays 7×7), Ceramic Coating (strong all the way → the widest
// step), Paint Correction (nothing scanned → the price of the first step). Covers: the dry run writes and spends nothing; confirm without a key starts nothing and says so;
// apply writes each service's size to ALL its scheduled keywords (not only the 3 scanned) and records result and reason on the client; apply twice is the same; the profile's
// strong percentage is used; the client's grid keywords and cadence are never changed. Run: node test/grid_size_mcp_check.mjs   (mcp/node_modules installed)
import assert from "node:assert/strict";
import path from "node:path";
import { openMarketStore } from "../server/marketStore.mjs";
import { gridPoints, scanCost } from "../src/lib/grid/geometry.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const NOW = Date.now();
const HOME = { lat: 34.0754, lng: -84.2941 };
const P = {
  id: "p-size",
  name: "Size Detailing",
  client: "https://size-detailing.invalid/",
  domain: "size-detailing.invalid",
  createdAt: 1,
  updatedAt: 1,
  homePoint: { ...HOME, source: "gbp", confirmedAt: 1, cid: "42" },
  mapGrid: { size: 7, spacingMiles: 2, zoom: 12, scheduled: [], weekly: [] },
  onboarding: { override: { by: "Kalraj", at: 1, reason: "fixture", missingAtUnlock: [] }, overrideLog: [] },
};
const LOC = "Alpharetta,Georgia,United States";
const SERVICES = ["PPF", "Window Tinting", "Ceramic Coating", "Paint Correction"];
const KEYWORDS = {
  PPF: ["ppf alpharetta", "ppf near me", "best ppf alpharetta ga", "ppf cost alpharetta"],
  "Window Tinting": ["window tinting alpharetta", "window tint near me", "best window tinting alpharetta ga", "tint cost alpharetta"],
  "Ceramic Coating": ["ceramic coating alpharetta", "ceramic coating near me", "best ceramic coating alpharetta ga", "ceramic coating cost alpharetta"],
  "Paint Correction": ["paint correction alpharetta", "paint correction near me", "best paint correction alpharetta ga", "paint correction cost alpharetta"],
};
const rowsKw = SERVICES.flatMap((s) => KEYWORDS[s].map((q, i) => ({ id: `${P.id}|${q}`, projectId: P.id, query: q, status: "active", addedAt: 1, location: LOC, tier: i < 3 ? "money" : "supporting", tags: [s] })));
// Gate 8's picks: the first and the fourth keyword of every service are scheduled (the fourth is NOT one of the three that get scanned).
P.mapGrid.scheduled = SERVICES.flatMap((s) => [{ keyword: KEYWORDS[s][0], cadence: "weekly" }, { keyword: KEYWORDS[s][3], cadence: "monthly" }]);
P.mapGrid.weekly = SERVICES.map((s) => KEYWORDS[s][0]);

/** A finished scan of a keyword at a step in which the client is in the top 3 at `pct` percent of the points (the rest: not found; five businesses answer, so no point is thin). */
function seedScan(store, id, keyword, size, spacing, zoom, pct, at) {
  store.createScan({ id, client: P.id, keyword, center: HOME, size, spacing, zoom, device: "desktop", startedAt: at, cost: 0.03 });
  const pts = gridPoints(HOME, { size, spacingMiles: spacing, zoom });
  const strongCount = Math.round((pts.length * pct) / 100);
  store.addGridPoints(
    id,
    pts.map((p, i) => {
      const top = i < strongCount ? ["42", "9", "5", "70", "71"] : ["9", "5", "70", "71", "72"];
      return { ...p, rank: i < strongCount ? 1 : null, top };
    }),
    [{ key: "42", title: "Size Detailing", domain: "size-detailing.invalid" }, { key: "9", title: "Rival Detailing", domain: "rival.invalid" }],
  );
  store.finishScan(id, { status: "done", finishedAt: at + 60_000 });
}

const srv = await startThrowawayServer({
  password: "grid size",
  async beforeStart(stateDir) {
    const store = (await openMarketStore(path.join(stateDir, "market", "market.sqlite"))).store;
    let n = 0;
    const seed = (service, step, pct) => KEYWORDS[service].slice(0, 3).forEach((k) => seedScan(store, `gs_${++n}`, k, step[0], step[1], step[2], pct, NOW - 3_600_000 + n));
    seed("PPF", [7, 2, 12], 100); // strong at 7×7
    seed("PPF", [9, 2, 12], 40); // weak at 9×9
    seed("Window Tinting", [7, 2, 12], 30); // weak at 7×7
    seed("Ceramic Coating", [7, 2, 12], 100);
    seed("Ceramic Coating", [9, 2, 12], 90);
    seed("Ceramic Coating", [9, 3, 12], 85);
    seed("Ceramic Coating", [9, 3, 11], 80); // exactly 80%: strong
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
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return body;
}
const vaultProject = async () => ((await (await fetch(`${srv.base}/__vault/tables?names=project`, { headers: { cookie: srv.cookie } })).json()).tables.project ?? [])[0];
const svc = (r, name) => r.services.find((s) => s.service === name);

async function main() {
  const services = SERVICES.map((name) => ({ id: `${P.id}|${name}`, projectId: P.id, name, core: true, createdAt: 1, updatedAt: 1 }));
  assert.equal((await srv.putVault({ project: [P], servicePage: services, trackedKeyword: rowsKw, sitePage: [], serpCheck: [], workItem: [], annotation: [], issue: [], "~tombstones": [] })).status, 200);
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = "grid size";
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "grid-size-check", version: "1" });
  await client.connect(b);
  assert.ok((await client.listTools()).tools.some((t) => t.name === "grid_size_plan"));

  log("\n1. The plan: where each Core service stands, free");
  const plan = await call("grid_size_plan");
  assert.equal(plan.dryRun, true);
  assert.equal(plan.wrote, false);
  assert.match(plan.rule, /80%/);
  const ppf = svc(plan, "PPF");
  assert.equal(ppf.state, "settled");
  assert.match(ppf.settledOn, /^9×9, 2 mi apart, zoom 12/);
  assert.deepEqual([...ppf.probeKeywords].sort(), ["best ppf alpharetta ga", "ppf alpharetta", "ppf near me"], "its top 3 money keywords (the fourth, supporting one is not scanned)");
  assert.deepEqual(ppf.steps.map((s) => s.strong), [true, false]);
  assert.deepEqual(ppf.appliesTo, ["ppf alpharetta", "ppf cost alpharetta"], "ALL its scheduled keywords, the unscanned fourth included");
  const win = svc(plan, "Window Tinting");
  assert.equal(win.state, "settled");
  assert.match(win.settledOn, /^7×7/);
  assert.match(win.reason, /weak at 7×7/);
  const cer = svc(plan, "Ceramic Coating");
  assert.equal(cer.state, "settled");
  assert.match(cer.settledOn, /^9×9, 3 mi apart, zoom 11/, "80% exactly is strong, so it goes all the way to the widest step");
  assert.match(cer.reason, /strong at every step/);
  const pc = svc(plan, "Paint Correction");
  assert.equal(pc.state, "scan-next");
  assert.equal(pc.next.costUsd, scanCost({ size: 7, spacingMiles: 2, zoom: 12 }, 3).usd, "the price of the first step: 3 keywords at 7×7");
  assert.equal(plan.nextStepCostUsd, pc.next.costUsd);
  assert.match(plan.summary, /Nothing was scanned or written/);
  const p0 = await vaultProject();
  assert.equal(p0.onboarding.gridSizing, undefined, "a read writes nothing");
  assert.equal(p0.mapGrid.keywordGrid, undefined);
  log(`  ok: PPF → 9×9, Window Tinting stays 7×7, Ceramic → the widest step, Paint Correction needs its first scan ($${pc.next.costUsd})`);

  log("\n2. confirm: the scans start only on a confirm, and with no key nothing is bought");
  const pcPlan = await call("grid_size_plan", { service: "Paint Correction" });
  assert.ok(pcPlan.confirmToken, "the dry run carries the server's signed quote (one token per scan)");
  assert.equal((await call("grid_size_plan", { service: "Paint Correction", confirm: true })).dryRun, true, "confirm: true without the token only answers with the quote");
  const go = await call("grid_size_plan", { service: "Paint Correction", confirm: true, confirmToken: pcPlan.confirmToken });
  assert.equal(go.started, undefined, "no DataForSEO key on this server: nothing started");
  assert.ok(go.stopped, "it says why");
  assert.equal(go.costUsd, undefined);
  const scans = (await srv.app("GET", `/api/market/grid/scans?client=${P.id}&keyword=paint%20correction%20alpharetta`)).body.scans;
  assert.equal(scans.length, 0, "no scan was created");
  const rec1 = (await vaultProject()).onboarding.gridSizing.services["Paint Correction"];
  assert.equal(rec1.state, "scan-next", "the state is recorded on the client");
  assert.equal((await vaultProject()).mapGrid.keywordGrid, undefined, "no size was applied");
  await call("grid_size_plan", { service: "Nope" }, { expectError: true });
  log("  ok");

  log("\n3. apply: each service's size goes on ALL its scheduled keywords, and the result is recorded");
  const dryApply = await call("grid_size_plan", { apply: true, dryRun: true });
  assert.equal(dryApply.wrote, false);
  const done = await call("grid_size_plan", { apply: true });
  assert.equal(done.wrote, true);
  assert.equal(done.applied.length, 3, "three services settled");
  const p1 = await vaultProject();
  const own = p1.mapGrid.keywordGrid;
  assert.deepEqual(own["ppf alpharetta"], { size: 9 });
  assert.deepEqual(own["ppf cost alpharetta"], { size: 9 }, "the PPF keyword that was never scanned gets the size too");
  assert.deepEqual(own["ceramic coating alpharetta"], { size: 9, spacingMiles: 3, zoom: 11 });
  assert.equal(own["window tinting alpharetta"], undefined, "Window Tinting stays on the client's 7×7: no override");
  assert.equal(own["paint correction alpharetta"], undefined, "an unsettled service is not touched");
  assert.equal(own["ppf near me"], undefined, "a keyword not on the grid schedule is not touched");
  assert.equal(p1.mapGrid.size, 7, "the client's own grid is unchanged");
  assert.deepEqual(p1.mapGrid.scheduled, P.mapGrid.scheduled, "which keywords are scanned, and how often, is never changed");
  const g = p1.onboarding.gridSizing;
  assert.equal(g.strongPct, 80);
  assert.equal(g.services["PPF"].settled.size, 9);
  assert.deepEqual(g.services["PPF"].appliedTo, ["ppf alpharetta", "ppf cost alpharetta"]);
  assert.match(g.services["PPF"].reason, /not at 9×9/);
  assert.equal(g.services["Window Tinting"].settled.size, 7);
  assert.equal(g.services["Ceramic Coating"].settled.zoom, 11);
  assert.equal(g.services["Paint Correction"].state, "scan-next");
  assert.equal(p1.onboarding.override.by, "Kalraj", "the override is carried over");
  const again = await call("grid_size_plan", { apply: true });
  assert.equal((await vaultProject()).mapGrid.keywordGrid["ppf alpharetta"].size, 9, "applying again changes nothing");
  assert.equal(again.applied.length, 3);
  // A grid set by hand on a keyword (set_grid_schedule keywordGrid) is never overwritten by an apply: only Kalraj changes it.
  await call("set_grid_schedule", { keywordGrid: { "window tinting alpharetta": { size: 11 } }, confirm: true });
  const hand = await call("grid_size_plan", { apply: true });
  assert.equal((await vaultProject()).mapGrid.keywordGrid["window tinting alpharetta"].size, 11, "the grid set by hand stays");
  assert.deepEqual(hand.keptTheirOwnGrid, ["window tinting alpharetta"]);
  assert.equal((await vaultProject()).mapGrid.keywordGrid["ppf alpharetta"].size, 9, "the sizes the plan set still apply");
  await call("set_grid_schedule", { keywordGrid: { "window tinting alpharetta": null } });
  // the Setup tab and the pipeline read it back through onboarding_status
  const st = await call("onboarding_status");
  assert.equal(st.gridSizing.services.PPF.settled.size, 9);
  log("  ok");

  log("\n4. The strong percentage is a setting");
  const strict = await call("grid_size_plan", { service: "Ceramic Coating", strongPct: 95 });
  assert.deepEqual(svc(strict, "Ceramic Coating").steps.map((x) => x.strong), [true, false], "at 95% the 9×9 (90%) is no longer strong");
  assert.match(svc(strict, "Ceramic Coating").settledOn, /^9×9, 2 mi apart, zoom 12/, "so it settles there instead of going to the widest step");
  const exact = await call("grid_size_plan", { service: "Ceramic Coating", strongPct: 80 });
  assert.match(svc(exact, "Ceramic Coating").reason, /strong at every step/, "its widest step is exactly 80%: strong, so it is strong all the way");
  const tight = await call("grid_size_plan", { service: "Ceramic Coating", strongPct: 81 });
  assert.match(svc(tight, "Ceramic Coating").reason, /is not at 9×9, 3 mi apart, zoom 11/, "81% makes that last 80% step not strong: it settles on that step because it is the first that is not strong");
  log("  ok");
}

try {
  await main();
  log("\ngrid size MCP checks passed");
} catch (e) {
  console.error(e);
  console.error("--- server log ---\n" + srv.log().slice(-2500));
  process.exitCode = 1;
} finally {
  srv.stop?.();
  setTimeout(() => process.exit(process.exitCode ?? 0), 200);
}
