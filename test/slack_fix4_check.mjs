// Bot v2, fourth live test (2026-11-16), three bugs from one thread: "Log hunchotints.com/window-tinting Schema Update today" (DONE work: it is recorded on the
// Work Log, not logged as a request for Kalraj), the 72-second timeout (a request now reads only what it needs and answers in a moment), and the stray "I couldn't make
// the PDF" line (no snapshot PDF is queued for a request). Against a FAKE Slack, a FAKE OpenAI and an in-memory vault (nothing is paid).
// Run: node test/slack_fix4_check.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.MAX_OPENAI_USD_PER_DAY = "5";
const { createSpendGuard } = await import("../server/companionMount.mjs");
const { openSlackStore } = await import("../server/slackStore.mjs");
const { createSlackBot } = await import("../server/slackBot.mjs");
const { createSlackTools, matchClients } = await import("../server/slackTools.mjs");
const { createSlackWorkflow } = await import("../server/slackWorkflow.mjs");
const { createSlackWorkLog } = await import("../server/slackWork.mjs");
const { createJobs } = await import("../server/jobs.mjs");
const { wantsLogDone } = await import("../server/slackTrace.mjs");

const ok = (m) => console.log(`  ✓ ${m}`);
const TOKEN = "xoxb-test-token-1234567890";
const NOW = Date.parse("2026-11-16T13:29:00Z"); // 5:29 AM Pacific, Mon 16 Nov
const jres = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

// ---- words ---------------------------------------------------------------------------------------------------------------------------
for (const t of ["Log hunchotints.com/window-tinting Schema Update today", "log that we did the title update for Fick's today", "record the schema work on hunchotints.com/x done", "Log ficksdetailing.com/tint redirect done yesterday"]) assert.equal(wantsLogDone(t), true, t);
for (const t of ["can you log inside the ranklens?", "log a request for Kalraj to add a keyword", "how do I log in", "what did we log this month?", "log the keywords"]) assert.equal(wantsLogDone(t), false, t);
{
  const clients = [{ id: "p-hun", name: "Huncho Tints", domain: "hunchotints.com" }, { id: "p-fick", name: "Fick's Detailing", domain: "ficksdetailing.com" }];
  const t0 = performance.now();
  const r = matchClients("hunchotints.com", clients);
  assert.deepEqual(r.matches.map((c) => c.name), ["Huncho Tints"]);
  assert.equal(r.how, "exact");
  assert.equal(matchClients("https://www.hunchotints.com/window-tinting", clients).matches.length, 1, "a page address finds the client too");
  assert.ok(performance.now() - t0 < 50, "the client lookup by domain is in memory: it is not what took 72 s");
}
ok("words: 'Log <page> <work> today' is done work; a request, a question and 'log in' are not; a domain matches its client at once");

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
    if (method === "conversations.open") return jres({ ok: true, channel: { id: "D9" } });
    return jres({ ok: true });
  }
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

const clients = [{ id: "p-hun", name: "Huncho Tints", domain: "hunchotints.com" }];
// An in-memory vault with the real shape: read(names) → { mtimeMs, tables }, patch(ops, baseMtime) → { ok, status } (412 when the base is stale).
const vault = {
  mtimeMs: 1,
  rows: [],
  async read() { return { mtimeMs: this.mtimeMs, tables: { workItem: structuredClone(this.rows) } }; },
  async patch(ops, base) {
    if (base !== this.mtimeMs) return { ok: false, status: 412 };
    for (const o of ops) if (o.op === "insert" && !this.rows.some((r) => r.id === o.row.id)) this.rows.push(o.row);
    this.mtimeMs++;
    return { ok: true, status: 200 };
  },
};
let locked = null; // a sentence when tracking is not ready
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ranklens-slack-fix4-"));
const spend = createSpendGuard(dir);
const quiet = { warn() {}, log() {}, error() {} };
const sendJson = (res, code, body) => ((res.code = code), (res.body = body), true);
const { store } = await openSlackStore(":memory:");
store.setTeamMember({ slackId: "UKALRAJ01", name: "Kalraj Virk", role: "owner" });
store.setTeamMember({ slackId: "UALI00001", name: "Ali Asghar", role: "team", does: "website team lead" });
const jobs = createJobs({ db: store.db, now: () => NOW, log: quiet });
const reads = [];
const readClient = async (id, options) => (reads.push({ id, options }), { info: { missing: [], gbpLink: "https://maps.google.com/x" }, gbpLink: "https://maps.google.com/x", gbpAccess: true, setup: { summary: "Tracking is ready (14 of 14).", items: [] }, gbp: { items: [] } });
const workflow = createSlackWorkflow({ store, listClients: async () => clients, readClient, readReport: async () => null, buildReport: async () => {}, makePdf: async () => Buffer.from("%PDF"), now: () => NOW });
const logWork = createSlackWorkLog({ store, vault, now: () => NOW, assertAllowed: async () => { if (locked) throw new Error(locked); } });
const tools = createSlackTools({ handlers: new Map(), store, workflow, logWork, baseUrl: "https://ranklens.test", listClients: async () => clients, readReport: async () => null, jobs: () => jobs, now: () => NOW });
const bot = createSlackBot({ store, spend, tools, env: { SLACK_BOT_TOKEN: TOKEN, SLACK_SIGNING_SECRET: "s", OPENAI_API_KEY: "sk-test-openai-key-abcdefghij" }, fetchImpl, sendJson, log: quiet, publicUrl: "https://ranklens.test", now: () => NOW });

