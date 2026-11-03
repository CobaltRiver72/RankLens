// MCP session A §5: the "run now" tools through a real MCP client on a throwaway server. DataForSEO points at a recording stand-in
// that refuses everything, so the check is about WHEN the server is called: a paid tool must send nothing without confirm: true,
// must not run past what is left of the day's ceiling, and must never switch a feature on. Nothing real is reached.
// Run: node test/mcp_run_now_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import http from "node:http";
import { serpCheckCost } from "../src/lib/serp/depth.ts";
import { AI_OVERVIEW_EXTRA } from "../src/lib/dataforseo/prices.ts";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";

// DataForSEO stand-in: counts every request and answers 500.
let dfsCalls = 0; // every request
let dfsPosts = 0; // requests that buy something (a POST); GETs are free reference lists
const dfs = http.createServer((req, res) => {
  dfsCalls++;
  if (req.method === "POST") dfsPosts++;
  req.resume();
  // The free category list the nearby-shops plan needs; everything else is refused.
  if (req.method === "GET" && /business_listings\/categories/.test(req.url)) {
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ status_code: 20000, tasks: [{ status_code: 20000, result: [{ categories: { car_detailer: "Car detailer", window_tinting_service: "Window tinting service" } }] }] }));
  }
  res.statusCode = 500;
  res.end("{}");
});
await new Promise((r) => dfs.listen(0, "127.0.0.1", r));
// A page that links to the client, for the placement re-check.
const PAGE = http.createServer((req, res) => {
  res.setHeader("content-type", "text/html");
  res.end('<html><body><p>Great article.</p><a href="https://p1.invalid/ceramic/">ceramic coating naples</a></body></html>');
});
await new Promise((r) => PAGE.listen(0, "127.0.0.1", r));
const pageUrl = `http://127.0.0.1:${PAGE.address().port}/article`;

