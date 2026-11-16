// Bot v2, third live test (2026-11-16): a rebuild ask gets a rebuild first, then the PDF of what it produced; a rebuild says "Rebuilding…" while it works; the
// schedule line is grouped by count. Against a FAKE Slack, a FAKE OpenAI and fake stored data (Chrome is never launched, nothing is paid).
// Run: node test/slack_fix3_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MAX_OPENAI_USD_PER_DAY = "5";
const { createSpendGuard } = await import("../server/companionMount.mjs");
const { openSlackStore } = await import("../server/slackStore.mjs");
const { createSlackBot, holdLine } = await import("../server/slackBot.mjs");
const { createSlackTools, REPORT_HOLD } = await import("../server/slackTools.mjs");
const { createSlackWorkflow } = await import("../server/slackWorkflow.mjs");
const { createJobs } = await import("../server/jobs.mjs");
const { registerPdfJob } = await import("../server/jobKinds.mjs");
const { wantsReportRefresh } = await import("../server/slackTrace.mjs");

const ok = (m) => console.log(`  ✓ ${m}`);
const TOKEN = "xoxb-test-token-1234567890";
const NOW = Date.parse("2026-11-16T07:00:00Z");
const BUILT = Date.parse("2026-11-16T06:48:00Z"); // Sun 15 Nov, 10:48 PM Pacific
const CHECKED = Date.parse("2026-11-14T10:00:00Z");
const jres = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

// ---- words ---------------------------------------------------------------------------------------------------------------------------
for (const t of ["send me Fick's report \"Refreshed/Rebuilt\" one", "Refresh Buffalo report, please", "rebuild Fick's report then send the PDF", "send me the report refreshed", "update the draft for nvs", "fresh report for Fick's", "Refresh/Rebuild the report", "the report, rebuilt, please", "re-run the October report", "give me the PDF, a fresh one"]) assert.equal(wantsReportRefresh(t), true, t);
for (const t of ["when was the report rebuilt?", "send me the October report", "any update on the report?", "what's the last refreshed time of the report", "refresh Fick's rankings", "how is the report looking", "send me the report PDF", "was the draft updated"]) assert.equal(wantsReportRefresh(t), false, t);
assert.equal(holdLine("Refresh Buffalo report, please"), "♻️ Rebuilding the report…");
assert.equal(holdLine("send me the Fick's report PDF"), REPORT_HOLD, "a plain send is still 'Pulling the report…'");
ok("words: refresh, refreshed, rebuild, rebuilt, re-run, update, fresh, in either order with report/draft/PDF; questions about a past rebuild are not asks; a rebuild's hold line says 'Rebuilding'");

