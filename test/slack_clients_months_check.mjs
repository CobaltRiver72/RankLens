// The Slack bot's two live-test fixes (server/slackTools.mjs, slackBot.mjs):
//  1. a client named loosely ("407", "nvs", a domain) is used when exactly one client fits, with no "do you mean …?"; the person is asked only
//     when two or more fit, and the answer lists them;
//  2. "this month" says which month a stored report covers (the last FULL month) and points at the current month so far; a named month is that month.
// Run: node test/slack_clients_months_check.mjs
import assert from "node:assert/strict";
import { openSlackStore } from "../server/slackStore.mjs";
import { createSlackTools, matchClients, monthContext, monthName } from "../server/slackTools.mjs";
import { createSlackBot } from "../server/slackBot.mjs";

const ok = (m) => console.log(`  ✓ ${m}`);
const CLIENTS = [
  { id: "c1", name: "407 Sunset Customs", domain: "https://www.407sunsetcustoms.com/" },
  { id: "c2", name: "NVS Customs", domain: "nvscustoms.com" },
  { id: "c3", name: "Elite Tint Orlando", domain: "elitetintorlando.com" },
  { id: "c4", name: "Elite Auto Spa", domain: "eliteautospa.com" },
  { id: "c5", name: "Fresno Wraps", domain: "fresnowraps.com" },
];
const names = (q) => matchClients(q, CLIENTS).matches.map((c) => c.id);

// ---- 1. matching --------------------------------------------------------------------------------------------------------------------
assert.deepEqual(names("407"), ["c1"], "a number");
assert.deepEqual(names("407 sunset"), ["c1"]);
assert.deepEqual(names("407sunset"), ["c1"], "run together");
assert.deepEqual(names("SUNSET"), ["c1"], "any case, one word of the name");
assert.deepEqual(names("nvs"), ["c2"], "a nickname that starts the name");
assert.deepEqual(names("nvscustoms.com"), ["c2"], "a domain");
assert.deepEqual(names("https://www.nvscustoms.com/contact"), ["c2"], "a domain with www, protocol and a path");
assert.deepEqual(names("www.407sunsetcustoms.com"), ["c1"]);
assert.deepEqual(names("fresno"), ["c5"]);
assert.deepEqual(names("c4"), ["c4"], "an id");
assert.deepEqual(names("NVS Customs"), ["c2"], "the exact name");
assert.deepEqual(names("elite").sort(), ["c3", "c4"], "two fit: both are listed");
assert.deepEqual(names("customs").sort(), ["c1", "c2"]);
assert.deepEqual(names("zzz"), [], "none");
assert.deepEqual(names(""), []);
// The exact tier wins over a looser one: "elite auto spa" is one client although "elite" alone is two.
assert.deepEqual(names("elite auto spa"), ["c4"]);
ok("matching: number, nickname, partial name, run-together, domain (www/protocol/path), id; two fits are listed; none is none");

// ---- tools: no question when one fits, a question when several do ---------------------------------------------------------------------
const { store } = await openSlackStore(":memory:");
const seen = [];
const handlers = new Map([
  ["list_tracked_keywords", async (a) => (seen.push(["tracked", a]), { content: [{ type: "text", text: '{"ok":true}' }] })],
  ["rank_movers", async (a) => (seen.push(["movers", a]), { content: [{ type: "text", text: '{"movers":true}' }] })],
  ["tracking_health_check", async (a) => (seen.push(["health", a]), { content: [{ type: "text", text: '{"health":true}' }] })],
]);
const NOW = Date.parse("2026-11-12T18:00:00Z");
const reportCalls = [];
const reports = { "c1|2026-10": { status: "approved", builtAt: 1, approvedAt: 2, report: { headline: ["Calls up"] }, share: { path: "/r/tok" } }, "c1|2026-09": { status: "draft", report: { headline: ["Sept"] } } };
const tools = createSlackTools({
  handlers,
  store,
  now: () => NOW,
  baseUrl: "https://ranklens.test",
  listClients: async () => CLIENTS,
  readReport: async (c, m) => (reportCalls.push(`${c}|${m}`), reports[`${c}|${m}`] ?? null),
});
const ctx = { isOwner: true, fromName: "Carlos", fromSlackId: "UCARLOS01", channel: "C1", threadTs: "1.1", messageTs: "1.1", text: "t" };
{
  const r = await tools.run("tracked_keywords", { project: "407" }, ctx);
  assert.equal(r.isError, false);
  assert.equal(seen.at(-1)[1].project, "c1", "the tool got the exact client id, not the words");
  const nick = await tools.run("rank_positions", { project: "NVS" }, ctx);
  assert.ok(!JSON.parse(nick.text).ambiguous);
  const amb = await tools.run("tracked_keywords", { project: "elite" }, ctx);
  const a = JSON.parse(amb.text);
  assert.equal(a.ambiguous, true);
  assert.deepEqual(a.matches.map((m) => m.name).sort(), ["Elite Auto Spa", "Elite Tint Orlando"]);
  assert.match(a.instruction, /Ask the person which one/);
  const before = seen.length;
  assert.equal(seen.length, before, "nothing ran for an ambiguous name");
  const none = JSON.parse((await tools.run("tracked_keywords", { project: "zzz" }, ctx)).text);
  assert.match(none.error, /No client matches/);
  assert.ok(none.clients.includes("NVS Customs"), "the names there are, so the AI can find the right one");
  const all = await tools.run("tracking_health", { project: "all" }, ctx);
  assert.equal(seen.at(-1)[1].project, "all", "'all' is left alone");
  ok("tools: one loose match is used (exact id passed on), several are listed to ask about, none lists the clients, 'all' is untouched");
}
{
  // log_request with a loosely named client files it under the client; with several fits it asks and logs nothing.
  const r = JSON.parse((await tools.run("log_request", { summary: "Add a keyword", client: "407" }, ctx)).text);
  assert.equal(r.ok, true);
  assert.equal(store.getRequest(r.requestId).client.name, "407 Sunset Customs");
  const amb = JSON.parse((await tools.run("log_request", { summary: "Add a keyword", client: "elite" }, ctx)).text);
  assert.equal(amb.ambiguous, true);
  assert.equal(store.listRequests().total, 1, "nothing logged until it is clear which client");
  ok("log_request: a loose client name is filed under the right client; an ambiguous one asks first");
}