const CEILING = 0.006; // dollars a day: three depth-20 first checks (each $0.0018 with the AI Overview) fit, ten do not
const srv = await startThrowawayServer({
  password: PASSWORD,
  env: {
    DATAFORSEO_LOGIN: "stand-in",
    DATAFORSEO_PASSWORD: "stand-in",
    DATAFORSEO_BASE_URL: `http://127.0.0.1:${dfs.address().port}`,
    MAX_DATAFORSEO_USD_PER_DAY: String(CEILING),
    RANKLENS_RANK_SCHEDULER: "1",
    RANKLENS_ALLOW_PRIVATE_FETCH: "1",
    RANKLENS_PLACEMENT_MONITOR: "1",
  },
});
try {
  const mk = (id, name, extra = {}) => ({ id, name, client: `${id}.invalid`, domain: `${id}.invalid`, createdAt: 1, updatedAt: 1, ...extra });
  const kws = (pid, n) => Array.from({ length: n }, (_, i) => ({ id: `${pid}|kw${i}`, projectId: pid, query: `ceramic coating naples ${i}`, status: "active", addedAt: 1, updatedAt: 1, location: "Naples, FL" }));
  const P1 = mk("p1", "Run Now Tint", { rankSchedule: { cadence: "daily", depth: 20 }, linkmapSync: { on: true, since: 1 } });
  const P2 = mk("p2", "Schedule Off");
  const P3 = mk("p3", "Many Keywords", { rankSchedule: { cadence: "daily", depth: 20 } });
  const item = { id: "lp1", projectId: "p1", status: "verified", liveUrl: pageUrl, targetPage: "https://p1.invalid/ceramic/", anchorText: "ceramic coating naples", createdAt: 1, updatedAt: 1 };
  const empty = { serpCheck: [], placementKit: [], placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], syndication: [], prRelease: [], "~tombstones": [] };
  const put = await srv.putVault({ project: [P1, P2, P3], trackedKeyword: [...kws("p1", 3), ...kws("p3", 10)], linkPlanItem: [item], ...empty });
  assert.equal(put.status, 200, JSON.stringify(put.body));

  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "run-now-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 700)}`);
    return expectError ? text : JSON.parse(text);
  };
  const tools = (await client.listTools()).tools.map((t) => t.name);
  for (const n of ["run_due_checks", "gbp_read_now", "area_pull_now", "take_screenshot_set", "placement_recheck", "placement_status", "evidence_run_now", "linkmap_job", "linkmap_scan_now", "linkmap_verify_redirects"]) assert.ok(tools.includes(n), n);
  // The confirmed run above may still be finishing in the server (a retry after the stand-in's refusal): wait until it has gone quiet.
  const settle = async () => {
    for (let last = -1; last !== dfsCalls; ) {
      last = dfsCalls;
      await new Promise((r) => setTimeout(r, 700));
    }
  };
  const spent = async () => (await call("spend_status")).dataforseo.usedUsd;
  // Every keyword here is a first computer check (nothing stored yet), which also asks for the Google AI Overview: +$0.0006.
  const one = serpCheckCost(20) + AI_OVERVIEW_EXTRA;

  // --- run_due_checks: a preview until confirm
  const pv = await call("run_due_checks", { project: "p1" });
  assert.equal(pv.needsConfirm, true);
  assert.equal(pv.preview.due, 3);
  assert.equal(pv.estimatedCostUsd, +(3 * one).toFixed(4));
  assert.equal(pv.spendToday.leftUsd, CEILING);
  assert.equal(pv.switches.mapsSchedule, false);
  assert.match(pv.summary, /Pass confirm: true/);
  assert.equal(pv.wrote, false);
  assert.equal(dfsCalls, 0, "a preview sends nothing to DataForSEO");
  const dry = await call("run_due_checks", { project: "p1", dryRun: true });
  assert.equal(dry.needsConfirm, false);
  assert.match(dry.summary, /^Would /);
  assert.equal(dfsCalls, 0);
  const off = await call("run_due_checks", { project: "p2" });
  assert.equal(off.preview.due, 0);
  assert.match(off.note, /rank schedule is off/);
  assert.ok(off.preview.confirmToken, "the preview carries the server's signed quote");
  assert.match(await call("run_due_checks", { project: "p2", confirm: true }, true), /confirmToken/, "confirm: true alone is refused: the token from the preview is needed");
  assert.equal((await call("run_due_checks", { project: "p2", confirm: true, confirmToken: off.preview.confirmToken })).preview.due, 0, "run now never switches a schedule on");
  assert.equal(((await srv.app("GET", "/__vault/tables?names=project")).body.tables.project).find((x) => x.id === "p2").rankSchedule, undefined);
  ok("run_due_checks: a preview (runs, cost, today's spend left) and nothing sent without confirm; an off schedule stays off");

  // --- over the day's ceiling: refused before anything is sent
  const big = await call("run_due_checks", { project: "p3" });
  assert.equal(big.estimatedCostUsd, +(10 * one).toFixed(4));
  assert.match(big.summary, /more than is left/);
  const refused = await call("run_due_checks", { project: "p3", confirm: true, confirmToken: big.preview.confirmToken }, true);
  assert.match(refused, /only \$0\.005 is left|only \$0\.00 is left|is left of today's/);
  assert.equal(dfsCalls, 0, "refused before the server was asked");
  ok("run_due_checks: confirm is refused when the cost is more than what is left today, before anything is sent");

  // --- confirm: the server is asked, through its spend guard
  assert.equal(dfsCalls, 0);
  assert.match(await call("run_due_checks", { project: "p1", confirm: true }, true), /confirmToken/, "no token, no run");
  assert.equal(dfsCalls, 0, "refused before anything reached DataForSEO");
  const go = await call("run_due_checks", { project: "p1", confirm: true, confirmToken: pv.preview.confirmToken });
  assert.equal(go.wrote, true);
  assert.equal(go.result.summary.due, 3);
  assert.ok(dfsCalls > 0, "with confirm the server did go to DataForSEO");
  ok("run_due_checks: with confirm the run goes through the server");

  // --- the other paid ones: switched off for the client, so they refuse and spend nothing
  await settle();
  const posts0 = dfsPosts;
  const used0 = await spent();
  assert.match(await call("gbp_read_now", { project: "p1" }, true), /off/i);
  assert.match(await call("gbp_read_now", { project: "p1", confirm: true }, true), /off/i);
  assert.match(await call("area_pull_now", { project: "p1", confirm: true }, true), /off/i);
  assert.match(await call("take_screenshot_set", { project: "p1", confirm: true }, true), /off/i);
  const rows = (await srv.app("GET", "/__vault/tables?names=project")).body.tables.project.find((x) => x.id === "p1");
  assert.equal(rows.gbpTracking, undefined);
  assert.equal(rows.areaShops, undefined);
  assert.equal(rows.reportShots, undefined);
  assert.equal(dfsPosts, posts0, "nothing was bought (a free reference list may be read)");
  assert.equal(await spent(), used0, "nothing was spent");
  ok("gbp_read_now, area_pull_now, take_screenshot_set: refused while their switch is off, which they never turn on; nothing sent or spent");

  // --- the same three with their switches on: a preview without confirm
  const ON = mk("p1", "Run Now Tint", {
    rankSchedule: { cadence: "daily", depth: 20 },
    linkmapSync: { on: true, since: 1 },
    gbpTracking: { on: true, reviews: true, posts: true },
    areaShops: { on: true, radiusKm: 10 },
    reportShots: { on: true, max: 2 },
    homePoint: { lat: 26.14, lng: -81.79, source: "gbp", confirmedAt: 1, cid: "42" },
  });
  assert.equal((await srv.putVault({ project: [ON, P2, P3], trackedKeyword: [...kws("p1", 3), ...kws("p3", 10)], linkPlanItem: [item], ...empty })).status, 200);
  await settle();
  const before = dfsPosts;
  for (const [tool, key] of [["gbp_read_now", "costUsd"], ["area_pull_now", "costMaxUsd"], ["take_screenshot_set", "costUsd"]]) {
    const r = await call(tool, { project: "p1" });
    assert.equal(r.needsConfirm, true, tool);
    assert.equal(typeof r.preview[key], "number", `${tool} preview has ${key}: ${JSON.stringify(r.preview)}`);
    assert.equal(r.spendToday.ceilingUsd, CEILING);
    assert.equal(r.wrote, false);
  }
  assert.equal(dfsPosts, before, "no preview bought anything");
  ok("gbp_read_now, area_pull_now, take_screenshot_set: with the switch on, a preview with the cost until confirm; nothing sent");

  // --- placements
  const st = await call("placement_status");
  assert.equal(typeof st.dueAfterDays, "number");
  await call("placement_recheck", {}, true);
  await call("placement_recheck", { id: "lp1", all: true }, true);
  await call("placement_recheck", { id: "no-such" }, true);
  const ppv = await call("placement_recheck", { id: "lp1" });
  assert.equal(ppv.needsConfirm, true);
  assert.equal(ppv.placements, 1);
  assert.equal(ppv.indexChecksAtMost, 1);
  assert.equal(ppv.estimatedCostUsd, 0.002);
  assert.equal((await call("placement_recheck", { project: "p1", dryRun: true })).placements, 1);
  assert.equal((await call("placement_recheck", { project: "p2" })).placements, 0);
  await settle();
  const postsP = dfsPosts;
  const prun = await call("placement_recheck", { id: "lp1", confirm: true });
  assert.equal(prun.result.checked, 1, JSON.stringify(prun));
  // The 3 checks above used $0.0054 of the $0.006 day, so the $0.002 index check does not fit: the guard skips it, the page fetch still happens.
  assert.equal(dfsPosts, postsP, "the spend guard kept the index check from buying past the ceiling");
  ok("placement_recheck: exactly one mode, a preview with the cost, a confirmed re-check fetches the page, and the spend guard keeps the index check inside the ceiling");

  // --- evidence
  const evDry = await call("evidence_run_now", { project: "p1", dryRun: true });
  assert.match(evDry.summary, /^Would /);
  const ev = await call("evidence_run_now", { project: "p1" });
  assert.equal(typeof ev.run.created, "number");
  ok("evidence_run_now: dry run explains, the run reports what it created and marked");

  // --- LinkMap
  await call("linkmap_scan_now", { project: "p2", dryRun: true }, true);
  const scanDry = await call("linkmap_scan_now", { project: "p1", dryRun: true });
  assert.match(scanDry.summary, /^Would /);
  const scan = await call("linkmap_scan_now", { project: "p1" });
  assert.match(scan.summary, /Scan done/);
  const made = await srv.app("POST", "/api/linkmap/jobs?client=p1", { kind: "score_page", subject: { pageUrl: "https://p1.invalid/ceramic/" } });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  const jobId = made.body.job.id;
  const cdry = await call("linkmap_job", { project: "p1", jobId, action: "cancel", dryRun: true });
  assert.equal(cdry.changes[0].after, "cancelled");
  assert.equal((await srv.app("GET", "/api/linkmap/queue?client=p1")).body.jobs.find((j) => j.id === jobId).status, "queued", "dry run changes nothing");
  await call("linkmap_job", { project: "p1", jobId, action: "retry" }, true);
  const cancelled = await call("linkmap_job", { project: "p1", jobId, action: "cancel" });
  assert.equal(cancelled.job.status, "cancelled");
  const retried = await call("linkmap_job", { project: "p1", jobId, action: "retry" });
  assert.equal(retried.job.status, "queued");
  await call("linkmap_job", { project: "p1", jobId: "nope", action: "cancel" }, true);
  const vdry = await call("linkmap_verify_redirects", { project: "p1", dryRun: true });
  assert.equal(typeof vdry.redirectsToTrace, "number");
  const v = await call("linkmap_verify_redirects", { project: "p1" });
  assert.equal(v.checked, 0);
  ok("linkmap_scan_now, linkmap_job (cancel/retry with the state rules), linkmap_verify_redirects: dry runs change nothing, an off switch is refused");
} finally {
  await srv.stop();
  dfs.close();
  PAGE.close();
}
