// Bot v2, first live test (2026-11-15), four problems, against a FAKE Slack, a FAKE OpenAI and fake stored data (Chrome is never launched, nothing is paid):
//   1. "refresh Fick's rankings": no request for the owner from the owner, no client_document, the answer is the facts (last check, schedule, price);
//   2. a document's PDF is a job: while a report PDF holds the PDF maker it waits and arrives, it does not say "the PDF maker is busy";
//   3. "did you really rebuilt the report?" is answered about the REBUILD (No: I sent the stored draft, built …), not about the last request;
//   4. wording: one full stop, singular "1 checklist gap", Search Console numbers are "Search Console average position", ranks are "Google".
// Run: node test/slack_fix1_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MAX_OPENAI_USD_PER_DAY = "5";
const { createSpendGuard } = await import("../server/companionMount.mjs");
const { openSlackStore } = await import("../server/slackStore.mjs");
const { createSlackBot, wantsRankRefresh } = await import("../server/slackBot.mjs");
const { createSlackTools } = await import("../server/slackTools.mjs");
const { createSlackWorkflow } = await import("../server/slackWorkflow.mjs");
const { createJobs } = await import("../server/jobs.mjs");
const { registerPdfJob } = await import("../server/jobKinds.mjs");
const { claimKindOf } = await import("../server/slackTrace.mjs");

const ok = (m) => console.log(`  ✓ ${m}`);
const TOKEN = "xoxb-test-token-1234567890";
const NOW = Date.parse("2026-11-16T07:00:00Z"); // the last full month is October 2026
const BUILT = Date.parse("2026-11-16T06:48:00Z"); // Sun 15 Nov, 10:48 PM Pacific
const CHECKED = Date.parse("2026-11-14T10:00:00Z"); // Sat 14 Nov, 2:00 AM Pacific
const jres = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

// ---- words ---------------------------------------------------------------------------------------------------------------------------
for (const t of ["refresh Fick's rankings", "re-run the rank check for Fick's", "update the positions for nvs", "can you recheck the rankings", "run a new rank check on 407"]) assert.equal(wantsRankRefresh(t), true, t);
for (const t of ["refresh the Fick's report", "how do we rank for tint fresno", "send me the report PDF", "what changed in rankings this month", "refresh Fick's October report pdf"]) assert.equal(wantsRankRefresh(t), false, t);
assert.equal(claimKindOf("did you really rebuilt the report?"), "rebuild");
assert.equal(claimKindOf("are you sure you sent the pdf"), "rebuild" === claimKindOf("x") ? "" : "file");
assert.equal(claimKindOf("did you log it?"), "request");
assert.equal(claimKindOf("did you close the task?"), "task");
assert.equal(claimKindOf("are you sure?"), null);
ok("words: a rankings refresh is told from a report refresh and a plain read; the claim a question asks about is found");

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
const report = { status: "draft", builtAt: BUILT, builds: 66, report: { client: { name: "Fick's Detailing" } } };
const readReport = async (c, m) => (c === "p-ficks" && m === "2026-10" ? report : null);
let buildCalls = 0;
const buildReport = async () => void buildCalls++;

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
const bot = createSlackBot({ store, spend, tools, env: { SLACK_BOT_TOKEN: TOKEN, SLACK_SIGNING_SECRET: "s", OPENAI_API_KEY: "sk-test-openai-key-abcdefghij" }, fetchImpl, sendJson, log: quiet, publicUrl: "https://ranklens.test", now: () => NOW });

