// Computer AND phone rankings through Claude's tools (docs/PROMPT-DEVICE-TRACKING.md, item 6): set_rank_schedule and update_tracked_keyword
// take "both", run_serp_check plans a check on each device (and uses the CLIENT's device for a keyword with none: it used to skip it),
// list_tracked_keywords stays as LinkMap reads it (`device` one device, fields only added) and says each device's own position.
// A REAL server on a throwaway state directory, no key: nothing can be bought (every run here is a dry run).
// Run: node test/mcp_device_check.mjs        (mcp/node_modules installed)
import assert from "node:assert/strict";
import { startThrowawayServer } from "./lib/throwawayServer.mjs";

const log = (...a) => console.log(...a);
const DAY = 86_400_000;
const PW = "device check";
const P = { id: "p-dev-1", name: "Device Test Detailer", client: null, domain: "dev-test.invalid", rankSchedule: { cadence: "daily", depth: 20 }, createdAt: 1, updatedAt: 1 };
const kw = (query, extra = {}) => ({ id: `${P.id}|${query}`, projectId: P.id, query, status: "active", addedAt: 1, location: "Naples, FL", tier: "money", ...extra });
const organic = (domains) => domains.map((d, i) => ({ type: "organic", rankGroup: i + 1, domain: d, url: `https://${d}/x/`, title: `Title ${d}` }));
const check = (id, keyword, device, at, domains) => ({ id, projectId: P.id, keyword, locationScope: "local", locationName: "Naples,Florida,United States", device, checkedAt: at, depth: 20, items: organic(domains), itemTypes: ["organic"] });

const srv = await startThrowawayServer({ password: PW, env: { RANKLENS_RANK_SCHEDULER: "1" } });
let client;
async function connectMcp() {
  process.env.RANKLENS_URL = srv.base;
  process.env.RANKLENS_PASSWORD = PW;
  const { server } = await import("../mcp/server.mjs");
  const { Client } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js");
  const { InMemoryTransport } = await import("../mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js");
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: "device-check", version: "1" });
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
  else assert.ok(!res.isError, `${name} failed: ${text.slice(0, 800)}`);
  return body;
}
async function table(name) {
  const r = await fetch(`${srv.base}/__vault/tables?names=${name}`, { headers: { cookie: srv.cookie } });
  return (await r.json()).tables[name] ?? [];
}