const posts = () => slackCalls.filter((c) => c.method === "chat.postMessage").map((c) => c.params.text);
const reset = () => ((slackCalls.length = 0), (openaiCalls.length = 0), (openaiScript = []));
let n = 0;
const ask = async (text, { user = "UKALRAJ01", thread } = {}) => {
  n++;
  const ts = `1700007${String(n).padStart(2, "0")}.000100`;
  await bot.processEvent({ authorizations: [{ user_id: "UBOT00001" }], event: { type: "app_mention", user, channel: "C1", ts, text: `<@UBOT00001> ${text}`, ...(thread ? { thread_ts: thread } : {}) } });
  await bot.idle();
  return thread ?? ts;
};

// ---- 1. "Log <page> <work> today" is DONE work ---------------------------------------------------------------------------------------
let thread;
{
  reset();
  // The AI's habit was log_request (a note for Kalraj, from Kalraj). The first call is now forced to be log_done_work.
  openaiScript = [callTool("log_done_work", { project: "hunchotints.com", kind: "schema", page: "hunchotints.com/window-tinting", work: "Schema Update" }), say("Logged a request for Kalraj.")];
  thread = await ask("Log hunchotints.com/window-tinting Schema Update today");
  assert.deepEqual(openaiCalls[0].tool_choice, { type: "function", function: { name: "log_done_work" } });
  assert.equal(vault.rows.length, 1, "one work item was written");
  const w = vault.rows[0];
  assert.equal(w.projectId, "p-hun");
  assert.equal(w.kind, "schema");
  assert.equal(w.status, "done");
  assert.equal(w.doneOn, "2026-11-16", "done today (Pacific)");
  assert.equal(w.subjectKind, "page");
  assert.equal(w.subjectValue, "https://hunchotints.com/window-tinting");
  assert.equal(w.createdBy, "slack:UKALRAJ01", "by the person who asked");
  assert.match(w.title, /^Schema markup: Schema Update$/);
  assert.match(w.evidence, /Kalraj Virk logged this as done in Slack on 2026-11-16/);
  assert.equal(w.area, "onpage");
  const text = posts().at(-1);
  assert.match(text, /^Logged as done: Schema markup: Schema Update for Huncho Tints, https:\/\/hunchotints\.com\/window-tinting, done 2026-11-16 \(work item [0-9a-f]{8}, by Kalraj Virk\)\. It shows in RankLens under Huncho Tints → Work Log\.$/);
  assert.doesNotMatch(text, /request for Kalraj|cannot log/i, "the AI's own wrong words are not what is posted");
  assert.equal(store.listRequests().total, 0, "no request, for Kalraj or anyone");
  const call = store.traces({ limit: 1 }).traces[0].tools.find((t) => t.name === "log_done_work");
  assert.equal(call.proof.happened, true);
  assert.equal(call.proof.itemId, w.id);
  assert.equal(call.outcome, "done");
  ok("'Log <page> <work> today': a done work item on the client's Work Log (kind, page, today, by the asker), the answer proves it (item id, client, page, date); no request is logged");
}
{
  // The same words again: one item (a retry or a resend never doubles it).
  reset();
  openaiScript = [callTool("log_done_work", { project: "hunchotints.com", kind: "schema", page: "hunchotints.com/window-tinting/", work: "Schema Update" }), say("x")];
  await ask("Log hunchotints.com/window-tinting Schema Update today", { thread });
  assert.equal(vault.rows.length, 1);
  assert.match(posts().at(-1), /^That is already logged: "Schema markup: Schema Update" for Huncho Tints/);
  // "can you log inside the ranklens?": answered, no tool, no PDF line, no "I cannot log".
  reset();
  openaiScript = [say("Yes: tell me the page and the work, like: Log hunchotints.com/window-tinting Schema Update today.")];
  await ask("can you log inside the ranklens?", { thread });
  assert.equal(openaiCalls.length, 1);
  assert.match(openaiCalls[0].messages[0].content, /LOG IS NOT A REQUEST/);
  assert.match(openaiCalls[0].messages[0].content, /NEVER answer "I cannot log"/);
  assert.deepEqual(posts(), ["Yes: tell me the page and the work, like: Log hunchotints.com/window-tinting Schema Update today."]);
  ok("the same log twice is one item; 'can you log inside the ranklens?' is answered Yes with the way to do it, and nothing else is posted");
}
{
  // Who may log, and what is asked back.
  const run = (args, ctx) => tools.run("log_done_work", args, { fromName: "x", fromSlackId: "UALI00001", text: "t", ...ctx });
  const owner = { fromName: "Kalraj Virk", fromSlackId: "UKALRAJ01", isOwner: true };
  const before = vault.rows.length;
  let r = JSON.parse((await run({ project: "hunchotints.com", kind: "schema", page: "hunchotints.com/services", work: "x" }, { fromName: "Ali Asghar" })).text);
  assert.equal(r.proof.happened, true, "a team member logs their own website work");
  assert.equal(vault.rows.at(-1).createdBy, "slack:UALI00001");
  assert.equal(store.recentCompletions(0).length, 1, "and Kalraj sees it in his morning queue");
  assert.match(r.exactReply, /Kalraj will see it in his morning queue/);
  r = JSON.parse((await run({ project: "hunchotints.com", kind: "gmb-post", work: "GBP post" }, { fromName: "Ali Asghar" })).text);
  assert.equal(r.proof.happened, false);
  assert.equal(r.proof.reason, "not-yours");
  r = JSON.parse((await run({ project: "hunchotints.com", kind: "link-purchase", work: "bought a link" }, owner)).text);
  assert.equal(r.proof.reason, "spend-or-approval", "nobody logs spend, the owner included");
  r = JSON.parse((await run({ project: "hunchotints.com", kind: "gmb-post", work: "GBP post" }, owner)).text);
  assert.equal(r.proof.happened, true, "the owner logs any kind for any client");
  r = JSON.parse((await run({ project: "hunchotints.com", kind: "schema", work: "Schema" }, owner)).text);
  assert.match(r.exactReply, /^Which page was the schema markup on\?/, "one short question when the page is unclear");
  r = JSON.parse((await run({ project: "hunchotints.com", work: "something" }, owner)).text);
  assert.match(r.exactReply, /^Which kind of work was it\?/);
  r = JSON.parse((await run({ project: "hunchotints.com", kind: "copy", page: "hunchotints.com/a", done_on: "2026-12-01" }, owner)).text);
  assert.equal(r.proof.reason, "future-date");
  locked = "Tracking isn't ready for Huncho Tints: missing Search Console.";
  const rows = vault.rows.length;
  r = JSON.parse((await run({ project: "hunchotints.com", kind: "title-meta", page: "hunchotints.com/b" }, owner)).text);
  assert.equal(r.proof.reason, "tracking-not-ready");
  assert.match(r.exactReply, /Tracking isn't ready for Huncho Tints/);
  assert.equal(vault.rows.length, rows, "a locked write wrote nothing");
  locked = null;
  assert.ok(vault.rows.length > before);
  ok("who may log: owner any client and kind, a team member their own website/content work; spend and approvals never; one short question when the kind or page is unclear; the tracking lock holds");
}

// ---- 2 + 3. a request is fast, and attaches nothing -----------------------------------------------------------------------------------
{
  reset();
  reads.length = 0;
  openaiScript = [callTool("log_request", { summary: "Add a keyword for Huncho", client: "hunchotints.com" }), say("x")];
  const t0 = performance.now();
  const th = await ask("please add the keyword tint buffalo for Huncho", { user: "UALI00001" });
  assert.ok(performance.now() - t0 < 2000, "a request answers in a moment");
  assert.equal(reads.length, 1, "one read of the client, not thirteen");
  assert.deepEqual(reads[0].options, { sections: ["client facts", "setup", "GBP"] }, "only what a request needs: the client record, setup checks, the Business Profile checklist");
  assert.match(posts().at(-1), /^Logged for Kalraj Virk \(#1\)\./);
  assert.match(posts().at(-1), /Setup: Tracking is ready \(14 of 14\)\.\nMissing:/);
  assert.equal(slackCalls.filter((c) => c.method === "files.completeUploadExternal").length, 0, "no file");
  assert.equal(jobs.list({ recent: 50 }).open.length + jobs.list({ recent: 50 }).recent.filter((j) => j.kind === "document_pdf").length, 0, "no document job was queued: nothing can fail later in another answer");
  // The next message in the thread calls no tool and says no PDF failure.
  reset();
  openaiScript = [say("Okay, it is with Kalraj.")];
  await ask("thanks, any news?", { user: "UALI00001", thread: th });
  assert.deepEqual(posts(), ["Okay, it is with Kalraj."]);
  assert.doesNotMatch(posts().join("\n"), /PDF/);
  ok("a request reads one client record (setup + profile), answers in a moment, attaches and queues nothing, so no PDF line can arrive later in another answer");
}

jobs.stop?.();
console.log("slack_fix4_check: all passed");
process.exit(0);
