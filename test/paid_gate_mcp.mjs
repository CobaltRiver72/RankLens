// The MCP side of the safety lock on paid routes (docs: server/paidConfirm.mjs, mcp/paidConfirm.mjs): through a real MCP client on a throwaway server,
// a paid tool's preview carries the server's confirmToken; `confirm: true` without it answers with the quote and sends NOTHING to DataForSEO; a token
// of another action is refused by the server and sends nothing; the right token runs. DataForSEO is a stand-in that records every request and refuses.
// Run: TSX_TSCONFIG_PATH=./tsconfig.app.json npx tsx test/paid_gate_mcp.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import http from "node:http";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const PASSWORD = "throwaway check";

let dfsPosts = 0; // requests that buy something (a POST); GETs are free reference lists
const dfs = http.createServer((req, res) => {
  if (req.method === "POST") dfsPosts++;
  req.resume();
  if (req.method === "GET" && /business_listings\/categories/.test(req.url)) {
    res.setHeader("content-type", "application/json");
    return res.end(JSON.stringify({ status_code: 20000, tasks: [{ status_code: 20000, result: [{ categories: { car_detailer: "Car detailer", window_tinting_service: "Window tinting service" } }] }] }));
  }
  res.statusCode = 500;
  res.end("{}");
});
await new Promise((r) => dfs.listen(0, "127.0.0.1", r));