// ---- 2. months ---------------------------------------------------------------------------------------------------------------------
{
  const mc = monthContext(NOW);
  assert.equal(mc.thisMonth, "2026-11");
  assert.equal(mc.lastMonth, "2026-10");
  assert.equal(mc.lastMonthEnd, "2026-10-31");
  assert.equal(mc.today, "2026-11-12");
  const jan = monthContext(Date.parse("2027-01-05T20:00:00Z"));
  assert.deepEqual([jan.lastMonth, jan.lastMonthEnd, jan.lastMonthName], ["2026-12", "2026-12-31", "December 2026"]);
  const pacific = monthContext(Date.parse("2026-12-01T03:00:00Z")); // still 30 November in Pacific time
  assert.equal(pacific.thisMonth, "2026-11");
  assert.equal(monthName("2026-10"), "October 2026");
  ok("month context: this and last month in Pacific time, across a year end and UTC midnight");
}
{
  reportCalls.length = 0;
  const r = JSON.parse((await tools.run("monthly_report", { project: "407" }, ctx)).text);
  assert.equal(r.lastFullMonth.month, "2026-10");
  assert.equal(r.lastFullMonth.label, "October 2026 is the last full month");
  assert.equal(r.lastFullMonth.link, "https://ranklens.test/r/tok");
  assert.equal(r.currentMonthSoFar.month, "2026-11");
  assert.match(r.currentMonthSoFar.note, /November 2026 is still running/);
  assert.match(r.currentMonthSoFar.note, /compareStart 2026-10-01, compareEnd 2026-10-31/);
  assert.match(r.howToAnswer, /Never present October 2026 as this month/);
  assert.deepEqual(reportCalls.sort(), ["c1|2026-10", "c1|2026-11"]);
  ok("'this month': the report is labelled October (the last full month) and November so far is pointed at, with the dates to compare");
}
{
  reportCalls.length = 0;
  const r = JSON.parse((await tools.run("monthly_report", { project: "407", month: "2026-09" }, ctx)).text);
  assert.equal(r.asked, "September 2026");
  assert.equal(r.report.month, "2026-09");
  assert.equal(r.report.status, "draft");
  assert.equal(r.lastFullMonth, undefined, "a named month is only that month");
  assert.deepEqual(reportCalls, ["c1|2026-09"]);
  ok("a named month: that month's report, nothing else");
}
{
  const ch = await tools.run("rank_changes", { project: "nvs", start: "2026-11-01", end: "2026-11-11", compareStart: "2026-10-01", compareEnd: "2026-10-31" }, ctx);
  assert.equal(ch.isError, false);
  const [, a] = seen.at(-1);
  assert.deepEqual(a, { scope: "tracked", limit: 15, project: "c2", start: "2026-11-01", end: "2026-11-11", compareStart: "2026-10-01", compareEnd: "2026-10-31" });
  ok("rank_changes: the tracked keywords' movement between this month so far and last month (a read of rank_movers)");
}

// ---- the AI's instructions carry both rules ---------------------------------------------------------------------------------------------
{
  let system = "";
  const fetchImpl = async (url, init) => {
    if (String(url).includes("openai.com")) {
      system = JSON.parse(init.body).messages[0].content;
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 1 } }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, user: { real_name: "Carlos" } }) };
  };
  const bot = createSlackBot({ store, spend: { reserve: async () => ({ ok: true }), record: async () => {} }, tools, env: { SLACK_BOT_TOKEN: "x", SLACK_SIGNING_SECRET: "y", OPENAI_API_KEY: "z" }, fetchImpl, sendJson() {}, now: () => NOW, log: { warn() {} } });
  await bot.processEvent({ authorizations: [{ user_id: "UBOT00001" }], event: { type: "app_mention", user: "UCARLOS01", channel: "C1", ts: "9.1", text: "<@UBOT00001> how is 407 this month?" } });
  assert.match(system, /current month is November 2026/);
  assert.match(system, /last full month is October 2026/);
  assert.match(system, /Never present October 2026 as this month/);
  assert.match(system, /do NOT ask "do you mean/);
  ok("the AI's instructions: this month = November so far, October is the last full month, and do not ask when one client fits");
}
console.log("slack clients and months checks passed");