// ---- a world -------------------------------------------------------------------------------------------------------------------------
const slackCalls = [];
const openaiCalls = [];
let openaiScript = [];
const users = { UKALRAJ01: "Kalraj Virk", UALI00001: "Ali Asghar", UBOT00001: "RankLens" };
const fetchImpl = async (url, init = {}) => {
  const u = new URL(url);
  if (u.hostname === "slack.com") {
    const method = u.pathname.replace("/api/", "");
    const ct = init.headers?.["content-type"] ?? "";
    const params = init.method === "POST" ? (ct.includes("json") ? JSON.parse(init.body) : Object.fromEntries(new URLSearchParams(init.body))) : Object.fromEntries(u.searchParams);
    slackCalls.push({ method, params });
    if (method === "users.info") return jres({ ok: true, user: { real_name: users[params.user] ?? params.user } });
    if (method === "conversations.replies") return jres({ ok: true, messages: [] });
    if (method === "auth.test") return jres({ ok: true, user_id: "UBOT00001" });
    if (method === "chat.postMessage") return jres({ ok: true, ts: `9.${slackCalls.length}` });
    if (method === "files.getUploadURLExternal") return jres({ ok: true, upload_url: "https://files.slack.test/upload/abc", file_id: "F0001" });
    if (method === "files.completeUploadExternal") return jres({ ok: true, files: [{ id: "F0001" }] });
    return jres({ ok: true });
  }
  if (u.hostname === "files.slack.test") return jres({});
  if (u.hostname === "api.openai.com") {
    openaiCalls.push(JSON.parse(init.body));
    const next = openaiScript.shift();
    assert.ok(next, "the AI was called when the test did not expect it");
    return jres(next);
  }
  throw new Error(`unexpected call ${url}`);
};
const say = (content) => ({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }], usage: { prompt_tokens: 500, completion_tokens: 50 } });
const callTool = (name, args) => ({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: `call_${name}_${openaiCalls.length}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] }, finish_reason: "tool_calls" }], usage: { prompt_tokens: 600, completion_tokens: 30 } });

const clients = [{ id: "p-ficks", name: "Fick's Detailing", domain: "ficksdetailing.com" }];
const report = { status: "draft", builtAt: BUILT, builds: 67, report: { client: { name: "Fick's Detailing" } } };
const readReport = async (c, m) => (c === "p-ficks" && m === "2026-10" ? report : null);
let buildCalls = 0;
let nextData = null; // set to make the next build change the draft
let buildDelayMs = 0;
const buildReport = async () => {
  buildCalls++;
  if (buildDelayMs) await new Promise((r) => setTimeout(r, buildDelayMs));
  if (nextData) Object.assign(report, { builtAt: nextData, builds: report.builds + 1 }); // an unchanged build leaves the stored draft exactly as it was
  nextData = null;
};

// The PDF maker: one Chrome. A report PDF holds it until the test lets go; the document maker finds it busy (429) while it is held.
let chromeHeld = false;
let releaseChrome = null;
let docAttempts = 0;
const reportPdfMaker = async (c, m) => {
  chromeHeld = true;
  await new Promise((r) => (releaseChrome = r));
  chromeHeld = false;
  return { bytes: Buffer.from(`%PDF report ${c} ${m}`), stored: report };
};
const documentPdfMaker = async () => {
  docAttempts++;
  if (chromeHeld) throw Object.assign(new Error("busy"), { status: 429 });
  return Buffer.from("%PDF document");
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-slack-fix1-"));
const spend = createSpendGuard(dir);
const quiet = { warn() {}, log() {}, error() {} };
const sendJson = (res, code, body) => ((res.code = code), (res.body = body), true);
const { store } = await openSlackStore(":memory:");
store.setTeamMember({ slackId: "UKALRAJ01", name: "Kalraj Virk", role: "owner" });
store.setTeamMember({ slackId: "UALI00001", name: "Ali Asghar", role: "team", does: "clients and team" });
const jobs = createJobs({ db: store.db, now: () => NOW, log: quiet });
registerPdfJob(jobs, { makePdf: reportPdfMaker, waitMs: 1 });
jobs.start?.();
let data = { setup: { summary: "Tracking is ready (14 of 14)." }, gbp: { items: [{ label: "Add services", status: "lacks" }] }, website: { cards: [] }, rankings: { rows: [] }, grids: { scans: [] } };
const workflow = createSlackWorkflow({ store, listClients: async () => clients, readClient: async () => structuredClone(data), readReport, buildReport, makePdf: documentPdfMaker, now: () => NOW });
const j = (o) => ({ content: [{ type: "text", text: JSON.stringify(o) }] });
const handlers = new Map([
  ["rank_schedule", async () => j({ schedule: { cadence: "weekly" }, costOver30Days: { usd: 3.6 }, keywordSummary: { tracking: 12, checkedEvery: { "every 7 days": 12 } }, dueNow: { keywords: 0, costUsd: 0 } })],
  ["list_serp_checks", async () => j({ total: 48, checks: [{ keyword: "tint fresno", device: "mobile", checkedAt: new Date(CHECKED - 3600_000).toISOString() }, { keyword: "ppf fresno", device: "mobile", checkedAt: new Date(CHECKED).toISOString() }] })],
  ["rank_movers", async () => j({ rows: [{ keyword: "tint fresno", from: 19.7, to: 19.9 }] })],
  ["list_tracked_keywords", async () => j({ total: 1, keywords: [{ keyword: "tint fresno", mobile: 3, desktop: 4 }] })],
]);
const tools = createSlackTools({ handlers, store, workflow, baseUrl: "https://ranklens.test", listClients: async () => clients, readReport, jobs: () => jobs, pdfRetry: { waitMs: 5, tries: 2000 }, now: () => NOW });
const bot = createSlackBot({ holdAfterMs: 15, store, spend, tools, env: { SLACK_BOT_TOKEN: TOKEN, SLACK_SIGNING_SECRET: "s", OPENAI_API_KEY: "sk-test-openai-key-abcdefghij" }, fetchImpl, sendJson, log: quiet, publicUrl: "https://ranklens.test", now: () => NOW });

const posts = () => slackCalls.filter((c) => c.method === "chat.postMessage").map((c) => c.params.text);
const files = () => slackCalls.filter((c) => c.method === "files.completeUploadExternal").map((c) => ({ thread: c.params.thread_ts, comment: c.params.initial_comment, name: JSON.parse(c.params.files)[0].title }));
const reset = () => ((slackCalls.length = 0), (openaiCalls.length = 0), (openaiScript = []));
let n = 0;


const updates = () => slackCalls.filter((c) => c.method === "chat.update").map((c) => c.params.text);
const ask = async (text, { user = "UKALRAJ01", thread, mention = true } = {}) => {
  n++;
  const ts = `1700006${String(n).padStart(2, "0")}.000100`;
  const event = mention ? { type: "app_mention", user, channel: "C1", ts, text: `<@UBOT00001> ${text}`, ...(thread ? { thread_ts: thread } : {}) } : { type: "message", channel_type: "channel", user, channel: "C1", ts, text, thread_ts: thread };
  await bot.processEvent({ authorizations: [{ user_id: "UBOT00001" }], event });
  await bot.idle();
  return thread ?? ts;
};
const until = async (f) => { for (let i = 0; i < 400 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(f(), "timed out waiting"); };

// ---- 1. a rebuild ask gets a rebuild first, then the PDF of what it produced -------------------------------------------------------------
{
  reset();
  // Before, this went to the PDF only (build 67 sent, nothing said). Now the first call is FORCED to be the rebuild (OpenAI obeys tool_choice: the script is what it answers).
  openaiScript = [callTool("refresh_report", { project: "Fick's", month: "2026-10" }), say("Here is the report.")];
  await ask('send me Fick\'s report "Refreshed/Rebuilt" one');
  assert.deepEqual(openaiCalls[0].tool_choice, { type: "function", function: { name: "refresh_report" } }, "'Refreshed/Rebuilt' forces refresh_report first");
  assert.equal(buildCalls, 1, "the rebuild ran");
  const text = posts().at(-1);
  assert.match(text, /^I rebuilt Fick's Detailing October 2026: nothing in its data changed since Sun 15 Nov 10:48 PM PT, so it's the same draft \(built 67 times\)\./);
  assert.match(text, /\(job [0-9a-f]{8}, DRAFT; stored draft built Sun 15 Nov 10:48 PM PT, build 67\)/, "then the PDF job of what it produced, with its id");
  assert.equal(report.builds, 67, "no change: the stored draft is as it was");

  // The data changed: said plainly, with the new build.
  reset();
  nextData = BUILT + 3600_000;
  openaiScript = [callTool("refresh_report", { project: "Fick's", month: "2026-10" }), say("x")];
  await ask("Rebuilt report for Fick's please, then send it");
  const t2 = posts().at(-1);
  assert.match(t2, /^I rebuilt Fick's Detailing October 2026 just now: its data changed, so this is a new draft, built Sun 15 Nov 11:48 PM PT \(built 68 times\) \(it was built Sun 15 Nov 10:48 PM PT \(built 67 times\)\)\./);
  assert.match(t2, /stored draft built Sun 15 Nov 11:48 PM PT, build 68\)/, "the PDF is of the NEW build");
  ok("'send me the report \"Refreshed/Rebuilt\" one' rebuilds first and says which case it was (nothing changed / rebuilt just now, build 68), then queues the PDF of what the rebuild produced");
}
{
  // Both phrasings take the same path: refresh_report forced, same wording.
  for (const text of ["Refresh/Rebuild the report", "refresh Fick's report", "the Fick's report, rebuilt please", "re-run the October report for Fick's"]) {
    reset();
    openaiScript = [callTool("refresh_report", { project: "Fick's", month: "2026-10" }), say("x")];
    await ask(text);
    assert.deepEqual(openaiCalls[0].tool_choice, { type: "function", function: { name: "refresh_report" } }, text);
    assert.match(posts().at(-1), /^I rebuilt Fick's Detailing October 2026/, text);
  }
  ok("every phrasing of a rebuild ask takes the same path: refresh_report forced, the same wording");
}

// ---- 2. a slow rebuild in a thread, no @: "Rebuilding…" while it works, the answer replaces it -----------------------------------------------
{
  reset();
  buildDelayMs = 120;
  openaiScript = [callTool("refresh_report", { project: "Fick's", month: "2026-10" }), say("x")];
  const thread = "1700000000.000100";
  store.rememberThread("C1", thread); // the bot has already answered in this thread
  await ask("Refresh Fick's report, please", { thread, mention: false });
  buildDelayMs = 0;
  assert.match(posts()[0], /Rebuilding the report/, "the hold line says Rebuilding, not Pulling");
  assert.ok(!posts().some((t) => /Pulling the report/.test(t)), "never 'Pulling the report…' for a rebuild");
  const last = updates().at(-1) ?? posts().at(-1);
  assert.match(last, /^I rebuilt Fick's Detailing October 2026/, "the answer replaces the hold line");
  const tr = store.traces({ limit: 1 }).traces[0];
  const call = tr.tools.find((t) => t.name === "refresh_report");
  assert.ok(call.ms >= 100, `the trace records how long the rebuild took (${call.ms} ms): a slow rebuild is visible there`);
  assert.equal(tr.answer.outcome, "answered");
  ok("a rebuild asked without an @ in a thread: 'Rebuilding the report…' while it works, then the answer replaces it; the trace has the tool's time");
}

// ---- 3. the schedule line, grouped by count -----------------------------------------------------------------------------------------
{
  const call = async (every) => {
    handlers.set("rank_schedule", async () => j({ schedule: { cadence: "weekly" }, costOver30Days: { usd: 3.6 }, keywordSummary: { tracking: 50, checkedEvery: every }, dueNow: { keywords: 0, costUsd: 0 } }));
    return JSON.parse((await tools.run("rank_check_info", { project: "Fick's" }, { fromName: "Kalraj", fromSlackId: "UKALRAJ01", text: "refresh rankings", isOwner: true })).text).exactReply;
  };
  let r = await call({ "every 7 days": 30, "every 14 days (its own)": 12, "every 7 days (its own)": 5, "every 30 days (its own)": 3, "not scheduled": 2 });
  assert.match(r, /Scheduled checks are on\. Most keywords every 7 days; 12 every 14 days; 3 every 30 days\./);
  assert.doesNotMatch(r, /its own/);
  r = await call({ "every 7 days": 12 });
  assert.match(r, /Scheduled checks are on\. All 12 keywords every 7 days\./);
  r = await call({ "every 14 days (its own)": 5, "every 7 days": 5 });
  assert.match(r, /Scheduled checks are on\. 5 every 7 days; 5 every 14 days\./, "no majority: counts only, in order");
  assert.match(r, /next check is due about Sat 21 Nov/, "the next-check line still reads the shortest cadence");
  ok("schedule line: grouped by count ('Most keywords every 7 days; 12 every 14 days; 3 every 30 days.'), '(its own)' left out");
}
jobs.stop?.();
console.log("slack_fix3_check: all passed");
process.exit(0);