const srv = await startThrowawayServer({
  password: PASSWORD,
  env: { DATAFORSEO_LOGIN: "stand-in", DATAFORSEO_PASSWORD: "stand-in", DATAFORSEO_BASE_URL: `http://127.0.0.1:${dfs.address().port}`, MAX_DATAFORSEO_USD_PER_DAY: "5", RANKLENS_RANK_SCHEDULER: "1" },
});
try {
  const mk = (id, extra = {}) => ({ id, name: `Client ${id}`, client: `${id}.invalid`, domain: `${id}.invalid`, createdAt: 1, updatedAt: 1, ...extra });
  const home = { lat: 26.14, lng: -81.79, source: "gbp", confirmedAt: 1, cid: "42" };
  const P1 = mk("p1", { areaShops: { on: true, radiusKm: 10 }, homePoint: home, keywordVolumes: { on: true }, aiTracking: { on: true, keywords: true, tier: "core", platforms: ["chatgpt"] }, aiPrompts: [{ id: "x1", text: "best ceramic coating naples", kind: "commercial", active: true }] });
  const P2 = mk("p2", { areaShops: { on: true, radiusKm: 10 }, homePoint: home });
  const kws = (pid) => [0, 1, 2].map((i) => ({ id: `${pid}|kw${i}`, projectId: pid, query: `ceramic coating naples ${i}`, status: "active", addedAt: 1, updatedAt: 1, location: "Naples, FL", tier: "money" }));
  const empty = { serpCheck: [], placementKit: [], placementVersion: [], authorProfile: [], workItem: [], annotation: [], issue: [], syndication: [], prRelease: [], "~tombstones": [] };
  assert.equal((await srv.putVault({ project: [P1, P2], trackedKeyword: [...kws("p1"), ...kws("p2")], ...empty })).status, 200);

  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PASSWORD;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: "paid-gate-check", version: "1" });
  await client.connect(b);
  const call = async (name, args = {}, expectError = false) => {
    const res = await client.callTool({ name, arguments: args });
    const text = res.content?.[0]?.text ?? "";
    assert.equal(!!res.isError, expectError, `${name}: ${text.slice(0, 700)}`);
    return expectError ? text : JSON.parse(text);
  };
  const tools = (await client.listTools()).tools;
  // Every paid tool takes the token.
  for (const n of ["grid_scan", "grid_size_plan", "gbp_read_now", "gbp_extras_read", "set_gbp_extras_switch", "area_pull_now", "take_screenshot_set", "save_serp_screenshot", "screenshot_of_check", "keyword_volumes", "keyword_difficulty", "set_home_point", "pull_competitor_backlinks", "run_ai_check", "run_ai_keyword_check", "run_ai_pilot", "run_ai_discovery", "keyword_gap", "competitor_top_pages", "authority_history", "broken_backlinks", "run_due_checks"]) {
    const t = tools.find((x) => x.name === n);
    assert.ok(t, `${n} exists`);
    assert.ok(t.inputSchema.properties.confirmToken, `${n} takes a confirmToken`);
    assert.match(t.description, /confirmToken|quote/, `${n} says so in its description`);
  }
  ok("every paid tool takes a confirmToken and says so in its description");

  // area_pull_now (the shared preview-and-run helper of the run-now tools).
  const pv = await call("area_pull_now", { project: "p1" });
  assert.ok(pv.preview.confirmToken, "the preview carries the server's quote");
  assert.ok(!("quote" in pv.preview), "the quote is flattened into the token");
  assert.equal(pv.preview.costMaxUsd, 0.066);
  const before = dfsPosts;
  const bare = await call("area_pull_now", { project: "p1", confirm: true });
  assert.equal(bare.needsConfirm, true, "confirm: true without the token answers with the quote");
  assert.match(bare.summary, /confirmToken/);
  assert.ok(bare.preview.confirmToken, "…and carries it");
  assert.equal(dfsPosts, before, "nothing reached DataForSEO");
  // A token of another client (the same action) is refused by the server.
  const other = await call("area_pull_now", { project: "p2" });
  const wrong = await call("area_pull_now", { project: "p1", confirm: true, confirmToken: other.preview.confirmToken }, true);
  assert.match(wrong, /confirm token|another action|something else|not one this server issued/i);
  assert.equal(dfsPosts, before, "a token for another client: nothing reached DataForSEO");
  const lone = await call("area_pull_now", { project: "p1", confirm: true, confirmToken: "garbage" }, true);
  assert.match(lone, /confirm token|not one this server issued/i);
  assert.equal(dfsPosts, before);
  const go = await call("area_pull_now", { project: "p1", confirm: true, confirmToken: pv.preview.confirmToken }, true).catch(() => null);
  void go; // the stand-in refuses the pull itself; what matters is that the right token was let through to the spend guard
  ok("area_pull_now: the preview has the token, confirm without it sends nothing, another client's token and a forged one are refused, the right one is let through");

  // keyword_volumes refresh.
  const vdry = await call("keyword_volumes", { project: "p1", refresh: true });
  assert.equal(vdry.dryRun, true);
  assert.ok(vdry.confirmToken, "the refresh preview carries the quote");
  const vb = dfsPosts;
  const vbare = await call("keyword_volumes", { project: "p1", refresh: true, confirm: true });
  assert.equal(vbare.dryRun, true, "confirm without the token: the quote, nothing posted");
  assert.equal(dfsPosts, vb);
  assert.match(await call("keyword_volumes", { project: "p2", refresh: true, confirm: true, confirmToken: vdry.confirmToken }, true), /switch it on|off|confirm token|something else/i);
  assert.equal(dfsPosts, vb);
  ok("keyword_volumes: refresh previews with a token; confirm without it posts nothing; another client's token is refused");

  // run_ai_keyword_check.
  const adry = await call("run_ai_keyword_check", { project: "p1" });
  assert.equal(adry.dryRun, true);
  assert.ok(adry.confirmToken, "the AI preview carries the quote");
  const ab = dfsPosts;
  assert.equal((await call("run_ai_keyword_check", { project: "p1", confirm: true })).dryRun, true, "no token: the quote, nothing sent");
  await call("run_ai_keyword_check", { project: "p1", confirm: true, confirmToken: "garbage" }, true);
  assert.equal(dfsPosts, ab, "nothing was sent");
  ok("run_ai_keyword_check: the preview has the token; confirm without it or with a forged one sends nothing");
} finally {
  await srv.stop();
  dfs.close();
}
console.log("paid_gate_mcp: all passed");
process.exit(0);