const posts = () => slackCalls.filter((c) => c.method === "chat.postMessage").map((c) => c.params.text);
const files = () => slackCalls.filter((c) => c.method === "files.completeUploadExternal").map((c) => ({ thread: c.params.thread_ts, comment: c.params.initial_comment, name: JSON.parse(c.params.files)[0].title }));
const reset = () => ((slackCalls.length = 0), (openaiCalls.length = 0), (openaiScript = []));
let n = 0;
const ask = async (text, { user = "UKALRAJ01", thread } = {}) => {
  n++;
  const ts = `1700004${String(n).padStart(2, "0")}.000100`;
  await bot.processEvent({ authorizations: [{ user_id: "UBOT00001" }], event: { type: "app_mention", user, channel: "C1", ts, text: `<@UBOT00001> ${text}`, ...(thread ? { thread_ts: thread } : {}) } });
  await bot.idle();
  return thread ?? ts;
};

// ---- 1. "refresh Fick's rankings" -----------------------------------------------------------------------------------------------------
{
  reset();
  openaiScript = [callTool("rank_check_info", { project: "Fick's" }), say("Done, I refreshed the rankings and logged a request for you.")];
  await ask("refresh Fick's rankings");
  assert.deepEqual(openaiCalls[0].tool_choice, { type: "function", function: { name: "rank_check_info" } }, "'refresh rankings' forces the facts tool, not a request or a document");
  const text = posts().at(-1);
  assert.match(text, /Fick's Detailing's Google ranks were last checked Sat 14 Nov 2:00 AM PT \(48 checks stored in the last 30 days\)\./);
  assert.match(text, /Scheduled checks are on\. All 12 keywords every 7 days\./);
  assert.match(text, /Nothing is due right now; the next check is due about Sat 21 Nov\./);
  assert.match(text, /The schedule costs about \$3\.60 over 30 days\./);
  assert.match(text, /A fresh paid check is your call in the app \(it spends DataForSEO money\), so I haven't run one\./);
  assert.doesNotMatch(text, /refreshed the rankings|logged a request/, "the AI's own claim is not what is posted");
  assert.equal(store.listRequests().total, 0, "no request was logged for the owner");
  assert.equal(files().length, 0, "no document was made");
  assert.equal(buildCalls, 0);

  // The tool as the TEAM sees it: Kalraj's call, offer to log it for him.
  reset();
  openaiScript = [callTool("rank_check_info", { project: "Fick's" }), say("x")];
  await ask("refresh Fick's rankings please", { user: "UALI00001" });
  assert.match(posts().at(-1), /A fresh paid check is Kalraj Virk's call and I can't run one\. Tell me if you want me to log it for Kalraj Virk\./);
  assert.equal(store.listRequests().total, 0, "asking is not logging: nothing is logged until they say so");
  ok("'refresh Fick's rankings': the facts (last check, schedule, next check, price), nothing logged, no document, the AI's own claim not posted; the team is told it is Kalraj's call");
}
{
  // The owner's own request is never logged for the owner, whatever tool the AI picks (#14 for Kalraj, from Kalraj).
  reset();
  openaiScript = [callTool("log_request", { summary: "Refresh Fick's rankings", client: "Fick's" }), say("Logged it.")];
  await ask("please re-pull the Fick's keyword data");
  assert.match(posts().at(-1), /it would only be a note to yourself, so I haven't logged a request/);
  assert.equal(store.listRequests().total, 0);
  const t = store.traces({ limit: 1 }).traces[0].tools.find((x) => x.name === "log_request");
  assert.equal(t.proof.happened, false);
  assert.equal(t.proof.reason, "owner-self-request");
  // Another person's request is still logged; and the owner asking for something that routes to ANOTHER person still is too.
  reset();
  openaiScript = [callTool("log_request", { summary: "Refresh Fick's rankings", client: "Fick's" }), say("x")];
  await ask("refresh Fick's data please", { user: "UALI00001" });
  assert.equal(store.listRequests().total, 1, "the team's request is logged for Kalraj");
  ok("the owner's own ask is never logged for the owner; the team's still is");
}

// ---- 2. a document's PDF is a job -----------------------------------------------------------------------------------------------------
{
  reset();
  // A report PDF is being made (it holds the PDF maker)…
  openaiScript = [callTool("report_pdf", { project: "Fick's", month: "2026-10" }), say("x")];
  await ask("get me the report please");
  while (!chromeHeld) await new Promise((r) => setTimeout(r, 2));
  assert.match(posts().at(-1), /job [0-9a-f]{8}, DRAFT/, "the report PDF is a job, held by the test");
  // …and a document is asked for meanwhile.
  openaiScript = [callTool("client_document", { project: "Fick's", type: "client snapshot" }), say("x")];
  const t = await ask("make me a client snapshot for Fick's");
  const text = posts().at(-1);
  assert.match(text, /The client snapshot draft for Fick's Detailing is queued as a PDF \(job [0-9a-f]{8}.*\) and will arrive in this thread\./, "queued like report_pdf, not an error");
  assert.doesNotMatch(posts().join("\n"), /busy|Nothing was attached/, "no 'PDF maker is busy' anywhere");
  const docJob = jobs.list({ recent: 5 }).open.find((x) => x.kind === "document_pdf");
  assert.ok(docJob, "the document is a job in the one list");
  assert.equal(docJob.params.clientName, "Fick's Detailing");
  // The report PDF ends; the document waits for the maker (429 → wait), then arrives, once.
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(docAttempts >= 1, "the document tried the maker while it was held");
  releaseChrome();
  const until = async (f) => { for (let i = 0; i < 400 && !f(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(f(), "timed out waiting"); };
  await until(() => files().length >= 2);
  const got = files();
  const doc = got.find((f) => /client snapshot/.test(f.name));
  assert.ok(doc, "the document PDF arrived");
  assert.equal(doc.thread, t, "in the thread it was asked in");
  assert.match(doc.comment, /^DRAFT — for Kalraj to review/);
  assert.ok(got.some((f) => /^DRAFT-/.test(f.name) && !/snapshot/.test(f.name)), "and the report PDF too");
  assert.equal(got.filter((f) => /client snapshot/.test(f.name)).length, 1, "once");
  const finished = jobs.latestFor("document_pdf", "p-ficks", docJob.month);
  assert.equal(finished.state, "done");
  ok("a document's PDF is a job: queued with an id while a report PDF holds the maker, waits for it, arrives once in its thread; never 'PDF maker is busy'");
}

// ---- 3. the re-check answers the claim asked about -----------------------------------------------------------------------------------
{
  reset();
  openaiScript = [callTool("report_pdf", { project: "Fick's", month: "2026-10" }), say("x")];
  const th = await ask("get me the October report please");
  if (releaseChrome) releaseChrome();
  await new Promise((r) => setTimeout(r, 50));
  // Someone's request lands in the same thread afterwards (#1 for Kalraj)…
  reset();
  openaiScript = [callTool("log_request", { summary: "Refresh Fick's data", client: "Fick's" }), say("x")];
  await ask("refresh Fick's data please", { user: "UALI00001", thread: th });
  const requestId = store.listRequests().requests[0].id;
  // …then the owner doubts the rebuild.
  reset();
  openaiScript = [callTool("recheck_last_action", {}), say("Yes, I rebuilt it.")];
  await ask("did you really rebuilt the report?", { thread: th });
  assert.deepEqual(openaiCalls[0].tool_choice, { type: "function", function: { name: "recheck_last_action" } });
  const text = posts().at(-1);
  assert.match(text, /^No\. I didn't rebuild the report\. I (?:sent|queued) the stored draft, built Sun 15 Nov 10:48 PM PT, build 66 \(job [0-9a-f]{8}/, text);
  assert.match(text, /Stored now: Fick's Detailing October 2026 is draft, built Sun 15 Nov 10:48 PM PT \(built 66 times\)\./);
  assert.doesNotMatch(text, new RegExp(`#${requestId}`), "not about the request");
  assert.equal(buildCalls, 0, "no build was ever run: the claim was false");
  // The same question when the rebuild DID happen says yes.
  reset();
  openaiScript = [callTool("refresh_report", { project: "Fick's", month: "2026-10" }), say("x")];
  if (releaseChrome) releaseChrome();
  const th2 = await ask("refresh the Fick's October report");
  if (releaseChrome) releaseChrome();
  reset();
  openaiScript = [callTool("recheck_last_action", {}), say("x")];
  await ask("did you really rebuild it?", { thread: th2 });
  assert.match(posts().at(-1), /^Yes\. Checking the stored report now: Fick's Detailing October 2026 is draft/);
  assert.match(posts().at(-1), /it rebuilt the draft and nothing in its data had changed/);
  // And "did you log it?" with no request logged says No plainly.
  reset();
  openaiScript = [callTool("recheck_last_action", {}), say("x")];
  await ask("did you really log it?", { thread: th2 });
  assert.match(posts().at(-1), /^No\. I didn't log a request\. /);
  ok("'did you really rebuilt the report?' is answered about the rebuild: No (and what I did do: the stored draft, built …), Yes when it happened; a request logged later is not what it answers");
}

// ---- 4. wording ----------------------------------------------------------------------------------------------------------------------
{
  const s1 = workflow.summary(data);
  assert.match(s1, /^Setup: Tracking is ready \(14 of 14\)\. Website:/, "one full stop after the stored setup line");
  assert.ok(!/\.\./.test(s1), "no double period anywhere");
  assert.match(s1, /GBP: 1 checklist gap\. /, "singular");
  const s2 = workflow.summary({ ...data, gbp: { items: [{ status: "lacks" }, { status: "lacks" }] }, website: { cards: [{}], issues: [] }, rankings: { rows: [{}] }, grids: { scans: [{}, {}] } });
  assert.match(s2, /GBP: 2 checklist gaps\. Rankings: 1 stored row\. Map grid: 2 stored scans\./);
  assert.match(s2, /Website: 1 stored page note\./);
  assert.match(workflow.summary({ ...data, setup: { summary: "9 of 14 done" } }), /^Setup: 9 of 14 done\. /, "a setup line without a stop gets one");

  // Search Console average position vs. ranks: told where each number is read.
  const ctx = { fromName: "Kalraj Virk", fromSlackId: "UKALRAJ01", text: "t", isOwner: true };
  const sc = JSON.parse((await tools.run("rank_changes", { project: "Fick's" }, ctx)).text);
  assert.match(sc.howToSay, /SEARCH CONSOLE AVERAGE POSITIONS/);
  assert.match(sc.howToSay, /never "rank"/);
  const tk = JSON.parse((await tools.run("tracked_keywords", { project: "Fick's" }, ctx)).text);
  assert.match(tk.howToSay, /RANKS/);
  assert.match(tk.howToSay, /Google: #3/);
  assert.match(tk.howToSay, /Do not say "on computer and phone"/);
  reset();
  openaiScript = [say("Fick's is at Google: #3 for tint fresno.")];
  await ask("how is Fick's doing this month?");
  const prompt = openaiCalls[0].messages[0].content;
  assert.match(prompt, /Search Console average position/);
  assert.match(prompt, /never "on computer and phone"/);
  assert.doesNotMatch(prompt, /latest positions on computer and phone/);
  assert.match(prompt, /NEVER log a request for the owner from the owner/);
  assert.match(prompt, /NEVER call client_document unless the person asked for a document/);
  const defs = Object.fromEntries(openaiCalls[0].tools.map((t) => [t.function.name, t.function.description]));
  assert.match(defs.rank_changes, /Search Console AVERAGE position/);
  assert.doesNotMatch(defs.tracked_keywords, /computer and on a phone/);
  ok("wording: one full stop, singular '1 checklist gap', Search Console numbers are 'Search Console average position', ranks are 'Google' (tool answers and the prompt say so)");
}

jobs.stop?.();
console.log("slack_fix1_check: all passed");
process.exit(0);