try {
  const now = Date.now();
  const put = await srv.putVault({
    project: [P],
    trackedKeyword: [kw("ceramic coating naples", { device: "both" }), kw("ppf naples"), kw("tint naples", { device: "mobile" })],
    serpCheck: [
      check("d1", "ceramic coating naples", "desktop", now - 2 * DAY, ["rival.invalid", "dev-test.invalid"]),
      check("d2", "ceramic coating naples", "desktop", now - 1 * DAY, ["dev-test.invalid", "rival.invalid"]),
      check("m1", "ceramic coating naples", "mobile", now - 1 * DAY, ["rival.invalid", "other.invalid", "other2.invalid", "dev-test.invalid"]),
      check("d3", "ppf naples", "desktop", now - 1 * DAY, ["dev-test.invalid"]),
    ],
    workItem: [], playbook: [], annotation: [], gamePlanItem: [], issue: [], linkPlanItem: [], linkBudget: [], linkVendor: [], domainFlag: [], "~tombstones": [],
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const run = await srv.app("POST", `/api/market/run?client=${P.id}&wait=1`); // copies the hand-made checks into the market store (no key: nothing bought)
  assert.equal(run.status, 200, JSON.stringify(run.body));
  assert.equal(run.body.run.mirrored, 4);
  await connectMcp();

  // 1. The roster read: LinkMap's `device` keeps its shape, the new fields say the rest.
  log("\n1. list_tracked_keywords on both devices");
  const t = await call("list_tracked_keywords", { project: P.id });
  const by = (q) => t.keywords.find((k) => k.keyword === q);
  const both = by("ceramic coating naples");
  assert.equal(both.device, "desktop", "`device` stays one device (the first); a value LinkMap never saw would stop its pull");
  assert.equal(both.deviceChoice, "both");
  assert.deepEqual(both.devices, ["desktop", "mobile"]);
  assert.equal(both.google.position, 1, "`google` is the keyword's one check as ever: the computer's for a keyword on both");
  assert.equal(both.google.device, "desktop");
  assert.equal(both.positionByDevice.desktop.position, 1);
  assert.equal(both.positionByDevice.desktop.previous, 2);
  assert.equal(both.positionByDevice.desktop.change, 1, "the computer's move uses the computer's earlier check only");
  assert.equal(both.positionByDevice.mobile.position, 4, "the phone's own position, never mixed with the computer's");
  assert.equal(both.positionByDevice.mobile.device, "mobile");
  assert.equal(both.positionByDevice.mobile.previous, null, "its earlier check is the phone's: none yet");
  const ppf = by("ppf naples");
  assert.equal(ppf.device, null, "no device of its own: null as ever");
  assert.equal(ppf.deviceChoice, null);
  assert.deepEqual(ppf.devices, ["desktop"], "the devices it is checked on, the client's default included");
  assert.equal(ppf.positionByDevice.mobile, null, "no phone check: null, not the computer's");
  const tint = by("tint naples");
  assert.equal(tint.device, "mobile");
  assert.deepEqual(tint.devices, ["mobile"]);
  assert.equal(tint.google, null, "no check of it yet");
  assert.deepEqual(tint.positionByDevice, { desktop: null, mobile: null });
  log("  ok: device is one device, deviceChoice/devices/positionByDevice are added, each device's own position and move");

  // 2. The client's device: both, with the cost before → after.
  log("\n2. set_rank_schedule device both");
  const dry = await call("set_rank_schedule", { project: P.id, cadence: "daily", device: "both", dryRun: true });
  assert.equal(dry.wrote, false);
  assert.ok(dry.plan.after.usd > dry.plan.before.usd, "both costs more");
  assert.ok(dry.plan.after.checks > dry.plan.before.checks, "the checks are counted per device");
  assert.match(dry.plan.devices, /computer and phone/);
  const ask = await call("set_rank_schedule", { project: P.id, cadence: "daily", device: "both" });
  assert.equal(ask.wrote, false, "it spends more: not without confirm");
  assert.match(ask.summary, /pass confirm: true/);
  assert.equal((await table("project"))[0].rankSchedule.device, undefined, "nothing saved yet");
  const saved = await call("set_rank_schedule", { project: P.id, cadence: "daily", device: "both", confirm: true });
  assert.match(saved.summary, /on/);
  assert.equal((await table("project"))[0].rankSchedule.device, "both");
  const rs = await call("rank_schedule", { project: P.id });
  assert.deepEqual(rs.keywords.find((k) => k.keyword === "ppf naples").devices, ["desktop", "mobile"], "a keyword with none follows the client: both");
  assert.deepEqual(rs.keywords.find((k) => k.keyword === "tint naples").devices, ["mobile"]);
  assert.equal(rs.costOver30Days.usd, +(rs.costOver30Days.checks * 0.0012).toFixed(2));
  log("  ok: both on the client, the plan and cost before → after, confirm first, rank_schedule lists each keyword's devices");

  // 3. A keyword's device.
  log("\n3. update_tracked_keyword device both");
  const u = await call("update_tracked_keyword", { project: P.id, keyword: "ppf naples", device: "mobile", dryRun: true });
  assert.equal(u.keyword.device, "mobile");
  await call("update_tracked_keyword", { project: P.id, keyword: "ppf naples", device: "tablet" }, { expectError: true });
  // Both makes the keyword cost twice: a switch that spends on a schedule shows its cost first and saves only with confirm.
  const gated = await call("update_tracked_keyword", { project: P.id, keyword: "tint naples", device: "both" });
  assert.equal(gated.wrote, false, "both raises the cost: not without confirm");
  assert.match(gated.summary, /confirm: true/);
  assert.ok(gated.costOver30Days.after > gated.costOver30Days.before, "the cost before → after");
  assert.equal((await table("trackedKeyword")).find((k) => k.query === "tint naples").device, "mobile", "nothing saved yet");
  const dryBoth = await call("update_tracked_keyword", { project: P.id, keyword: "tint naples", device: "both", dryRun: true });
  assert.equal(dryBoth.keyword.deviceChoice, "both", "a dry run shows the result");
  assert.ok(dryBoth.costOver30Days.after > dryBoth.costOver30Days.before, "and its cost");
  assert.equal((await table("trackedKeyword")).find((k) => k.query === "tint naples").device, "mobile");
  const u2 = await call("update_tracked_keyword", { project: P.id, keyword: "tint naples", device: "both", confirm: true });
  assert.equal(u2.keyword.deviceChoice, "both");
  assert.equal(u2.keyword.device, "desktop");
  assert.equal((await table("trackedKeyword")).find((k) => k.query === "tint naples").device, "both");
  // Back to one device, or a change that costs no more: saved at once.
  const back = await call("update_tracked_keyword", { project: P.id, keyword: "tint naples", device: "mobile" });
  assert.equal(back.keyword.deviceChoice, "mobile");
  assert.ok(back.costOver30Days.after < back.costOver30Days.before, "cheaper: no confirm needed");
  await call("update_tracked_keyword", { project: P.id, keyword: "tint naples", priority: "high" });
  log("  ok: desktop / mobile / both accepted, anything else refused; both shows its cost first and saves only with confirm, one device saves at once");

  // 4. run_serp_check: a check on each device (a dry run: nothing bought), and the client's device.
  log("\n4. run_serp_check plans a check per device");
  const plan = (await call("run_serp_check", { project: P.id, keywords: ["ppf naples"], recheck: true, dryRun: true })).plan;
  assert.deepEqual(plan.groups.map((g) => g.device).sort(), ["desktop", "mobile"], "the client is on both: a keyword with no device of its own is checked on each");
  assert.equal(plan.checks, 2);
  assert.equal(plan.estimatedCostUsd, +(2 * plan.costPerKeywordUsd).toFixed(4));
  const one = (await call("run_serp_check", { project: P.id, keywords: ["ppf naples"], device: "mobile", recheck: true, dryRun: true })).plan;
  assert.deepEqual(one.groups.map((g) => g.device), ["mobile"], "the override keeps its meaning");
  assert.equal(one.checks, 1);
  const bothOver = (await call("run_serp_check", { project: P.id, keywords: ["tint naples"], device: "both", recheck: true, dryRun: true })).plan;
  assert.equal(bothOver.checks, 2, 'the override accepts "both"');
  // Fresh checks are told apart by device: the computer's check of the last 12 hours does not hide the phone's.
  const fresh = (await call("run_serp_check", { project: P.id, keywords: ["ceramic coating naples"], dryRun: true })).plan;
  assert.deepEqual(fresh.groups.map((g) => [g.device, g.keywords]).sort(), [["desktop", ["ceramic coating naples"]], ["mobile", ["ceramic coating naples"]]], "both checked 24 and 24 hours ago: both due");
  // A client on a phone: a keyword with no device of its own is checked on a phone (it was checked on a computer).
  await call("set_rank_schedule", { project: P.id, cadence: "daily", device: "mobile", confirm: true });
  const phoneClient = (await call("run_serp_check", { project: P.id, keywords: ["ppf naples"], recheck: true, dryRun: true })).plan;
  assert.deepEqual(phoneClient.groups.map((g) => g.device), ["mobile"], "a phone client's keyword with no device of its own: a phone check (it was a computer one)");
  log("  ok: both = two checks and twice the cost, the override keeps its meaning and takes both, the client's device is used");
  log("\n5. add_tracked_keyword both");
  // 5. A new keyword. The client is on a phone now, so "both" is two checks where it follows one. Filed, not tracked: nothing spends.
  const filed = await call("add_tracked_keyword", { project: P.id, keyword: "wrap naples", device: "both", track: false });
  assert.equal(filed.keyword.deviceChoice, "both", "filed, not tracked: nothing spends");
  const askAdd = await call("add_tracked_keyword", { project: P.id, keyword: "wrap naples 2", location: "Naples, FL", device: "both" });
  assert.equal(askAdd.wrote, false, "tracking it on both spends twice: confirm first");
  assert.ok(askAdd.costOver30Days.after > askAdd.costOver30Days.before);
  assert.equal((await table("trackedKeyword")).some((k) => k.query === "wrap naples 2"), false, "nothing saved");
  const addOne = await call("add_tracked_keyword", { project: P.id, keyword: "wrap naples 3", device: "mobile" });
  assert.equal(addOne.tracking, true, "one device: tracked at once");
  const addBoth = await call("add_tracked_keyword", { project: P.id, keyword: "wrap naples 2", location: "Naples, FL", device: "both", confirm: true });
  assert.equal(addBoth.keyword.deviceChoice, "both");
  assert.equal(addBoth.tracking, true);
  log("  ok: a new keyword on both shows its cost and saves only with confirm; filed, or on one device, saves at once");
  log("\nMCP device checks passed.");
} finally {
  await srv.stop();
}
process.exit(0);
